import { Router } from 'express';
import { db, uuid, ok, fail, BizError, wrap, today, OPEN_END } from '../db.js';
export const orgRouter = Router();
const current = (headId) => db.prepare(`SELECT * FROM org_unit WHERE head_id = ? AND effective_to = ?`).get(headId, OPEN_END);
const orgTypeName = (headId) => {
    const r = db.prepare(`SELECT t.name AS n FROM org_unit_head h JOIN org_unit v ON v.head_id = h.id AND v.effective_to = ?
                        LEFT JOIN org_type t ON t.id = h.org_type_id WHERE h.id = ?`).get(OPEN_END, headId);
    return r?.n ?? null;
};
/* GET /api/org/units?parentId|asOf|search|all=true — 层级/拉平/搜索三种取数 */
/* DELETE /api/org/units/:headId — 组织删除(2026-12-30 用户指定):仅当无下级组织且无职位时可删;
   硬删现行版本行+头表行,write_journal 留 ORG-DELETE 痕迹;同编码可重建 */
orgRouter.delete('/units/:headId', wrap((req, res) => {
    const { headId } = req.params;
    const head = db.prepare(`SELECT id, code, is_deleted FROM org_unit_head WHERE id = ?`).get(headId);
    const cur = current(headId);
    if (!head || head.is_deleted || !cur)
        throw new BizError('NOT_FOUND', '组织不存在');
    const child = db.prepare(`SELECT 1 FROM org_unit WHERE parent_head_id = ? AND effective_to = ?`).get(headId, OPEN_END);
    if (child)
        throw new BizError('CONFLICT', '该组织存在下级组织，请先删除或移出下级组织');
    const pos = db.prepare(`SELECT 1 FROM position_head WHERE org_unit_head_id = ? AND is_deleted = 0`).get(headId);
    if (pos)
        throw new BizError('CONFLICT', '该组织存在职位，请先删除或移出职位');
    const journalId = uuid();
    db.prepare(`DELETE FROM org_unit WHERE head_id = ?`).run(headId);
    db.prepare(`DELETE FROM org_unit_head WHERE id = ?`).run(headId);
    db.prepare(`INSERT INTO write_journal (id, table_name, key_column, key_value, operation, bill_fid, before_json, after_json, created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
        .run(journalId, 'org_unit_head', 'id', headId, 'delete', 'ORG-DELETE-' + headId, JSON.stringify({ code: head.code, name: cur.name }), null, new Date().toISOString());
    ok(res, { headId, deleted: 1, journalId });
}));
/* GET/POST /api/org/import-logs — 组织/职位批量导入日志(P174 导入日志弹窗,2026-12-30 死端点补齐)
   org(OrgTree)与 position(PositionStaffing)两域共用;lines=[{line,ok,msg}] 原样留档供 xlsx 再生成 */
orgRouter.post('/import-logs', wrap((req, res) => {
    const b = req.body;
    const kind = String(b.kind || '');
    if (kind !== 'org' && kind !== 'position')
        throw new BizError('VALIDATION_FAILED', 'kind 仅支持 org/position');
    const lines = Array.isArray(b.lines) ? b.lines.slice(0, 5000) : [];
    const id = uuid();
    const now = new Date().toISOString();
    const okRows = lines.filter(l => l && l.ok === true).length;
    db.prepare(`INSERT INTO org_import_log (id, kind, file_name, total_rows, ok_rows, fail_rows, lines_json, created_at) VALUES (?,?,?,?,?,?,?,?)`)
        .run(id, kind, String(b.fileName || '') || null, lines.length, okRows, lines.length - okRows, JSON.stringify(lines), now);
    ok(res, { id, saved: 1 });
}));
orgRouter.get('/import-logs', wrap((req, res) => {
    const kind = String(req.query.kind || '');
    if (kind !== 'org' && kind !== 'position')
        throw new BizError('VALIDATION_FAILED', 'kind 仅支持 org/position');
    const days = Math.min(90, Math.max(1, Number(req.query.days) || 7));
    const since = new Date(Date.now() - days * 86400000).toISOString();
    const rows = db.prepare(`SELECT id, kind, file_name, total_rows, ok_rows, fail_rows, lines_json, created_at FROM org_import_log WHERE kind = ? AND created_at >= ? ORDER BY created_at DESC`).all(kind, since);
    ok(res, rows.map(r => ({ id: r.id, importedAt: r.created_at, kind: r.kind, fileName: r.file_name, totalRows: r.total_rows, okRows: r.ok_rows, failRows: r.fail_rows, linesJson: r.lines_json ?? '[]' })));
}));
orgRouter.get('/units', wrap((req, res) => {
    const { parentId, search } = req.query;
    const date = req.query.asOf || today();
    const inWindow = `effective_from <= '${date}' AND effective_to > '${date}'`;
    let rows;
    if (search && search.trim()) {
        rows = db.prepare(`SELECT * FROM org_unit WHERE ${inWindow} AND (name LIKE ? OR long_code LIKE ?) ORDER BY sort_code, long_code`)
            .all(`%${search.trim()}%`, `%${search.trim()}%`);
    }
    else if (parentId) {
        rows = db.prepare(`SELECT * FROM org_unit WHERE ${inWindow} AND parent_head_id = ? ORDER BY sort_code, long_code`).all(parentId);
    }
    else if (req.query.all === 'true') {
        rows = db.prepare(`SELECT * FROM org_unit WHERE ${inWindow} ORDER BY sort_code, long_code`).all();
    }
    else {
        rows = db.prepare(`SELECT * FROM org_unit WHERE ${inWindow} AND parent_head_id IS NULL ORDER BY sort_code, long_code`).all();
    }
    const headType = new Map(db.prepare(`SELECT h.id AS id, t.name AS name FROM org_unit_head h LEFT JOIN org_type t ON t.id = h.org_type_id`).all().map(r => [r.id, r.name]));
    const parentInfo = new Map(db.prepare(`SELECT head_id, name, long_code FROM org_unit WHERE ${inWindow}`).all().map(r => [r.head_id, r]));
    /* 在任人数:现行主任职成员按组织直属计数,父组织累计下级(设计稿树徽标「N 人」口径) */
    const allHeads = db.prepare(`SELECT head_id, parent_head_id, long_code FROM org_unit WHERE ${inWindow}`).all();
    const memberCount = new Map(db.prepare(`SELECT oh.id AS oid, COUNT(*) AS n
      FROM position_member pm JOIN position_head ph ON ph.id = pm.position_head_id
      JOIN org_unit_head oh ON oh.id = ph.org_unit_head_id
      WHERE pm.end_date > ? GROUP BY oh.id`).all(date).map(r => [r.oid, r.n]));
    const cumByHead = new Map();
    const cumOf = (headId) => {
        if (cumByHead.has(headId))
            return cumByHead.get(headId);
        const own = memberCount.get(headId) ?? 0;
        let sum = own;
        for (const ch of allHeads)
            if (ch.parent_head_id === headId && ch.head_id !== headId)
                sum += cumOf(ch.head_id);
        cumByHead.set(headId, sum);
        return sum;
    };
    const data = rows.map(r => {
        const p = r.parent_head_id ? parentInfo.get(r.parent_head_id) : undefined;
        const tn = headType.get(r.head_id);
        const headRow = db.prepare(`SELECT code, sealed FROM org_unit_head WHERE id = ?`).get(r.head_id);
        return {
            id: r.head_id, versionId: r.id, parentHeadId: r.parent_head_id, createdAt: r.created_at,
            code: headRow?.code ?? '',
            name: r.name, fullName: r.full_name, longCode: r.long_code, level: r.hierarchy_level,
            isLeaf: !!r.is_leaf,
            orgType: tn && tn !== '行政组织' ? tn : r.parent_head_id == null ? '集团' : r.name.includes('公司') ? '公司' : '部门',
            effectiveFrom: r.effective_from, effectiveTo: r.effective_to,
            parentCode: p?.long_code ? parentCodeOf(p.long_code) : null,
            parentName: p?.name ?? null,
            principalName: null, sealedOff: !!(headRow?.sealed),
            headcount: cumOf(r.head_id),
        };
    });
    ok(res, data, { asOf: date, count: data.length });
}));
function parentCodeOf(longCode) {
    const r = db.prepare(`SELECT code FROM org_unit_head WHERE id = (SELECT head_id FROM org_unit WHERE long_code = ? AND effective_to = ? LIMIT 1)`).get(parentLongOf(longCode), OPEN_END);
    return r?.code ?? null;
}
function parentLongOf(longCode) {
    const idx = longCode.lastIndexOf('/');
    return idx > 0 ? longCode.slice(0, idx) : longCode;
}
/* 组织编码自动生成公共实现(方案 v3,自 dsh-hr bundle.mjs 移植;POST /units 与 GET /next-code 共用,防逻辑漂移):
   code 为空时按规则生成;非空沿用手工编码。规则:根=JT(全树唯一,已存在根则拒绝);子=父码+'.'+两位流水
   (同父现行子码尾段最小未占用——最小空缺回填,删除产生的空缺由下次创建回填,不允许空号;满 99 自然扩位);
   父=JT 时子码为纯流水(01、02…)。纯计算不写库。 */
function nextOrgCode(parentHeadId) {
    if (parentHeadId) {
        const autoParent = current(parentHeadId);
        if (!autoParent)
            throw new BizError('CONFLICT', '上级组织不存在');
        const parentCode = db.prepare(`SELECT code FROM org_unit_head WHERE id = ?`).get(parentHeadId)?.code ?? '';
        const isRootParent = parentCode === 'JT';
        const autoSiblings = db.prepare(`SELECT h.code AS code FROM org_unit_head h JOIN org_unit u ON u.head_id = h.id WHERE u.parent_head_id = ? AND u.effective_to = ?`).all(parentHeadId, OPEN_END);
        const usedTails = new Set();
        for (const sib of autoSiblings) {
            const tail = parseInt(String(sib.code ?? '').split('.').pop() ?? '', 10);
            if (Number.isFinite(tail) && tail > 0)
                usedTails.add(tail);
        }
        let autoMin = 1;
        while (usedTails.has(autoMin))
            autoMin++;
        return isRootParent ? String(autoMin).padStart(2, '0') : `${parentCode}.${String(autoMin).padStart(2, '0')}`;
    }
    const existsRoot = db.prepare(`SELECT 1 FROM org_unit WHERE parent_head_id IS NULL AND effective_to = ?`).get(OPEN_END);
    if (existsRoot)
        throw new BizError('CONFLICT', '已存在根组织，不能重复创建');
    return 'JT';
}
/* GET /api/org/next-code?parentHeadId=<id> — 编码预览(只读,不写库不占用流水;创建时才真正占用)。
   无 parent 或 parent 不存在 → 根逻辑:返回 JT 或已存在提示(BizError 转为 code:null+message,前端灰字呈现)。 */
orgRouter.get('/next-code', wrap((req, res) => {
    const parentHeadId = req.query.parentHeadId || undefined;
    try {
        ok(res, { code: nextOrgCode(parentHeadId) });
    }
    catch (e) {
        if (e instanceof BizError) {
            ok(res, { code: null, message: e.message });
            return;
        }
        throw e;
    }
}));
/* POST /api/org/units {parentHeadId, code, name, effectiveFrom?, orgTypeId?} */
orgRouter.post('/units', wrap((req, res) => {
    const { parentHeadId, name, effectiveFrom, orgTypeId } = req.body;
    let code = req.body.code ?? '';
    if (!name?.trim())
        throw new BizError('VALIDATION_FAILED', '组织名称必填');
    if (!code?.trim())
        code = nextOrgCode(parentHeadId);
    code = String(code).trim();
    const dup = db.prepare(`SELECT 1 FROM org_unit_head WHERE code = ?`).get(code.trim());
    if (dup)
        throw new BizError('CONFLICT', `组织编码 ${code} 已存在`);
    let parent;
    let longCode;
    let level;
    if (parentHeadId) {
        parent = current(parentHeadId);
        if (!parent)
            throw new BizError('CONFLICT', '上级组织不存在');
        longCode = `${parent.long_code}/${code.trim()}`;
        level = parent.hierarchy_level + 1;
        if (parent.is_leaf)
            db.prepare(`UPDATE org_unit SET is_leaf = 0 WHERE id = ?`).run(parent.id);
    }
    else {
        longCode = code.trim();
        level = 1;
    }
    const headId = uuid();
    const verId = uuid();
    const from = effectiveFrom || today();
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO org_unit_head (id, code, org_type_id, current_version_id, is_deleted, created_at) VALUES (?,?,?,?,'0',?)`)
        .run(headId, code.trim(), orgTypeId ?? null, verId, now);
    db.prepare(`INSERT INTO org_unit (id, head_id, parent_head_id, name, full_name, long_code, hierarchy_level, sort_code, is_leaf, effective_from, effective_to, created_at)
              VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(verId, headId, parentHeadId ?? null, name.trim(), name.trim(), longCode, level, code.trim(), 1, from, OPEN_END, now);
    db.prepare(`UPDATE org_unit_head SET current_version_id = ? WHERE id = ?`).run(verId, headId);
    ok(res, { id: headId, code: code.trim(), name: name.trim() });
}));
/* PUT /api/org/units/:headId — 改名/改类型/改编码/移动上级/版本封段
   语义与取舍:
   - orgTypeId 更新 org_unit_head(非版本维度,全局生效,name 沿用 M1 就地语义——但封段时 name 随新版本行走,旧行保留完整旧状态快照)
   - code(parent 表唯一)/parentHeadId 为结构变更:更新自身当前版本行,并级联重算全部子孙当前版本行的 long_code 前缀与 hierarchy_level
   - effectiveFrom 提供且 ≠ 当前版本 effective_from 时触发版本封段:旧行 effective_to=前一日,插入新版本行(新结构+新 name),current_version_id 前移
   - parentHeadId 缺省(undefined)=保持原父;显式 ''/null=成为根(根组织豁免语义);同值提交幂等成功
   - 防环:目标=自身或位于自身子树内(long_code 前缀判定)拒绝;seal 标记模型中不存在,无从校验
   - 本文件无 undo 端点,不存在兼容问题 */
const dayBefore = (d) => {
    const t = new Date(`${d}T00:00:00Z`);
    t.setUTCDate(t.getUTCDate() - 1);
    return t.toISOString().slice(0, 10);
};
orgRouter.put('/units/:headId', wrap((req, res) => {
    const { headId } = req.params;
    const { name, orgTypeId, code, parentHeadId, effectiveFrom } = req.body;
    const cur = current(headId);
    if (!cur)
        throw new BizError('CONFLICT', '组织不存在');
    const head = db.prepare(`SELECT id, code, sealed FROM org_unit_head WHERE id = ?`).get(headId);
    if (!head)
        throw new BizError('CONFLICT', '组织不存在');
    if (head.sealed)
        throw new BizError('ORG_SEALED', '组织已封存,不可更名(请先启用)');
    /* ---- 目标值解析 ---- */
    const newCode = code !== undefined ? String(code).trim() : head.code;
    if (!newCode)
        throw new BizError('VALIDATION_FAILED', '组织编码必填');
    const parentProvided = parentHeadId !== undefined;
    const newParent = parentProvided ? (parentHeadId ? String(parentHeadId) : null) : cur.parent_head_id;
    const nameTrim = name?.trim() ?? cur.name;
    const sealFrom = effectiveFrom?.trim() && effectiveFrom.trim() !== cur.effective_from ? effectiveFrom.trim() : '';
    /* ---- 校验 ---- */
    const codeChanged = newCode !== head.code;
    const moveChanged = newParent !== cur.parent_head_id;
    if (codeChanged) {
        const dup = db.prepare(`SELECT 1 FROM org_unit_head WHERE code = ? AND id != ?`).get(newCode, headId);
        if (dup)
            throw new BizError('CONFLICT', `组织编码 ${newCode} 已存在`);
    }
    let parentRow;
    if (newParent) {
        parentRow = current(newParent);
        if (!parentRow)
            throw new BizError('CONFLICT', '目标上级组织不存在');
        if (moveChanged) {
            /* 防环(双保险):long_code 前缀快速判定 + 沿 parent 链向上结构判定 */
            if (parentRow.long_code === cur.long_code || parentRow.long_code.startsWith(`${cur.long_code}/`))
                throw new BizError('CONFLICT', '不能移动到自身或自身子树之下(会形成环)');
            let walker = newParent;
            for (let guard = 0; walker && guard < 1000; guard++) {
                if (walker === headId)
                    throw new BizError('CONFLICT', '不能移动到自身或自身子树之下(会形成环)');
                const w = current(walker);
                if (!w)
                    break;
                walker = w.parent_head_id;
            }
        }
    }
    const newLong = parentRow ? `${parentRow.long_code}/${newCode}` : newCode;
    const newLevel = parentRow ? parentRow.hierarchy_level + 1 : 1;
    const now = new Date().toISOString();
    const oldLong = cur.long_code;
    const levelDelta = newLevel - cur.hierarchy_level;
    db.exec('BEGIN');
    try {
        /* name:不封段时就地;封段时随新版本行(旧行保留完整旧状态) */
        if (!sealFrom && nameTrim !== cur.name) {
            db.prepare(`UPDATE org_unit SET name = ?, full_name = ? WHERE id = ?`).run(nameTrim, nameTrim, cur.id);
        }
        if (orgTypeId !== undefined) {
            db.prepare(`UPDATE org_unit_head SET org_type_id = ?, updated_at = ? WHERE id = ?`).run(orgTypeId, now, headId);
        }
        if (codeChanged) {
            db.prepare(`UPDATE org_unit_head SET code = ?, updated_at = ? WHERE id = ?`).run(newCode, now, headId);
        }
        if (sealFrom) {
            /* 版本封段:旧行收窗口保留旧状态;新行承载新结构+新 name */
            db.prepare(`UPDATE org_unit SET effective_to = ? WHERE id = ?`).run(dayBefore(sealFrom), cur.id);
            const verId = uuid();
            db.prepare(`INSERT INTO org_unit (id, head_id, parent_head_id, name, full_name, long_code, hierarchy_level, sort_code, is_leaf, effective_from, effective_to, created_at)
                  VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
                .run(verId, headId, newParent, nameTrim, nameTrim, newLong, newLevel, cur.sort_code ?? newCode, cur.is_leaf, sealFrom, OPEN_END, cur.created_at);
            db.prepare(`UPDATE org_unit_head SET current_version_id = ? WHERE id = ?`).run(verId, headId);
        }
        else if (codeChanged || moveChanged) {
            db.prepare(`UPDATE org_unit SET parent_head_id = ?, long_code = ?, hierarchy_level = ? WHERE id = ?`)
                .run(newParent, newLong, newLevel, cur.id);
        }
        /* 移动:维护新旧父 is_leaf(基于当前版本行计数) */
        if (moveChanged) {
            const oldParent = cur.parent_head_id;
            if (oldParent) {
                const remaining = db.prepare(`SELECT COUNT(*) AS c FROM org_unit WHERE parent_head_id = ? AND effective_to = ?`).get(oldParent, OPEN_END);
                const op = current(oldParent);
                if (!remaining.c && op && !op.is_leaf)
                    db.prepare(`UPDATE org_unit SET is_leaf = 1 WHERE id = ?`).run(op.id);
            }
            if (parentRow && parentRow.is_leaf) {
                db.prepare(`UPDATE org_unit SET is_leaf = 0 WHERE id = ?`).run(parentRow.id);
            }
        }
        /* 结构变更:级联重算全部子孙当前版本行的 long_code 前缀与层级 */
        if (codeChanged || moveChanged) {
            const cascade = (parentHead, parentLongOld, parentLongNew, delta) => {
                const kids = db.prepare(`SELECT id, head_id, long_code, hierarchy_level FROM org_unit WHERE parent_head_id = ? AND effective_to = ?`)
                    .all(parentHead, OPEN_END);
                for (const kid of kids) {
                    const tail = kid.long_code.slice(parentLongOld.length);
                    const kidNewLong = `${parentLongNew}${tail}`;
                    const kidNewLevel = kid.hierarchy_level + delta;
                    db.prepare(`UPDATE org_unit SET long_code = ?, hierarchy_level = ? WHERE id = ?`).run(kidNewLong, kidNewLevel, kid.id);
                    cascade(kid.head_id, kid.long_code, kidNewLong, delta);
                }
            };
            cascade(headId, oldLong, newLong, levelDelta);
        }
        db.exec('COMMIT');
    }
    catch (e) {
        db.exec('ROLLBACK');
        throw e;
    }
    ok(res, { id: headId, code: newCode, parentHeadId: newParent, longCode: newLong, hierarchyLevel: newLevel, effectiveFrom: sealFrom || cur.effective_from, sealed: !!sealFrom });
}));
/* PUT /api/org/units/:headId/seal {sealed:boolean} 或裸 boolean — 封存/启用组织
   封存校验:组织下存在启用职位(现行版本存在且头表未删除)则拒绝,对齐 UI 提示语义;解封直接放行 */
