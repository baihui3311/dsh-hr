import { Router } from 'express';
import { db, ok, wrap, today, OPEN_END } from '../db.js';
export const historyRouter = Router();
/* GET /api/emp/bills/history?employeeHeadId= — M2 范围:posts=任职行(初始行),grades=[](M3 单据引擎后补) */
historyRouter.get('/bills/history', wrap((req, res) => {
    const employeeHeadId = req.query.employeeHeadId;
    const date = today();
    const members = db.prepare(`SELECT * FROM position_member WHERE employee_head_id = ? ORDER BY start_date`).all(employeeHeadId);
    /* P229 主任职显示归一:段结束=下一段主任职开始前一日 */
    const primIdx = members.map((m, i) => m.is_primary ? i : -1).filter(i => i >= 0);
    const dispEnd = new Map();
    for (let k = 0; k + 1 < primIdx.length; k++) {
        const curEnd = members[primIdx[k]].end_date;
        const nextStart = members[primIdx[k + 1]].start_date;
        if (curEnd >= nextStart) {
            const d = new Date(nextStart);
            d.setDate(d.getDate() - 1);
            dispEnd.set(primIdx[k], d.toISOString().slice(0, 10));
        }
    }
    const segs = db.prepare(`SELECT rs.name AS rel_name, e.effective_from, e.effective_to FROM employee e LEFT JOIN relation_state rs ON rs.code = e.relation_code WHERE e.head_id = ? ORDER BY e.seq_no`).all(employeeHeadId);
    const stateAt = (d) => {
        const hit = segs.filter(s => s.effective_from <= d).sort((a, b) => b.effective_from.localeCompare(a.effective_from))[0];
        return hit?.rel_name ?? null;
    };
    const orgCur = db.prepare(`SELECT head_id, name, long_code, hierarchy_level FROM org_unit WHERE effective_from <= ? AND effective_to > ?`).all(date, date);
    const companyOf = (longCode, level) => {
        if (!longCode)
            return null;
        const self = orgCur.find(o => o.long_code === longCode);
        if (!self)
            return null;
        if (level != null && level <= 2)
            return self.name;
        const parts = longCode.split('/');
        for (let i = parts.length - 2; i >= 1; i--) {
            const anc = orgCur.find(o => o.long_code === parts.slice(0, i + 1).join('/'));
            if (anc && anc.hierarchy_level <= 2)
                return anc.name;
        }
        return self.name;
    };
    const posts = members.map((m, i) => {
        const pos = db.prepare(`SELECT p.name AS pname, h.code AS pcode, h.org_unit_head_id FROM position p JOIN position_head h ON h.id = p.head_id WHERE p.head_id = ? AND p.effective_to = ?`)
            .get(m.position_head_id, OPEN_END);
        const org = pos?.org_unit_head_id ? db.prepare(`SELECT name, long_code, hierarchy_level FROM org_unit WHERE head_id = ? AND effective_to = ?`).get(pos.org_unit_head_id, OPEN_END) : undefined;
        const end = dispEnd.has(i) ? dispEnd.get(i) : (m.end_date >= OPEN_END ? null : m.end_date);
        return {
            billNo: null,
            start: m.start_date,
            end,
            position: pos ? `${pos.pcode} ${pos.pname}`.trim() : null,
            dept: org?.name ?? null,
            company: companyOf(org?.long_code ?? null, org?.hierarchy_level ?? null),
            relationState: end ? stateAt(end) : stateAt(today()),
            isPrimary: !!m.is_primary,
            assignmentType: m.assignment_type,
            positionType: m.assignment_type === 2 || m.assignment_type === 3 ? '兼职任职' : '主职任职',
            changeType: '初始',
            changeReason: '初始化',
            remark: m.remark,
        };
    });
    ok(res, { posts, grades: [] });
}));
