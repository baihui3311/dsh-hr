import { Router } from 'express';
import { db, uuid, ok, BizError, wrap, today, OPEN_END } from '../db.js';
export const positionRouter = Router();
const current = (headId) => db.prepare(`SELECT * FROM position WHERE head_id = ? AND effective_to = ?`).get(headId, OPEN_END);
/* GET /api/org/positions?orgUnitHeadId&asOf&search — 全量列表(个人版量级一次返回) */
positionRouter.get('/positions', wrap((req, res) => {
    const { orgUnitHeadId, search } = req.query;
    const date = req.query.asOf || today();
    const inWin = `p.effective_from <= '${date}' AND p.effective_to > '${date}'`;
    const conds = [inWin, `h.is_deleted = 0`];
    const args = [];
    if (orgUnitHeadId) {
        conds.push(`h.org_unit_head_id = ?`);
        args.push(orgUnitHeadId);
    }
    if (search && search.trim()) {
        conds.push(`(p.name LIKE ? OR h.code LIKE ?)`);
        args.push(`%${search.trim()}%`, `%${search.trim()}%`);
    }
    const rows = db.prepare(`
    SELECT p.*, h.code AS code, h.id AS ph_id, h.org_unit_head_id AS org_head_id
    FROM position p JOIN position_head h ON h.id = p.head_id
    WHERE ${conds.join(' AND ')} ORDER BY h.code`).all(...args);
    const orgInfo = new Map(db.prepare(`SELECT u.head_id, u.name, u.long_code, h.code AS code FROM org_unit u JOIN org_unit_head h ON h.id = u.head_id WHERE u.effective_to = ?`).all(OPEN_END).map(r => [r.head_id, r]));
    const posHeadOrg = new Map(db.prepare(`SELECT id, org_unit_head_id FROM position_head`).all().map(r => [r.id, r.org_unit_head_id]));
    const grades = new Map(db.prepare(`SELECT id, name FROM job_grade`).all().map(r => [r.id, r.name]));
    const levels = new Map(db.prepare(`SELECT id, name FROM job_level`).all().map(r => [r.id, r.name]));
    const data = rows.map(r => {
        const orgHead = r.org_head_id;
        const org = orgHead ? orgInfo.get(orgHead) : undefined;
        const parent = r.parent_head_id
            ? db.prepare(`SELECT h.code, p.name FROM position_head h JOIN position p ON p.head_id = h.id AND p.effective_to = ? WHERE h.id = ?`).get(OPEN_END, r.parent_head_id)
            : undefined;
        return {
            headId: r.head_id, versionId: r.id, code: r.code, name: r.name,
            headcount: r.headcount, isKeyPosition: false, duty: null,
            effectiveFrom: r.effective_from, effectiveTo: r.effective_to,
            members: 0, inTransit: 0, sealedOff: false,
            deptName: org?.name ?? null,
            companyName: companyOf(org?.long_code ?? null),
            parentHeadId: r.parent_head_id, parentCode: parent?.code ?? null, parentName: parent?.name ?? null,
            gradeId: r.grade_id, levelId: r.level_id,
            gradeName: r.grade_id ? grades.get(r.grade_id) ?? null : null,
            levelName: r.level_id ? levels.get(r.level_id) ?? null : null,
            orgHeadId: orgHead, orgCode: org?.code ?? null, orgLongCode: org?.long_code ?? null, orgType: null,
        };
    });
    ok(res, data);
}));
function companyOf(longCode) {
    if (!longCode)
        return null;
    const self = db.prepare(`SELECT name, long_code, hierarchy_level FROM org_unit WHERE long_code = ? AND effective_to = ?`).get(longCode, OPEN_END);
    if (!self)
        return null;
    if (self.hierarchy_level <= 2)
        return self.name;
    const parts = longCode.split('/');
    for (let i = parts.length - 2; i >= 1; i--) {
        const anc = db.prepare(`SELECT name, hierarchy_level FROM org_unit WHERE long_code = ? AND effective_to = ?`).get(parts.slice(0, i + 1).join('/'), OPEN_END);
        if (anc && anc.hierarchy_level <= 2)
            return anc.name;
    }
    return self.name;
}
/* 职位编码自动生成公共实现(自 dsh-hr bundle.mjs 移植;POST /positions 与 GET /positions/next-code 共用,防逻辑漂移):
   code 为空→所属组织码+'-'+两位流水(同组织现行职位码 '-' 后尾段最小未占用——空缺回填,删除产生的空缺由下次
   创建回填);组织码含 '.' 原样保留(如 01.01-02);组织不存在或无码 409。纯计算不写库。 */
function nextPositionCode(orgUnitHeadId) {
    const orgHead = db.prepare(`SELECT code FROM org_unit_head WHERE id = ?`).get(orgUnitHeadId);
    if (!orgHead?.code)
        throw new BizError('CONFLICT', '所属组织不存在或无编码');
    const peers = db.prepare(`SELECT code FROM position_head WHERE org_unit_head_id = ? AND is_deleted = 0`).all(orgUnitHeadId);
    const usedTails = new Set();
    for (const p of peers) {
        const tail = parseInt(String(p.code ?? '').split('-').pop() ?? '', 10);
        if (Number.isFinite(tail) && tail > 0)
            usedTails.add(tail);
    }
    let posMin = 1;
    while (usedTails.has(posMin))
        posMin++;
    return `${orgHead.code}-${String(posMin).padStart(2, '0')}`;
}
/* GET /api/org/positions/next-code?orgUnitHeadId=<id> — 职位编码预览(只读,不写库不占用流水;创建时才真正占用)。
   组织缺失/无码/参数缺失 → code:null+message,前端灰字呈现。 */
