/* bill-service.ts — 办单三端点服务(单一事实源:routes/ai.ts 端点与 wxbridge/exec.ts 共用,防逻辑漂移;设计稿 §3.2/§9.1)
   自 routes/ai.ts F4 实现抽取;复用 bills.ts 同源校验,不绕过单据校验。 */
import { db, today } from '../db.js';
export const BILL_FIELD_CONF = {
    resign: {
        label: '离职申请单', billType: 'Resign',
        missing: ['计划生效日期(YYYY-MM-DD)'],
        prefilledSql: (headId) => {
            const r = db.prepare(`SELECT e.name AS empName, rs.name AS stateName, d.name AS deptName
        FROM employee e LEFT JOIN relation_state rs ON rs.code = e.relation_code
        LEFT JOIN position_member pm ON pm.employee_head_id = e.head_id AND pm.is_primary = 1 AND pm.end_date = '2199-12-31'
        LEFT JOIN org_unit_head oh ON oh.id = pm.org_unit_head_id
        LEFT JOIN org_unit d ON d.head_id = oh.id AND d.effective_to > ?
        WHERE e.head_id = ? AND e.effective_to > ?`).get(today(), headId, today());
            return r ? { '姓名': r.empName, '当前状态': r.stateName, '所属部门': r.deptName } : {};
        },
    },
    retire: {
        label: '退休申请单', billType: 'Retire',
        missing: ['计划生效日期(YYYY-MM-DD)'],
        prefilledSql: (headId) => {
            const r = db.prepare(`SELECT e.name AS empName, rs.name AS stateName, d.name AS deptName
        FROM employee e LEFT JOIN relation_state rs ON rs.code = e.relation_code
        LEFT JOIN position_member pm ON pm.employee_head_id = e.head_id AND pm.is_primary = 1 AND pm.end_date = '2199-12-31'
        LEFT JOIN org_unit_head oh ON oh.id = pm.org_unit_head_id
        LEFT JOIN org_unit d ON d.head_id = oh.id AND d.effective_to > ?
        WHERE e.head_id = ? AND e.effective_to > ?`).get(today(), headId, today());
            return r ? { '姓名': r.empName, '当前状态': r.stateName, '所属部门': r.deptName } : {};
        },
    },
    regular: {
        label: '转正申请单', billType: 'Regular',
        missing: ['转正日期(YYYY-MM-DD)'],
        prefilledSql: (headId) => {
            const r = db.prepare(`SELECT e.name AS empName, rs.name AS stateName, e.hired_on AS hireDate
        FROM employee e LEFT JOIN relation_state rs ON rs.code = e.relation_code
        WHERE e.head_id = ? AND e.effective_to > ?`).get(headId, today());
            return r ? { '姓名': r.empName, '当前状态': r.stateName, '入职日期': r.hireDate } : {};
        },
    },
    'contract-renew': {
        label: '合同续签申请单', billType: 'ContractRenew',
        missing: ['签订日期(YYYY-MM-DD)', '开始日期(YYYY-MM-DD)', '结束日期(YYYY-MM-DD)', '期限类型(1 固定期限/2 无固定期限/3 以完成一定工作任务为期限)'],
        prefilledSql: (headId) => {
            const r = db.prepare(`SELECT e.name AS empName, c.contract_no AS contractNo, c.start_date AS startDate, c.end_date AS endDate
        FROM contract c WHERE c.employee_head_id = ? ORDER BY c.sign_date DESC LIMIT 1`).get(headId);
            return r ? { '姓名': r.empName, '现合同编号': r.contractNo, '现合同起止': `${r.startDate ?? '—'} ~ ${r.endDate ?? '—'}` } : {};
        },
    },
};
export function resolveEmployee(kw) {
    const k = kw.trim();
    let rows = [];
    if (k) {
        rows = db.prepare(`SELECT eh.id AS headId, eh.code AS code, e.name AS name,
        p.name AS posName, rs.name AS state
      FROM employee e
      JOIN employee_head eh ON eh.id = e.head_id
      LEFT JOIN position_member pm ON pm.employee_head_id = e.head_id AND pm.is_primary = 1 AND pm.end_date = '2199-12-31'
      LEFT JOIN position_head ph ON ph.id = pm.position_head_id
      LEFT JOIN position p ON p.id = ph.current_version_id
      LEFT JOIN relation_state rs ON rs.code = e.relation_code
      WHERE e.effective_to > ? AND (eh.code = ? OR e.name LIKE ?)
      ORDER BY eh.code LIMIT 9`).all(today(), k, `%${k}%`);
    }
    const exact = rows.length === 1 ? rows[0] : (rows.find(x => x.code === k) ?? null);
    return { exact, candidates: rows };
}
export function prepareBill(kind, employeeHeadId) {
    const conf = BILL_FIELD_CONF[kind];
    if (!conf)
        return { kind, kindLabel: kind, employeeHeadId: employeeHeadId ?? null, empLabel: null, prefilled: {}, missing: [], missingKeys: [], error: `单据类型 ${kind} 暂不支持对话办理` };
    const headId = String(employeeHeadId ?? '');
    const empName = db.prepare(`SELECT name FROM employee WHERE head_id = ? AND effective_to > ?`).get(headId, today())?.name ?? null;
    if (!empName)
        return { kind, kindLabel: conf.label, employeeHeadId: headId, empLabel: null, prefilled: {}, missing: [], missingKeys: [], error: '员工不存在或无现行记录' };
    const prefilled = conf.prefilledSql(headId);
    return { kind, kindLabel: conf.label, employeeHeadId: headId, empLabel: empName, prefilled, missing: conf.missing, missingKeys: conf.missing, error: null };
}
export async function submitBill(kind, employeeHeadId, fields, mode) {
    const conf = BILL_FIELD_CONF[kind];
    if (!conf)
        return { ok: false, billNo: null, billId: null, status: null, errors: [`单据类型 ${kind} 暂不支持对话办理`] };
    if (mode === 'effect')
        return { ok: false, billNo: null, billId: null, status: null, errors: ['「提交并生效」不在端点支持范围:微信侧永久禁用,工作台请在单据页走审批生效'] };
    const headId = String(employeeHeadId ?? '');
    const fs = fields ?? {};
    const plan = String((fs['计划生效日期(YYYY-MM-DD)'] ?? fs['转正日期(YYYY-MM-DD)'] ?? fs['签订日期(YYYY-MM-DD)'] ?? fs['开始日期(YYYY-MM-DD)'] ?? today()).trim());
    const missingVals = conf.missing.filter(k => !(fs[k] ?? '').trim());
    if (missingVals.length)
        return { ok: false, billNo: null, billId: null, status: null, errors: missingVals.map(k => `缺少必填项:${k}`) };
    /* 建单:与 bills.ts 各 POST handler 同源逻辑(draft=建草稿;submit=建草稿后置待审批);动态 import 避免与路由互相依赖 */
    const billsMod = await import('../routes/bills.js');
    billsMod.requireEmp(headId);
    let f;
    if (kind === 'resign') {
        billsMod.ensureNoOpenBill(headId, 'Resign', plan, '离职单');
        f = billsMod.createBill('Resign', headId, plan, null);
        billsMod.insertLine(f.id, 1, 'TargetRelation', null, '辞职', headId);
        billsMod.insertLine(f.id, 2, 'LastWorkDate', null, plan, headId);
    }
    else if (kind === 'retire') {
        billsMod.ensureNoOpenBill(headId, 'Retire', plan, '退休单');
        f = billsMod.createBill('Retire', headId, plan, null);
        billsMod.insertLine(f.id, 1, 'TargetRelation', null, '退休', headId);
        billsMod.insertLine(f.id, 2, 'LastWorkDate', null, plan, headId);
    }
    else if (kind === 'regular') {
        billsMod.ensureNoOpenBill(headId, 'Regular', plan, '转正单');
        f = billsMod.createBill('Regular', headId, plan, null);
        billsMod.insertLine(f.id, 1, 'ExpectRegular', null, plan, headId);
        billsMod.insertLine(f.id, 2, 'ActualRegular', null, plan, headId);
    }
    else {
        billsMod.ensureNoOpenBill(headId, conf.billType, plan, conf.label);
        f = billsMod.createBill(conf.billType, headId, plan, null);
        let seq = 0;
        for (const [k, v] of Object.entries(fs)) {
            if (!v || k.includes('YYYY-MM-DD') || ['姓名', '当前状态', '所属部门', '入职日期', '现合同编号', '现合同起止'].includes(k))
                continue;
            billsMod.insertLine(f.id, ++seq, k, null, v, headId);
        }
    }
    let status = 1;
    if (mode === 'submit') {
        billsMod.setStatus(f.id, 2);
        status = 2;
    }
    return { ok: true, billNo: f.billNo, billId: f.id, status, errors: [] };
}
