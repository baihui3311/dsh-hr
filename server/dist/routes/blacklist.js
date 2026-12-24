import { Router } from 'express';
import { db, uuid, ok, wrap, OPEN_END } from '../db.js';
export const blacklistRouter = Router();
/* GET /api/emp/blacklist?kw= */
blacklistRouter.get('/blacklist', wrap((req, res) => {
    const kw = (req.query.kw || '').trim();
    const rows = db.prepare(`
    SELECT b.id, b.employee_head_id AS headId, b.reason, NULL AS remark, b.created_at AS addedDate,
           h.code, e.name, e.gender, e.left_on AS leftDate, e.id_card_no
    FROM blacklist b
    JOIN employee_head h ON h.id = b.employee_head_id
    LEFT JOIN employee e ON e.head_id = b.employee_head_id AND e.effective_to = ?
    ORDER BY b.created_at DESC`).all(OPEN_END);
    const kwL = kw.toLowerCase();
    const data = rows
        .filter(r => !kw || (r.name || '').toLowerCase().includes(kwL) || r.code.toLowerCase().includes(kwL))
        .map(r => {
        const mem = db.prepare(`SELECT m.position_head_id FROM position_member m WHERE m.employee_head_id = ? AND m.is_primary = 1 AND m.end_date = ? LIMIT 1`)
            .get(r.headId, OPEN_END);
        let orgName = null, posName = null;
        if (mem) {
            const pos = db.prepare(`SELECT p.name FROM position p WHERE p.head_id = ? AND p.effective_to = ?`).get(mem.position_head_id, OPEN_END);
            posName = pos?.name ?? null;
            const head = db.prepare(`SELECT org_unit_head_id FROM position_head WHERE id = ?`).get(mem.position_head_id);
            if (head?.org_unit_head_id) {
                const org = db.prepare(`SELECT name FROM org_unit WHERE head_id = ? AND effective_to = ?`).get(head.org_unit_head_id, OPEN_END);
                orgName = org?.name ?? null;
            }
        }
        return {
            id: r.id, headId: r.headId, code: r.code, name: r.name,
            idCardMasked: !r.id_card_no ? null : r.id_card_no.length >= 11 ? r.id_card_no.slice(0, 6) + '********' + r.id_card_no.slice(-4) : '****',
            orgName, posName,
            gender: r.gender === 1 ? '男' : r.gender === 2 ? '女' : null,
            leftDate: r.leftDate, leaveReason: null,
            reason: r.reason ?? '', addedDate: (r.addedDate || '').slice(0, 10),
            operator: '个人版', source: null, remark: null,
        };
    });
    ok(res, data);
}));
/* POST /api/emp/blacklist {items:[{employeeHeadId, reason, remark?}]} */
blacklistRouter.post('/blacklist', wrap((req, res) => {
    const { items } = req.body;
    const added = [];
    const skipped = [];
    for (const it of items || []) {
        if (!it.employeeHeadId)
            continue;
        if (db.prepare(`SELECT 1 FROM blacklist WHERE employee_head_id = ?`).get(it.employeeHeadId)) {
            skipped.push(it.employeeHeadId);
            continue;
        }
        db.prepare(`INSERT INTO blacklist (id, employee_head_id, reason, created_at) VALUES (?,?,?,?)`)
            .run(uuid(), it.employeeHeadId, it.reason || '', new Date().toISOString());
        added.push(it.employeeHeadId);
    }
    ok(res, { added, skipped });
}));
/* DELETE /api/emp/blacklist/:headId */
blacklistRouter.delete('/blacklist/:headId', wrap((req, res) => {
    db.prepare(`DELETE FROM blacklist WHERE employee_head_id = ?`).run(req.params.headId);
    ok(res, { data: true });
}));
