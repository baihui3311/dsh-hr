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
    const orgInfo = new Map(db.prepare(`SELECT head_id, name, long_code FROM org_unit WHERE effective_to = ?`).all(OPEN_END).map(r => [r.head_id, r]));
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
            orgHeadId: orgHead, orgCode: null, orgLongCode: org?.long_code ?? null, orgType: null,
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
        const anc = db.prepare(`SELECT name FROM org_unit WHERE long_code = ? AND effective_to = ?`).get(parts.slice(0, i + 1).join('/'), OPEN_END);
        if (anc && anc.hierarchy_level <= 2)
            return anc.name;
    }
    return self.name;
}
/* POST /api/org/positions {orgUnitHeadId, code, name, headcount?, parentHeadId?, effectiveFrom?} */
positionRouter.post('/positions', wrap((req, res) => {
    const { orgUnitHeadId, code, name, headcount, parentHeadId, effectiveFrom } = req.body;
    if (!code?.trim() || !name?.trim())
        throw new BizError('VALIDATION_FAILED', '职位编码与名称必填');
    if (!orgUnitHeadId)
        throw new BizError('VALIDATION_FAILED', '所属部门必填');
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
    const { name, headcount, parentHeadId, gradeId, levelId } = req.body;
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