orgRouter.put('/units/:headId/seal', wrap((req, res) => {
    const { headId } = req.params;
    const raw = req.body;
    const sealed = typeof raw === 'boolean' ? raw
        : (raw && typeof raw === 'object' && typeof raw.sealed === 'boolean'
            ? raw.sealed : undefined);
    if (typeof sealed !== 'boolean')
        throw new BizError('VALIDATION_FAILED', 'sealed 必须为布尔值');
    const head = db.prepare(`SELECT id, sealed FROM org_unit_head WHERE id = ?`).get(headId);
    if (!head)
        throw new BizError('CONFLICT', '组织不存在');
    if (sealed && head.sealed) {
        ok(res, { id: headId, sealed: true });
        return;
    } /* 同值封存幂等 */
    if (sealed) {
        const active = db.prepare(`SELECT COUNT(*) AS c FROM position_head ph
                               JOIN position p ON p.head_id = ph.id AND p.effective_to = ?
                               WHERE ph.org_unit_head_id = ? AND ph.is_deleted = 0`).get(OPEN_END, headId);
        if (active.c > 0)
            throw new BizError('ORG_SEALED', `组织上有 ${active.c} 个启用的职位,不能封存,必须先封存该组织上职位后再封存`);
    }
    db.prepare(`UPDATE org_unit_head SET sealed = ?, updated_at = ? WHERE id = ?`).run(sealed ? 1 : 0, new Date().toISOString(), headId);
    ok(res, { id: headId, sealed });
}));
/* GET /api/org/units/:headId/profile — 组织画像(P53 详情抽屉:职责/业务组织维度/授权)
   DEMO 口径:scopes 经安全与权限屏配置,本版恒返回空数组;group_names 存 "A/B/C" 文本,返回按 / 拆分数组 */
