import { Router } from 'express';
import { db, ok, fail, uuid, wrap } from '../db.js';
import { EXPORT_FIELD_DEFS, exportRosterRows, exportFieldValues } from '../roster.js';
import { createHash } from 'node:crypto';
import os from 'node:os';
export const sysRouter = Router();
/* GET /api/sys/lan-ip — 本机局域网 IPv4(PreEntry 入职登记二维码局域网换算用;2026-12-31 补齐:前端调用点一直存在而服务端从未实现,属死端点) */
sysRouter.get('/lan-ip', (_req, res) => {
    for (const list of Object.values(os.networkInterfaces())) {
        for (const ni of list ?? []) {
            if (ni.family === 'IPv4' && !ni.internal) {
                ok(res, { ip: ni.address });
                return;
            }
        }
    }
    ok(res, { ip: null });
});
/* GET /api/sys/candidate-base — 候选人登记基址自动推导(12-31 用户口径:局域网地址禁止人工填写,插件安装/更新后自主抓取)。
   独立版(HRNEXT_DB 未设):返回自身局域网基址 http://<lan-ip>:8120;
   插件内嵌(HRNEXT_DB 已设):探测同机独立版(默认 127.0.0.1:8120,HRNEXT_STANDALONE_BASE 可覆盖)取其局域网基址;
   每次调用实时推导——IP/端口变化自动自愈;都不可得返回 null(前端提示启动独立版)。 */
sysRouter.get('/candidate-base', wrap(async (_req, res) => {
    let lanIp = null;
    for (const list of Object.values(os.networkInterfaces())) {
        for (const ni of list ?? []) {
            if (ni.family === 'IPv4' && !ni.internal) {
                lanIp = ni.address;
                break;
            }
        }
        if (lanIp)
            break;
    }
    if (!process.env.HRNEXT_DB) {
        ok(res, { base: lanIp ? `http://${lanIp}:8120` : null, source: 'standalone' });
        return;
    }
    const probeBase = process.env.HRNEXT_STANDALONE_BASE || 'http://127.0.0.1:8120';
    try {
        const r = await fetch(`${probeBase}/api/sys/lan-ip`, { signal: AbortSignal.timeout(1500) });
        if (r.ok) {
            const j = await r.json();
            const ip = j.data?.ip;
            if (ip) {
                ok(res, { base: `http://${ip}:8120`, source: 'standalone' });
                return;
            }
        }
    }
    catch { /* 独立版未运行或不可达 */ }
    ok(res, { base: null, source: 'none' });
}));
/* GET /api/sys/dictionaries?types=a,b,c — 基础数据字典 */
sysRouter.get('/dictionaries', (req, res) => {
    const raw = req.query.types || '';
    const types = raw.split(',').map(t => t.trim()).filter(Boolean);
    const out = {};
    for (const t of types) {
        const items = db.prepare(`SELECT id, code, name FROM dict_item WHERE type_code = ? AND is_active = 1 ORDER BY sort, code`).all(t);
        if (items.length) {
            out[t] = items;
            continue;
        }
        /* 兼容:类型即表的基础数据(如 EmploymentRelationState 由后续里程碑填充) */
        out[t] = [];
    }
    ok(res, out);
});
/* ---------- P190 基础数据维护:/api/sys/basicdata/:cat/options(前端 系统设置·基础数据 页) ----------
   存储 = dict_item(type_code = 类别);GET 列表含关联字段与 usedBy;POST/PUT/DELETE 维护。
   code 允许为空,服务端回退为 name;UNIQUE(type_code, code) 冲突 → 409。 */
