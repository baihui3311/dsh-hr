/* report-service.ts — 月度人力报表统计(自 routes/ai.ts GET /report/monthly handler 抽取;路由与微信桥共用) */
import { db } from '../db.js';
export function monthlyReport(year, month) {
    const monthStart = `${year}-${String(month).padStart(2, '0')}-01`;
    const nm = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
    const onDuty = db.prepare(`SELECT COUNT(*) AS n FROM employee WHERE effective_from <= ? AND effective_to > ? AND relation_code NOT IN ('008','009','010','011','012','013')`).get(nm, nm).n;
    const hires = db.prepare(`SELECT COUNT(*) AS n FROM employee WHERE effective_from >= ? AND effective_from < ?`).get(monthStart, nm).n;
    const leaves = db.prepare(`SELECT COUNT(*) AS n FROM employee WHERE relation_code IN ('009','010','011','012','013') AND effective_from >= ? AND effective_from < ?`).get(monthStart, nm).n;
    const contracts = db.prepare(`SELECT COUNT(*) AS n FROM contract WHERE sign_date >= ? AND sign_date < ?`).get(monthStart, nm).n;
    const dist = db.prepare(`SELECT rs.name AS state, COUNT(*) AS count FROM employee e LEFT JOIN relation_state rs ON rs.code = e.relation_code WHERE e.effective_from <= ? AND e.effective_to > ? GROUP BY rs.name ORDER BY count DESC`).all(nm, nm);
    return {
        year, month,
        rows: [
            { metric: `期末在职(${year}-${String(month).padStart(2, '0')})`, value: String(onDuty) },
            { metric: '本月入职', value: String(hires) },
            { metric: '本月离职(含退休)', value: String(leaves) },
            { metric: '本月新签合同', value: String(contracts) },
        ],
        dist: dist.map(d => ({ state: d.state ?? '未知', count: d.count })),
    };
}