orgRouter.get('/units/:headId/profile', wrap((req, res) => {
    const { headId } = req.params;
    const h = db.prepare(`SELECT base_duty, company_name, hr_delegate_name, cost_center_code, group_names, business_segment, org_function FROM org_unit_head WHERE id = ?`).get(headId);
    if (!h)
        throw new BizError('CONFLICT', '组织不存在');
    ok(res, {
        baseDuty: h.base_duty,
        companyName: h.company_name,
        hrDelegateName: h.hr_delegate_name,
        costCenterCode: h.cost_center_code,
        groupNames: (h.group_names ?? '').split('/').map(s => s.trim()).filter(Boolean),
        businessSegment: h.business_segment,
        orgFunction: h.org_function,
        scopes: [],
    });
}));
/* PUT /api/org/units/:headId/duty {baseDuty} — 组织职责保存(P53 职责与授权页签),写 write_journal 留痕 */
orgRouter.put('/units/:headId/duty', wrap((req, res) => {
    const { headId } = req.params;
    const { baseDuty } = req.body;
    const head = db.prepare(`SELECT id, base_duty, sealed FROM org_unit_head WHERE id = ?`).get(headId);
    if (!head)
        throw new BizError('CONFLICT', '组织不存在');
    if (head.sealed)
        throw new BizError('ORG_SEALED', '组织已封存,不可修改职责(请先启用)');
    const val = baseDuty !== undefined ? (baseDuty.trim() || null) : head.base_duty;
    const journalId = uuid();
    db.prepare(`UPDATE org_unit_head SET base_duty = ?, updated_at = ? WHERE id = ?`).run(val, new Date().toISOString(), headId);
    db.prepare(`INSERT INTO write_journal (id, table_name, key_column, key_value, operation, bill_fid, before_json, after_json, created_at)
              VALUES (?,?,?,?,?,?,?,?,?)`)
        .run(journalId, 'org_unit_head', 'id', headId, 'update', 'ORG-DUTY-' + headId, JSON.stringify({ baseDuty: head.base_duty }), JSON.stringify({ baseDuty: val }), new Date().toISOString());
    ok(res, { headId, saved: 1, journalId });
}));
/* PUT /api/org/units/:headId/profile {companyName?,hrDelegateName?,costCenterCode?,groupNames?} — 业务组织维度保存(P53 维度页签编辑态) */
orgRouter.put('/units/:headId/profile', wrap((req, res) => {
    const { headId } = req.params;
    const b = req.body;
    const head = db.prepare(`SELECT id, company_name, hr_delegate_name, cost_center_code, group_names, business_segment, org_function, sealed FROM org_unit_head WHERE id = ?`).get(headId);
    if (!head)
        throw new BizError('CONFLICT', '组织不存在');
    if (head.sealed)
        throw new BizError('ORG_SEALED', '组织已封存,不可修改业务组织维度(请先启用)');
    const val = (s, cur) => (s !== undefined ? (s.trim() || null) : cur);
    const next = {
        company_name: val(b.companyName, head.company_name),
        hr_delegate_name: val(b.hrDelegateName, head.hr_delegate_name),
        cost_center_code: val(b.costCenterCode, head.cost_center_code),
        group_names: val(b.groupNames, head.group_names),
        business_segment: val(b.businessSegment, head.business_segment),
        org_function: val(b.orgFunction, head.org_function),
    };
    const journalId = uuid();
    db.prepare(`UPDATE org_unit_head SET company_name = ?, hr_delegate_name = ?, cost_center_code = ?, group_names = ?, business_segment = ?, org_function = ?, updated_at = ? WHERE id = ?`)
        .run(next.company_name, next.hr_delegate_name, next.cost_center_code, next.group_names, next.business_segment, next.org_function, new Date().toISOString(), headId);
    db.prepare(`INSERT INTO write_journal (id, table_name, key_column, key_value, operation, bill_fid, before_json, after_json, created_at)
              VALUES (?,?,?,?,?,?,?,?,?)`)
        .run(journalId, 'org_unit_head', 'id', headId, 'update', 'ORG-DIMS-' + headId, JSON.stringify({ companyName: head.company_name, hrDelegateName: head.hr_delegate_name, costCenterCode: head.cost_center_code, groupNames: head.group_names, businessSegment: head.business_segment, orgFunction: head.org_function }), JSON.stringify({ companyName: next.company_name, hrDelegateName: next.hr_delegate_name, costCenterCode: next.cost_center_code, groupNames: next.group_names, businessSegment: next.business_segment, orgFunction: next.org_function }), new Date().toISOString());
    ok(res, { headId, saved: 1, journalId });
}));
/* GET /api/org/units/:headId/versions — 历史版本段列表(P53 基本信息·历史版本),现行段=effective_to 为 OPEN_END */
orgRouter.get('/units/:headId/versions', wrap((req, res) => {
    const { headId } = req.params;
    const head = db.prepare(`SELECT id FROM org_unit_head WHERE id = ?`).get(headId);
    if (!head)
        throw new BizError('CONFLICT', '组织不存在');
    const rows = db.prepare(`SELECT id, name, effective_from, effective_to FROM org_unit WHERE head_id = ? ORDER BY effective_from DESC, created_at DESC`).all(headId);
    ok(res, rows.map(r => ({ id: r.id, name: r.name, effectiveFrom: r.effective_from, effectiveTo: r.effective_to, isCurrent: r.effective_to === OPEN_END })));
}));
/* GET /api/org/types */
orgRouter.get('/types', wrap((_req, res) => {
    const rows = db.prepare(`SELECT id, code, name FROM org_type ORDER BY category`).all();
    ok(res, rows);
}));
/* GET /api/org/jobgrades = /api/org/gradep-plan */
const gradePlan = (_req, res) => {
    const grades = db.prepare(`SELECT id, code, name, is_active AS isActive FROM job_grade ORDER BY code`).all();
    const levels = db.prepare(`SELECT id, code, name, grade_id AS gradeId, is_active AS isActive FROM job_level ORDER BY code`).all();
    ok(res, { grades, levels });
};
orgRouter.get('/jobgrades', wrap(gradePlan));
orgRouter.get('/gradep-plan', wrap(gradePlan));
/* POST /api/org/grades {code,name} */
orgRouter.post('/grades', wrap((req, res) => {
    const { code, name } = req.body;
    if (!code?.trim() || !name?.trim())
        throw new BizError('VALIDATION_FAILED', '编码与名称必填');
    if (db.prepare(`SELECT 1 FROM job_grade WHERE code = ?`).get(code.trim()))
        throw new BizError('CONFLICT', `职级 ${code} 已存在`);
    db.prepare(`INSERT INTO job_grade (id, code, name, is_active, created_at) VALUES (?,?,?,1,?)`).run(uuid(), code.trim(), name.trim(), new Date().toISOString());
    ok(res, { data: true });
}));
/* POST /api/org/levels {code,name,gradeId} */
orgRouter.post('/levels', wrap((req, res) => {
    const { code, name, gradeId } = req.body;
    if (!code?.trim() || !name?.trim() || !gradeId)
        throw new BizError('VALIDATION_FAILED', '编码/名称/所属职级必填');
    if (db.prepare(`SELECT 1 FROM job_level WHERE code = ?`).get(code.trim()))
        throw new BizError('CONFLICT', `职等 ${code} 已存在`);
    db.prepare(`INSERT INTO job_level (id, code, name, grade_id, is_active, created_at) VALUES (?,?,?,?,1,?)`)
        .run(uuid(), code.trim(), name.trim(), gradeId, new Date().toISOString());
    ok(res, { data: true });
}));
/* POST /api/org/gradeplan/:kind/:id/toggle — 启用/停用 */
orgRouter.post('/gradeplan/:kind/:id/toggle', wrap((req, res) => {
    const { kind, id } = req.params;
    if (kind !== 'grade' && kind !== 'level')
        return fail(res, 404, 'NOT_FOUND', '未知类型');
    const table = kind === 'grade' ? 'job_grade' : 'job_level';
    const row = db.prepare(`SELECT is_active FROM ${table} WHERE id = ?`).get(id);
    if (!row)
        throw new BizError('CONFLICT', '记录不存在');
    db.prepare(`UPDATE ${table} SET is_active = ? WHERE id = ?`).run(row.is_active ? 0 : 1, id);
    ok(res, { data: true });
}));
/* PUT /api/org/gradeplan/:kind/:id — 编辑(改编码/名称;查重排除自身;挂靠与状态不变) 2026-12-24 */
orgRouter.put('/gradeplan/:kind/:id', wrap((req, res) => {
    const { kind, id } = req.params;
    if (kind !== 'grade' && kind !== 'level')
        return fail(res, 404, 'NOT_FOUND', '未知类型');
    const { code, name } = req.body;
    if (!code?.trim() || !name?.trim())
        throw new BizError('VALIDATION_FAILED', '编码与名称必填');
    const table = kind === 'grade' ? 'job_grade' : 'job_level';
    const label = kind === 'grade' ? '职级' : '职等';
    const row = db.prepare(`SELECT id FROM ${table} WHERE id = ?`).get(id);
    if (!row)
        throw new BizError('CONFLICT', '记录不存在');
    const dup = db.prepare(`SELECT 1 FROM ${table} WHERE code = ? AND id <> ?`).get(code.trim(), id);
    if (dup)
        throw new BizError('CONFLICT', `${label} ${code.trim()} 已存在`);
    db.prepare(`UPDATE ${table} SET code = ?, name = ? WHERE id = ?`).run(code.trim(), name.trim(), id);
    ok(res, { data: true });
}));
