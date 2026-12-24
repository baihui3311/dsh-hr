import { Router } from 'express';
import { db, ok, wrap, today, OPEN_END } from '../db.js';
export const reportsRouter = Router();
/* GET /api/report/establishment — 编制报表(按组织聚合) */
reportsRouter.get('/establishment', wrap((_req, res) => {
    const date = today();
    const orgs = db.prepare(`SELECT u.head_id, h.code, u.name, u.long_code, u.hierarchy_level FROM org_unit u JOIN org_unit_head h ON h.id = u.head_id WHERE u.effective_from <= ? AND u.effective_to > ? ORDER BY u.sort_code, u.long_code`).all(date, date);
    const positions = db.prepare(`SELECT h.org_unit_head_id, COUNT(*) AS n, COALESCE(SUM(p.headcount), 0) AS hc
      FROM position_head h JOIN position p ON p.head_id = h.id AND p.effective_to = ?
      WHERE h.is_deleted = 0 GROUP BY h.org_unit_head_id`).all(OPEN_END);
    const posByOrg = new Map(positions.map(p => [p.org_unit_head_id, p]));
    const onDutyRows = db.prepare(`SELECT m.org_unit_head_id, COUNT(*) AS n FROM position_member m
      WHERE m.is_primary = 1 AND m.start_date <= ? AND m.end_date >= ?
        AND EXISTS (SELECT 1 FROM employee e WHERE e.head_id = m.employee_head_id AND e.head_id = m.employee_head_id AND e.effective_from <= ? AND e.effective_to >= ? AND e.relation_code NOT IN ('008','009','010','011','012','013'))
      GROUP BY m.org_unit_head_id`).all(date, date, date, date);
    const onDutyByOrg = new Map(onDutyRows.map(r => [r.org_unit_head_id, r.n]));
    const rows = orgs.map(o => {
        const p = posByOrg.get(o.head_id);
        const positionsN = p?.n ?? 0;
        const headcount = p?.hc ?? 0;
        const occupied = onDutyByOrg.get(o.head_id) ?? 0;
        return {
            headId: o.head_id, code: o.code, name: o.name, level: o.hierarchy_level,
            positions: positionsN, headcount,
            occupied, asHeadcount: occupied,
            vacancy: headcount > occupied ? headcount - occupied : null,
            overflow: occupied > headcount ? occupied - headcount : null,
            onDuty: occupied,
        };
    });
    const totals = rows.reduce((a, r) => ({
        headcount: a.headcount + r.headcount, occupied: a.occupied + r.occupied,
        asHeadcount: a.asHeadcount + r.asHeadcount,
        vacancy: a.vacancy + (r.vacancy ?? 0), overflow: a.overflow + (r.overflow ?? 0), onDuty: a.onDuty + r.onDuty,
    }), { headcount: 0, occupied: 0, asHeadcount: 0, vacancy: 0, overflow: 0, onDuty: 0 });
    ok(res, rows, { totals, asOf: date });
}));
/* GET /api/report/relation-dist — 用工状态分布 */
reportsRouter.get('/relation-dist', wrap((_req, res) => {
    const date = today();
    const rows = db.prepare(`SELECT rs.code AS state_id, rs.name AS state, rt.name AS type, rs.counts_against_est,
      COUNT(*) AS count FROM employee e
      LEFT JOIN relation_state rs ON rs.code = e.relation_code
      LEFT JOIN relation_type rt ON rt.id = rs.relation_type_id
      WHERE e.effective_from <= ? AND e.effective_to > ? GROUP BY rs.code ORDER BY count DESC`).all(date, date);
    const total = rows.reduce((a, r) => a + r.count, 0) || 1;
    ok(res, rows.map(r => ({
        stateId: r.state_id, state: r.state, type: r.type,
        againstEst: r.counts_against_est === 1,
        count: r.count, pct: Math.round((r.count / total) * 1000) / 10,
    })));
}));
/* GET /api/report/bills — 单据统计 */
reportsRouter.get('/bills', wrap((_req, res) => {
    const rows = db.prepare(`SELECT bill_type, status, COUNT(*) AS count FROM bill GROUP BY bill_type, status ORDER BY bill_type`).all();
    ok(res, rows.map(r => ({ billType: r.bill_type, status: r.status, count: r.count })), { total: rows.length });
}));
