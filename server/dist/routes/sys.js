import { Router } from 'express';
import { db, ok, fail, uuid } from '../db.js';
export const sysRouter = Router();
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
