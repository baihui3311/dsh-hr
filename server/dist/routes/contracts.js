import { Router } from 'express';
import { db, uuid, ok, BizError, wrap, today, OPEN_END } from '../db.js';
import { listFor, saveUpload } from './attachments.js';
export const contractsRouter = Router();
const statusNameOf = (r) => {
    const t = today();
    if (r.terminate_date && r.terminate_date < t)
        return '已终止';
    if (r.free_date && r.free_date < t)
        return '已解除';
    if (r.end_date && r.end_date < t)
        return '已到期';
    return r.status === 4 ? '已续签' : '履行中';
};
function shape(r) {
    const emp = db.prepare(`SELECT h.code, e.name FROM employee_head h JOIN employee e ON e.head_id = h.id AND e.effective_to = ? WHERE h.id = ?`)
        .get(OPEN_END, r.employee_head_id);
    const mem = db.prepare(`SELECT position_head_id FROM position_member WHERE employee_head_id = ? AND is_primary = 1 AND end_date = ? LIMIT 1`).get(r.employee_head_id, OPEN_END);
    let posName = null;
    if (mem) {
        const pos = db.prepare(`SELECT name FROM position WHERE head_id = ? AND effective_to = ?`).get(mem.position_head_id, OPEN_END);
        posName = pos?.name ?? null;
    }
    const signNo = db.prepare(`SELECT COUNT(*) AS n FROM contract WHERE employee_head_id = ? AND id <= ?`).get(r.employee_head_id, r.id).n;
    const src = r.source_bill_id ? db.prepare(`SELECT bill_no FROM bill WHERE id = ?`).get(r.source_bill_id) : undefined;
    return {
        id: r.id, employeeHeadId: r.employee_head_id,
        empCode: emp?.code ?? null, empName: emp?.name ?? null,
        contractNo: r.contract_no, typeName: r.category, contractTypeName: r.category,
        periodKind: r.period_kind ? Number(r.period_kind) : null,
        startDate: r.start_date, endDate: r.end_date, signedOn: r.sign_date, signDate: r.sign_date,
        signNo, status: r.status, statusName: statusNameOf(r),
        partyA: r.party_a, partyRep: r.party_rep, partyAddr: r.party_addr, partyAddrB: r.addr_b,
        termDate: r.terminate_date, freeDate: r.free_date,
        srcContractNo: src?.bill_no ?? null, posName, remark: r.remark, scope: r.scope,
    };
}
/* 列筛选口径(2026-12-30 用户指定:台账列表字段逐列筛选):cols=JSON{列键:包含串},按显示列文本过滤(不区分大小写),键=下方 colText 的键 */
function colText(s) {
    const v = (k) => String(s[k] ?? '');
    const pk = Number(s.periodKind);
    return {
        emp: `${v('empCode')} ${v('empName')}`.trim(),
        pos: v('posName'),
        contractNo: v('contractNo'),
        typeName: v('typeName'),
        partyA: v('partyA'),
        partyRep: v('partyRep'),
        partyAddr: v('partyAddr'),
        partyAddrB: v('partyAddrB'),
        periodKind: pk === 1 ? '固定期限' : pk === 2 ? '无固定期限' : pk === 3 ? '以完成一定工作任务为期限' : '',
        signedOn: v('signedOn'),
        startDate: v('startDate'),
        endDate: s.endDate == null || s.endDate === '' ? '长期' : v('endDate'),
        freeDate: v('freeDate'),
        termDate: v('termDate'),
        actualYears: '',
        statusName: v('statusName'),
        srcContractNo: v('srcContractNo'),
        signNo: v('signNo'),
        remark: v('remark'),
    };
}
/* GET /api/emp/contracts — 台账(status/kw/scope/page/size/cols)或按员工 */
contractsRouter.get('/', wrap((req, res) => {
    const q = req.query;
    if (q.employeeHeadId) {
        const rows = db.prepare(`SELECT * FROM contract WHERE employee_head_id = ? ORDER BY start_date`).all(q.employeeHeadId);
        ok(res, rows.map(shape));
        return;
    }
    const page = Math.max(1, parseInt(q.page || '1', 10) || 1);
    const size = Math.min(200, Math.max(1, parseInt(q.size || '20', 10) || 20));
    const conds = ['1=1'];
    const args = [];
    if (q.scope) {
        conds.push('scope = ?');
        args.push(q.scope);
    }
    if (q.kw && q.kw.trim()) {
        conds.push(`(contract_no LIKE ? OR employee_head_id IN (SELECT e.head_id FROM employee e JOIN employee_head h ON h.id = e.head_id WHERE e.name LIKE ? OR h.code LIKE ?))`);
        args.push(`%${q.kw.trim()}%`, `%${q.kw.trim()}%`, `%${q.kw.trim()}%`);
    }
    const rows0 = db.prepare(`SELECT * FROM contract WHERE ${conds.join(' AND ')} ORDER BY created_at DESC`).all(...args);
    /* 状态筛选按日期现算口径(主系统 ed145d6) */
    let filtered = rows0;
    const t0 = today();
    const mA = (n) => { const d = new Date(t0 + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };
    /* 到期核算口径(2026-12-30 用户指定):11=到期未签(已过到期日且该员工此后无新合同) 12=一月到期(今天<=到期日<=+1月) 13=三月到期(+1月<到期日<=+3月) */
    if (q.status === '11' || q.status === '12' || q.status === '13') {
        if (q.status === '11') {
            const latestByEmp = new Map();
            for (const r of rows0) {
                const cur = latestByEmp.get(r.employee_head_id);
                if (!cur || r.created_at > cur)
                    latestByEmp.set(r.employee_head_id, r.created_at);
            }
            filtered = filtered.filter(r => !!(r.end_date && r.end_date < t0) && latestByEmp.get(r.employee_head_id) === r.created_at);
        }
        else if (q.status === '12') {
            const m1 = mA(1);
            filtered = filtered.filter(r => !!(r.end_date && r.end_date >= t0 && r.end_date <= m1));
        }
        else {
            const m1 = mA(1);
            const m3 = mA(3);
            filtered = filtered.filter(r => !!(r.end_date && r.end_date > m1 && r.end_date <= m3));
        }
    }
    else if (q.status) {
        filtered = filtered.filter(r => statusNameOf(r) === { 1: '履行中', 2: '已解除', 3: '已终止', 4: '已续签' }[Number(q.status)]);
    }
    if (q.cols && q.cols.trim()) {
        try {
            const cols = JSON.parse(q.cols);
            filtered = filtered.filter(r => {
                const t = colText(shape(r));
                return Object.entries(cols).every(([k, cond]) => {
                    const op = typeof cond === 'object' && cond !== null ? String(cond.op ?? 'contains') : 'contains';
                    const raw = typeof cond === 'object' && cond !== null ? String(cond.v ?? '') : String(cond ?? '');
                    const b = raw.trim().toLowerCase();
                    const a = (t[k] ?? '').trim();
                    /* 12-31 用户指定:运算符=包含/等于/不等于/有内容/无内容/大于/小于/大于等于/小于等于 */
                    if (op === 'has')
                        return a !== '' && a !== '—';
                    if (op === 'none')
                        return a === '' || a === '—';
                    if (!b)
                        return true;
                    const l = a.toLowerCase();
                    if (op === 'eq')
                        return l === b;
                    if (op === 'ne')
                        return l !== b;
                    if (op === 'gt')
                        return l > b;
                    if (op === 'lt')
                        return l < b;
                    if (op === 'ge')
                        return l >= b;
                    if (op === 'le')
                        return l <= b;
                    return l.includes(b);
                });
            });
        }
        catch { /* cols 非法 JSON 时忽略列筛选 */ }
    }
    const total = filtered.length;
    ok(res, filtered.slice((page - 1) * size, page * size).map(shape), { total, page, size });
}));
/* POST /api/emp/contracts — 初始录入 */
contractsRouter.post('/', wrap((req, res) => {
    const b = req.body;
    const headId = String(b.employeeHeadId || '');
    if (!headId)
        throw new BizError('VALIDATION_FAILED', '员工必填');
    const contractNo = String(b.contractNo || '').trim();
    if (!contractNo)
        throw new BizError('VALIDATION_FAILED', '合同编号必填');
    if (db.prepare(`SELECT 1 FROM contract WHERE contract_no = ?`).get(contractNo))
        throw new BizError('CONFLICT', `合同编号 ${contractNo} 已存在`);
    const id = uuid();
    db.prepare(`INSERT INTO contract (id, employee_head_id, contract_no, category, period_kind, start_date, sign_date, end_date, party_a, party_rep, party_addr, addr_b, remark, status, scope, created_at)
              VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(id, headId, contractNo, b.contractTypeId ?? null, String(b.periodKind ?? ''), String(b.startDate || today()), String(b.signedOn || today()), b.endDate ?? null, null, null, null, null, b.remark ?? null, b.scope || 'labor', new Date().toISOString());
    const row = db.prepare(`SELECT * FROM contract WHERE id = ?`).get(id);
    ok(res, shape(row));
}));
/* PUT /api/emp/contracts/:id — 台账编辑 */
contractsRouter.put('/:id', wrap((req, res) => {
    const { id } = req.params;
    const b = req.body;
    const map = [
        ['contractNo', 'contract_no'], ['startDate', 'start_date'], ['endDate', 'end_date'], ['signedOn', 'sign_date'],
        ['partyA', 'party_a'], ['partyRep', 'party_rep'], ['partyAddr', 'party_addr'], ['partyAddrB', 'addr_b'],
        ['freeDate', 'free_date'], ['termDate', 'terminate_date'], ['remark', 'remark'],
    ];
    const sets = [];
    const args = [];
    for (const [k, col] of map) {
        if (k in b) {
            sets.push(`${col} = ?`);
            const v = b[k];
            args.push(v === undefined || v === null || v === '' ? null : String(v));
        }
    }
    if (b.periodKind !== undefined) {
        sets.push('period_kind = ?');
        args.push(String(b.periodKind));
    }
    if (sets.length) {
        args.push(id);
        db.prepare(`UPDATE contract SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).run(...args, new Date().toISOString());
    }
    ok(res, { data: true });
}));
/* 导入(个人版占位) */
contractsRouter.post('/import-init', wrap((_req, res) => { ok(res, []); }));
contractsRouter.get('/import-logs', wrap((_req, res) => { ok(res, []); }));
/* ---------- 附件(FE: contractsApi.attList/attUpload/attDelete) ---------- */
contractsRouter.get('/:id/attachments', wrap((req, res) => ok(res, listFor('contract', String(req.params.id)))));
contractsRouter.post('/:id/attachments', wrap((req, res) => saveUpload(req, res, 'contract', String(req.params.id))));
contractsRouter.delete('/:id/attachments/:attId', wrap((req, res) => {
    db.prepare(`DELETE FROM attachment WHERE id = ? AND biz_id = ?`).run(req.params.attId, String(req.params.id));
    ok(res, { deleted: true });
}));