positionRouter.get('/positions/next-code', wrap((req, res) => {
    const orgUnitHeadId = req.query.orgUnitHeadId || '';
    if (!orgUnitHeadId) {
        ok(res, { code: null, message: '请先选择所属组织' });
        return;
    }
    try {
        ok(res, { code: nextPositionCode(orgUnitHeadId) });
    }
    catch (e) {
        if (e instanceof BizError) {
            ok(res, { code: null, message: e.message });
            return;
        }
        throw e;
    }
}));
/* POST /api/org/positions {orgUnitHeadId, code, name, headcount?, parentHeadId?, effectiveFrom?} */
positionRouter.post('/positions', wrap((req, res) => {
    /* 上级职位键兼容:前端/导入实发 parentPositionHeadId,旧文档键 parentHeadId——实测此前从未落库(2026-12-30 删职位守卫测试连带发现) */
    const bodyAll = req.body;
    const { orgUnitHeadId, name, headcount, effectiveFrom } = bodyAll;
    const parentHeadId = bodyAll.parentPositionHeadId ?? bodyAll.parentHeadId;
    let code = req.body.code ?? '';
    if (!name?.trim())
        throw new BizError('VALIDATION_FAILED', '职位名称必填');
    if (!orgUnitHeadId)
        throw new BizError('VALIDATION_FAILED', '所属部门必填');
    if (!code?.trim())
        code = nextPositionCode(orgUnitHeadId);
    code = String(code).trim();
    if (db.prepare(`SELECT 1 FROM position_head WHERE code = ?`).get(code.trim()))
        throw new BizError('CONFLICT', `职位编码 ${code} 已存在`);
    if (parentHeadId && !current(parentHeadId))
        throw new BizError('CONFLICT', '上级职位不存在');
    const headId = uuid();
    const verId = uuid();
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO position_head (id, code, org_unit_head_id, current_version_id, is_deleted, created_at) VALUES (?,?,?,?,'0',?)`)
        .run(headId, code.trim(), orgUnitHeadId, verId, now);
    db.prepare(`INSERT INTO position (id, head_id, name, headcount, parent_head_id, effective_from, effective_to, created_at)
              VALUES (?,?,?,?,?,?,?,?)`)
        .run(verId, headId, name.trim(), headcount ?? 1, parentHeadId ?? null, effectiveFrom || today(), OPEN_END, now);
    db.prepare(`UPDATE position_head SET current_version_id = ? WHERE id = ?`).run(verId, headId);
    ok(res, { id: headId, code: code.trim(), name: name.trim() });
}));
/* PUT /api/org/positions/:headId {name?, headcount?, parentHeadId?, gradeId?, levelId?} */
positionRouter.put('/positions/:headId', wrap((req, res) => {
    const { headId } = req.params;
    const bodyAll = req.body;
    const { name, headcount, gradeId, levelId } = bodyAll;
    const parentHeadId = bodyAll.parentPositionHeadId ?? bodyAll.parentHeadId;
    const cur = current(headId);
    if (!cur)
        throw new BizError('CONFLICT', '职位不存在');
    if (parentHeadId && parentHeadId !== headId && !current(parentHeadId))
        throw new BizError('CONFLICT', '上级职位不存在');
    db.prepare(`UPDATE position SET name = COALESCE(?, name), headcount = COALESCE(?, headcount),
              parent_head_id = COALESCE(?, parent_head_id), grade_id = ?, level_id = ?
              WHERE id = ?`)
        .run(name?.trim() ?? null, headcount ?? null, parentHeadId ?? null, gradeId === undefined ? cur.grade_id : gradeId, levelId === undefined ? cur.level_id : levelId, cur.id);
    ok(res, { id: headId });
}));
/* DELETE /api/org/positions/:headId — 职位删除(2026-12-30 用户指定):前端勾选约束单次一个;
   后端强校验:无在任人员(position_member 当前活跃段)+无下级职位(parent_head_id 引用);
   硬删现行版本行+头表行,write_journal 留 POS-DELETE 痕迹;同编码可重建 */
positionRouter.delete('/positions/:headId', wrap((req, res) => {
    const { headId } = req.params;
    const head = db.prepare(`SELECT id, code, is_deleted FROM position_head WHERE id = ?`).get(headId);
    const cur = current(headId);
    if (!head || head.is_deleted || !cur)
        throw new BizError('NOT_FOUND', '职位不存在');
    const d = today();
    const member = db.prepare(`SELECT 1 FROM position_member WHERE position_head_id = ? AND start_date <= ? AND (end_date IS NULL OR end_date >= ?)`).get(headId, d, d);
    if (member)
        throw new BizError('CONFLICT', '该职位存在在任人员，请先转移人员后再删除');
    const child = db.prepare(`SELECT 1 FROM position p JOIN position_head h ON h.id = p.head_id AND h.is_deleted = 0 WHERE p.parent_head_id = ? AND p.effective_to = ?`).get(headId, OPEN_END);
    if (child)
        throw new BizError('CONFLICT', '该职位存在下级职位，请先删除或移出下级职位');
    const journalId = uuid();
    db.prepare(`DELETE FROM position WHERE head_id = ?`).run(headId);
    db.prepare(`DELETE FROM position_head WHERE id = ?`).run(headId);
    db.prepare(`INSERT INTO write_journal (id, table_name, key_column, key_value, operation, bill_fid, before_json, after_json, created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
        .run(journalId, 'position_head', 'id', headId, 'delete', 'POS-DELETE-' + headId, JSON.stringify({ code: head.code, name: cur.name }), null, new Date().toISOString());
    ok(res, { headId, deleted: 1, journalId });
}));