const SBD_SELECT = 'SELECT id, code, name, field1_name AS field1Name, field1_value AS field1Value, field2_name AS field2Name, field2_value AS field2Value, sort AS sortOrder, is_active AS isActive FROM dict_item WHERE type_code = ? ORDER BY sort, code';
/* 2026-12-24 基础数据类别目录(单据编辑器劳动合同主体联动按 label 找类别;与主系统 BasicDataCats 对齐) */
const BASICDATA_CATS = [
    { typeCode: 'CSF7DEMO', label: '劳动合同主体' },
];
sysRouter.get('/basicdata/categories', (_req, res) => {
    ok(res, BASICDATA_CATS);
});
sysRouter.get('/basicdata/:cat/options', (req, res) => {
    const cat = String(req.params.cat || '');
    const rows = db.prepare(`${SBD_SELECT}`).all(cat);
    ok(res, rows.map(r => ({ ...r, isActive: !!r.isActive, usedBy: 0 })));
});
sysRouter.post('/basicdata/:cat/options', (req, res) => {
    const cat = String(req.params.cat || '');
    const b = (req.body || {});
    const name = String(b.name ?? '').trim();
    if (!cat)
        return fail(res, 400, 'VALIDATION_FAILED', '类别必填');
    if (!name)
        return fail(res, 400, 'VALIDATION_FAILED', '名称必填');
    const code = String(b.code ?? '').trim() || name;
    try {
        db.prepare(`INSERT INTO dict_item (id, type_code, code, name, field1_name, field1_value, field2_name, field2_value, sort, is_active)
                VALUES (?,?,?,?,?,?,?,?,?,?)`)
            .run(uuid(), cat, code, name, b.field1Name ?? null, b.field1Value ?? null, b.field2Name ?? null, b.field2Value ?? null, Number(b.sortOrder) || 0, b.isActive === false ? 0 : 1);
        const row = db.prepare(`${SBD_SELECT} AND code = ?`).get(cat, code);
        ok(res, { id: row.id });
    }
    catch (e) {
        const msg = String(e?.message || '');
        if (msg.includes('UNIQUE'))
            return fail(res, 409, 'CONFLICT', `编码 ${code} 在该类别下已存在`);
        return fail(res, 500, 'INTERNAL', msg.slice(0, 120));
    }
});
sysRouter.put('/basicdata/:cat/options/:id', (req, res) => {
    const cat = String(req.params.cat || '');
    const id = String(req.params.id || '');
    const b = (req.body || {});
    const name = String(b.name ?? '').trim();
    if (!cat || !id)
        return fail(res, 400, 'VALIDATION_FAILED', '类别与ID必填');
    if (!name)
        return fail(res, 400, 'VALIDATION_FAILED', '名称必填');
    const code = String(b.code ?? '').trim() || name;
    const exists = db.prepare(`SELECT id FROM dict_item WHERE id = ? AND type_code = ?`).get(id, cat);
    if (!exists)
        return fail(res, 404, 'NOT_FOUND', '选项不存在');
    try {
        db.prepare(`UPDATE dict_item SET code = ?, name = ?, field1_name = ?, field1_value = ?, field2_name = ?, field2_value = ?, sort = ?, is_active = ? WHERE id = ? AND type_code = ?`)
            .run(code, name, b.field1Name ?? null, b.field1Value ?? null, b.field2Name ?? null, b.field2Value ?? null, Number(b.sortOrder) || 0, b.isActive === false ? 0 : 1, id, cat);
        ok(res, { id });
    }
    catch (e) {
        const msg = String(e?.message || '');
        if (msg.includes('UNIQUE'))
            return fail(res, 409, 'CONFLICT', `编码 ${code} 在该类别下已存在`);
        return fail(res, 500, 'INTERNAL', msg.slice(0, 120));
    }
});
sysRouter.delete('/basicdata/:cat/options/:id', (req, res) => {
    const cat = String(req.params.cat || '');
    const id = String(req.params.id || '');
    if (!cat || !id)
        return fail(res, 400, 'VALIDATION_FAILED', '类别与ID必填');
    const r = db.prepare(`DELETE FROM dict_item WHERE id = ? AND type_code = ?`).run(id, cat);
    if (!r.changes)
        return fail(res, 404, 'NOT_FOUND', '选项不存在');
    ok(res, { deleted: r.changes });
});
/* ---------- P247 自定义字段定义:/api/sys/fielddefs(F7 等扩展字段) ---------- */
const FD_SELECT = 'SELECT id, entity, code, name, data_type AS dataType, dict_type_code AS dictTypeCode, group_name AS groupName, is_required AS isRequired, is_sensitive AS isSensitive, max_length AS maxLength, sort_order AS sortOrder, is_active AS isActive FROM sys_fielddef';
const fdView = (id) => db.prepare(`${FD_SELECT} WHERE id = ?`).get(id);
sysRouter.get('/fielddefs', (req, res) => {
    const entity = String(req.query.entity || '');
    const includeInactive = String(req.query.includeInactive || '') === 'true';
    const rows = db.prepare(`${FD_SELECT} WHERE entity = ? ${includeInactive ? '' : 'AND is_active = 1'} ORDER BY sort_order, code`).all(entity);
    ok(res, rows);
});
sysRouter.post('/fielddefs', (req, res) => {
    const b = (req.body || {});
    const entity = String(b.entityType ?? '').trim();
    const code = String(b.code ?? '').trim();
    const name = String(b.name ?? '').trim();
    if (!entity || !code || !name)
        return fail(res, 400, 'VALIDATION_FAILED', 'entity/code/name 必填');
    const dataType = Number(b.dataType) || 1;
    try {
        const id = uuid();
        db.prepare(`INSERT INTO sys_fielddef (id, entity, code, name, data_type, dict_type_code, group_name, is_required, is_sensitive, max_length, sort_order, is_active, created_at)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
            .run(id, entity, code, name, dataType, b.dictTypeCode || null, b.groupName || null, 0, 0, b.maxLength ?? null, Number(b.sortOrder) || 0, b.isActive === false ? 0 : 1, new Date().toISOString());
        ok(res, fdView(id));
    }
    catch (e) {
        const msg = String(e?.message || '');
        if (msg.includes('UNIQUE'))
            return fail(res, 409, 'CONFLICT', `字段代码 ${code} 已存在`);
        return fail(res, 500, 'INTERNAL', msg.slice(0, 120));
    }
});
sysRouter.put('/fielddefs/:id', (req, res) => {
    const id = String(req.params.id || '');
    const b = (req.body || {});
    const name = String(b.name ?? '').trim();
    if (!id || !name)
        return fail(res, 400, 'VALIDATION_FAILED', 'id/name 必填');
    const exists = db.prepare(`SELECT id FROM sys_fielddef WHERE id = ?`).get(id);
    if (!exists)
        return fail(res, 404, 'NOT_FOUND', '字段定义不存在');
    db.prepare(`UPDATE sys_fielddef SET name = ?, data_type = ?, dict_type_code = ?, is_active = ? WHERE id = ?`)
        .run(name, Number(b.dataType) || 1, b.dictTypeCode || null, b.isActive === false ? 0 : 1, id);
    ok(res, fdView(id));
});
sysRouter.delete('/fielddefs/:id', (req, res) => {
    const id = String(req.params.id || '');
    if (!id)
        return fail(res, 400, 'VALIDATION_FAILED', 'id 必填');
    const r = db.prepare(`DELETE FROM sys_fielddef WHERE id = ?`).run(id);
    if (!r.changes)
        return fail(res, 404, 'NOT_FOUND', '字段定义不存在');
    ok(res, { deleted: r.changes });
});
sysRouter.post('/fielddefs/:id/toggle', (req, res) => {
    const id = String(req.params.id || '');
    const row = db.prepare(`SELECT is_active FROM sys_fielddef WHERE id = ?`).get(id);
    if (!row)
        return fail(res, 404, 'NOT_FOUND', '字段定义不存在');
    db.prepare(`UPDATE sys_fielddef SET is_active = ? WHERE id = ?`).run(row.is_active ? 0 : 1, id);
    ok(res, fdView(id));
});
/* ---------- P190 报表中心·导出申请(/api/sys/exports 系列,2026-12-30 死功能补齐) ----------
   流程:申请(待审1)→批准(2)/驳回(3)→下载一次(生成 CSV+水印+SHA256 留痕,置已完成4)。
   字段目录与前端 EXPORT_FIELDS 对齐;_sensitive 三项(Mobile/Email/BirthDate)命中即 containsSensitive。 */
const EXPORT_REQUESTER = '个人版';
const exportRowView = (r) => ({
    id: r.id, requestNo: r.request_no, entityType: r.entity_type,
    fieldList: r.field_list.split(',').map(k => EXPORT_FIELD_DEFS.find(d => d.key === k)?.label ?? k).join(','),
    rowEstimate: r.row_estimate, containsSensitive: !!r.contains_sensitive, status: r.status,
    reason: r.reason, approvedAt: r.approved_at, rejectReason: r.reject_reason,
    fileHash: r.file_hash, completedAt: r.completed_at, createdAt: r.created_at,
    requester: r.requester ?? EXPORT_REQUESTER, mine: true,
});
/* POST /api/sys/exports {entityType,fieldList,reason} — 提交导出申请(置待审) */
sysRouter.post('/exports', (req, res) => {
    const b = (req.body || {});
    if ((b.entityType ?? '') !== 'emp.Employee')
        return fail(res, 400, 'VALIDATION_FAILED', '暂仅支持 emp.Employee 导出');
    const reason = String(b.reason ?? '').trim();
    if (!reason)
        return fail(res, 400, 'VALIDATION_FAILED', '事由不能为空');
    const fields = Array.from(new Set(b.fieldList ?? []));
    if (!fields.length)
        return fail(res, 400, 'VALIDATION_FAILED', '至少选择一个导出字段');
    const unknown = fields.filter(k => !EXPORT_FIELD_DEFS.some(d => d.key === k));
    if (unknown.length)
        return fail(res, 400, 'VALIDATION_FAILED', `未知字段:${unknown.join(',')}`);
    const rows = exportRosterRows();
    const containsSensitive = fields.some(k => EXPORT_FIELD_DEFS.find(d => d.key === k)?.sensitive) ? 1 : 0;
    const now = new Date().toISOString();
    const day = now.slice(0, 10).replace(/-/g, '');
    const seq = db.prepare(`SELECT COUNT(*) AS c FROM sys_export_request WHERE created_at >= ?`).get(`${now.slice(0, 10)}T00:00:00`).c + 1;
    const requestNo = `EX${day}${String(seq).padStart(4, '0')}`;
    const id = uuid();
    db.prepare(`INSERT INTO sys_export_request (id, request_no, entity_type, field_list, reason, status, contains_sensitive, row_estimate, requester, created_at, updated_at)
              VALUES (?,?,?,?,?,1,?,?,?,?,?)`)
        .run(id, requestNo, b.entityType, fields.join(','), reason, containsSensitive, rows.length, EXPORT_REQUESTER, now, now);
    ok(res, { requestNo, rowEstimate: rows.length, containsSensitive: !!containsSensitive });
});
/* GET /api/sys/exports — 申请列表(倒序) */
sysRouter.get('/exports', (_req, res) => {
    const rows = db.prepare(`SELECT * FROM sys_export_request ORDER BY created_at DESC, request_no DESC`).all();
    ok(res, rows.map(exportRowView));
});
/* POST /api/sys/exports/:id/approve — 批准(待审→已批准) */
sysRouter.post('/exports/:id/approve', (req, res) => {
    const id = String(req.params.id || '');
    const r = db.prepare(`SELECT id, status FROM sys_export_request WHERE id = ?`).get(id);
    if (!r)
        return fail(res, 404, 'NOT_FOUND', '导出申请不存在');
    if (r.status !== 1)
        return fail(res, 409, 'CONFLICT', '仅待审申请可批准');
    db.prepare(`UPDATE sys_export_request SET status = 2, approved_at = ?, decided_by = ?, updated_at = ? WHERE id = ?`)
        .run(new Date().toISOString(), EXPORT_REQUESTER, new Date().toISOString(), id);
    ok(res, { id, status: 2 });
});
/* POST /api/sys/exports/:id/reject {reason} — 驳回(待审→已驳回) */
sysRouter.post('/exports/:id/reject', (req, res) => {
    const id = String(req.params.id || '');
    const reason = String((req.body || {}).reason ?? '').trim();
    if (!reason)
        return fail(res, 400, 'VALIDATION_FAILED', '驳回事由不能为空');
    const r = db.prepare(`SELECT id, status FROM sys_export_request WHERE id = ?`).get(id);
    if (!r)
        return fail(res, 404, 'NOT_FOUND', '导出申请不存在');
    if (r.status !== 1)
        return fail(res, 409, 'CONFLICT', '仅待审申请可驳回');
    db.prepare(`UPDATE sys_export_request SET status = 3, reject_reason = ?, decided_by = ?, updated_at = ? WHERE id = ?`)
        .run(reason, EXPORT_REQUESTER, new Date().toISOString(), id);
    ok(res, { id, status: 3 });
});
/* GET /api/sys/exports/:id/download — 下载(已批准→已完成,一次有效;CSV 含水印行,SHA256 落库) */
sysRouter.get('/exports/:id/download', (req, res) => {
    const id = String(req.params.id || '');
    const r = db.prepare(`SELECT * FROM sys_export_request WHERE id = ?`).get(id);
    if (!r)
        return fail(res, 404, 'NOT_FOUND', '导出申请不存在');
    if (r.status === 4)
        return fail(res, 409, 'CONFLICT', '该申请已下载过(一次有效),如需再导请重新申请');
    if (r.status !== 2)
        return fail(res, 409, 'CONFLICT', '仅已批准的申请可下载');
    const fields = r.field_list.split(',').map(k => EXPORT_FIELD_DEFS.find(d => d.key === k)).filter(Boolean);
    const rows = exportRosterRows();
    const q = (s) => `"${String(s).replace(/"/g, '""')}"`;
    const lines = [fields.map(f => q(f.label)).join(',')];
    for (const row of rows)
        lines.push(fields.map(f => q(exportFieldValues(f, row))).join(','));
    const wm = `# 导出水印: 单号=${r.request_no} 申请人=${r.requester ?? EXPORT_REQUESTER} 时间=${new Date().toISOString()} 内容按申请字段生成,敏感字段见申请单`;
    lines.push(wm);
    const csv = '\ufeff' + lines.join('\r\n');
    const sha = createHash('sha256').update(csv, 'utf8').digest('hex');
    db.prepare(`UPDATE sys_export_request SET status = 4, file_hash = ?, completed_at = ?, updated_at = ? WHERE id = ?`)
        .run(sha, new Date().toISOString(), new Date().toISOString(), id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="export-${r.request_no}.csv"`);
    res.setHeader('X-Export-Sha256', sha);
    res.send(csv);
});
