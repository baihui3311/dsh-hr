import { Router } from 'express';
import { db, uuid, ok, BizError, wrap, today, OPEN_END } from '../db.js';
import { billsHistoryHandler } from './history.js';
export const billsRouter = Router();
const PREFIX = {
    Fluctuation: 'DD', Regular: 'ZZ', Resign: 'CZ', Retire: 'TX', Reinvite: 'ZP', ReinviteFire: 'ZPZ',
    GradeAdjust: 'GA', PluralityAdd: 'JZ', PluralityDel: 'JZZ', LoanOut: 'JC', LoanBack: 'JCZ',
    ContractSign: 'Q', ContractRenew: 'Q', ContractChange: 'Q', ContractEnd: 'Q', ContractFree: 'Q',
    OtherContractSign: 'Q', Hire: 'RZ',
};
const TITLE = {
    Fluctuation: '公司内部调动', Regular: '转正申请', Resign: '离职申请', Retire: '退休申请',
    Reinvite: '返聘申请', ReinviteFire: '返聘终止申请', GradeAdjust: '职级调整',
    PluralityAdd: '兼职新增', PluralityDel: '兼职终止', LoanOut: '借出', LoanBack: '借调终止',
    ContractSign: '合同新签', ContractRenew: '合同续签', ContractChange: '合同变更',
    ContractEnd: '合同终止', ContractFree: '合同解除', OtherContractSign: '其他合同签订', Hire: '入职',
};
function nextBillNo(billType) {
    const prefix = PREFIX[billType] ?? 'XX';
    const scope = today().replace(/-/g, '');
    const rows = db.prepare(`SELECT bill_no FROM bill WHERE bill_no LIKE ?`).all(`${prefix}${scope}%`);
    let max = 0;
    for (const { bill_no } of rows) {
        const m = /(\d{4})$/.exec(bill_no);
        if (m)
            max = Math.max(max, parseInt(m[1], 10));
    }
    return `${prefix}${scope}-${String(max + 1).padStart(4, '0')}`;
}
export function insertLine(billId, seq, fieldRef, before, after, headId) {
    db.prepare(`INSERT INTO bill_line (id, bill_id, seq, field_ref, before_text, after_text, employee_head_id, created_at)
              VALUES (?,?,?,?,?,?,?,?)`)
        .run(uuid(), billId, seq, fieldRef, before, after, headId, new Date().toISOString());
}
export function journal(tableName, keyColumn, keyValue, billFid) {
    const row = db.prepare(`SELECT * FROM ${tableName} WHERE ${keyColumn} = ?`).get(keyValue);
    db.prepare(`INSERT INTO write_journal (id, table_name, key_column, key_value, operation, bill_fid, before_json, created_at)
              VALUES (?,?,?,?,?,?,?,?)`)
        .run(uuid(), tableName, keyColumn, keyValue, 'U', billFid, row ? JSON.stringify(row) : null, new Date().toISOString());
}
function insertLce(headId, billType, occurredOn, billId) {
    db.prepare(`INSERT INTO lifecycle_event (id, employee_head_id, event_type, occurred_on, bill_id, created_at)
              SELECT ?,?,?,?,?,'x' WHERE NOT EXISTS (SELECT 1 FROM lifecycle_event WHERE employee_head_id = ? AND event_type = ? AND occurred_on = ? AND bill_id = ?)`)
        .run(uuid(), headId, billType, occurredOn, billId, headId, billType, occurredOn, billId);
}
function openSeg(headId) {
    return db.prepare(`SELECT * FROM employee WHERE head_id = ? AND effective_to = ?`).get(headId, OPEN_END);
}
function coveringMember(headId, plan) {
    return db.prepare(`SELECT * FROM position_member WHERE employee_head_id = ? AND is_primary = 1 AND start_date <= ? AND end_date > ? ORDER BY start_date DESC LIMIT 1`)
        .get(headId, plan, plan);
}
function shiftDate(d, days) {
    const x = new Date(d);
    x.setDate(x.getDate() + days);
    return x.toISOString().slice(0, 10);
}
/** 段换段核心:关闭现行段(至 plan-1)+按覆盖列插新段;overrides 覆盖字段 */
function segSwap(headId, billId, plan, overrides, segIdOut) {
    const cur = openSeg(headId);
    if (!cur)
        throw new BizError('CONFLICT', '员工现行段缺失,拒绝生效');
    if (shiftDate(plan, -1) <= String(cur.effective_from))
        throw new BizError('CONFLICT', `生效日过近:现行段起始 ${cur.effective_from},最早可生效日 ${shiftDate(String(cur.effective_from), 2)}`);
    journal('employee', 'id', String(cur.id), billId);
    db.prepare(`UPDATE employee SET effective_to = ? WHERE id = ?`).run(shiftDate(plan, -1), String(cur.id));
    const cols = Object.keys(cur).filter(k => !['id', 'effective_to', 'seq_no', 'prev_version_id'].includes(k));
    const newId = uuid();
    const nextSeq = db.prepare(`SELECT MAX(seq_no) AS m FROM employee WHERE head_id = ?`).get(headId).m ?? 0;
    const vals = cols.map(k => (k in overrides ? overrides[k] : cur[k]));
    db.prepare(`INSERT INTO employee (id, head_id, seq_no, prev_version_id, effective_from, effective_to, ${cols.join(', ')})
              VALUES (?, ?, ?, ?, ?, ?, ${cols.map(() => '?').join(', ')})`)
        .run(newId, headId, nextSeq + 1, String(cur.id), plan, OPEN_END, ...vals);
    db.prepare(`UPDATE employee_head SET current_version_id = ?, updated_at = ? WHERE id = ?`).run(newId, new Date().toISOString(), headId);
    if (segIdOut)
        segIdOut.v = newId;
}
/** 段回滚:删终止段,前段恢复开放 */
function segRollback(headId, billId) {
    const cur = openSeg(headId);
    if (!cur)
        return;
    db.prepare(`DELETE FROM employee WHERE id = ?`).run(String(cur.id));
    const prev = db.prepare(`SELECT * FROM employee WHERE head_id = ? AND effective_to < ? ORDER BY seq_no DESC LIMIT 1`).get(headId, OPEN_END);
    if (prev) {
        db.prepare(`UPDATE employee SET effective_to = ? WHERE id = ?`).run(OPEN_END, String(prev.id));
        db.prepare(`UPDATE employee_head SET current_version_id = ? WHERE id = ?`).run(String(prev.id), headId);
    }
}
/** 任职变动核心(调动):截覆盖行+插新行 */
function memberMoveCore(billId, headId, toPositionHeadId, plan) {
    const cur = coveringMember(headId, plan);
    if (!cur)
        throw new BizError('CONFLICT', '生效日当天员工无在任主任职,状态已漂移,拒绝生效');
    if (plan <= shiftDate(String(cur.start_date), 1))
        throw new BizError('CONFLICT', `计划生效日过近:最早 ${shiftDate(String(cur.start_date), 2)}(旧任职行区间不可为零长度)`);
    journal('position_member', 'id', String(cur.id), billId);
    db.prepare(`UPDATE position_member SET end_date = ? WHERE id = ?`).run(shiftDate(plan, -1), String(cur.id));
    const pos = db.prepare(`SELECT id, org_unit_head_id FROM position_head WHERE id = ? AND is_deleted = 0`).get(toPositionHeadId);
    if (!pos)
        throw new BizError('CONFLICT', '调入职位不存在');
    db.prepare(`INSERT INTO position_member (id, position_head_id, employee_head_id, org_unit_head_id, is_primary, assignment_type, start_date, end_date, source_bill_id, created_at)
              VALUES (?,?,?,?,1,1,?,?,?,?)`)
        .run(uuid(), pos.id, headId, pos.org_unit_head_id, plan, OPEN_END, billId, new Date().toISOString());
}
/** 状态期行(离职/退休):主任职行截至生效日+插状态期行 */
function memberTerminalCore(billId, headId, plan) {
    const open = db.prepare(`SELECT * FROM position_member WHERE employee_head_id = ? AND is_primary = 1 AND end_date = ?`).all(headId, OPEN_END);
    for (const m of open) {
        journal('position_member', 'id', String(m.id), billId);
        db.prepare(`UPDATE position_member SET end_date = ? WHERE id = ?`).run(plan, String(m.id));
    }
    const last = open[open.length - 1];
    if (last && !db.prepare(`SELECT 1 FROM position_member WHERE employee_head_id = ? AND source_bill_id = ?`).get(headId, billId)) {
        db.prepare(`INSERT INTO position_member (id, position_head_id, employee_head_id, org_unit_head_id, is_primary, assignment_type, start_date, end_date, remark, source_bill_id, created_at)
                VALUES (?,?,?,?,1,1,?,?,?,?,?)`)
            .run(uuid(), String(last.position_head_id), headId, last.org_unit_head_id ?? null, plan, OPEN_END, last.remark ?? null, billId, new Date().toISOString());
    }
}
/* ============ 防重:同员工同类型进行中单据 ============ */
export function ensureNoOpenBill(headId, billType, plan, label) {
    const dup = db.prepare(`SELECT bill_no FROM bill WHERE employee_head_id = ? AND bill_type = ? AND plan_effective_date = ? AND status IN (1,2,3,4)`)
        .get(headId, billType, plan);
    if (dup)
        throw new BizError('CONFLICT', `该员工在此生效日已有进行中的${label}（单号 ${dup.bill_no}）`);
    const open = db.prepare(`SELECT bill_no FROM bill WHERE employee_head_id = ? AND bill_type = ? AND status IN (1,2,3)`)
        .get(headId, billType);
    if (open)
        throw new BizError('CONFLICT', `该员工已有在途的${label}（单号 ${open.bill_no}）,请先处理后再发起新单`);
}
export function createBill(billType, headId, plan, reason, extra = {}) {
    const id = uuid();
    const billNo = nextBillNo(billType);
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO bill (id, bill_no, bill_type, title, status, employee_head_id, plan_effective_date, reason, created_by, created_at, to_position_head_id, source_contract_id)
              VALUES (?,?,?,?,1,?,?,?,?,?,?,?)`)
        .run(id, billNo, billType, TITLE[billType] ?? billType, headId, plan, reason, 'local', now, extra.toPositionHeadId ?? null, extra.sourceContractId ?? null);
    return { id, billNo };
}
export function requireEmp(headId) {
    if (!db.prepare(`SELECT 1 FROM employee_head WHERE id = ? AND is_deleted = 0`).get(headId))
        throw new BizError('CONFLICT', '员工不存在');
}
/* ============ 创建端点(草稿) ============ */
billsRouter.post('/transfer-multi', wrap((req, res) => {
    const b = req.body;
    if (!b.employeeHeadIds?.length)
        throw new BizError('VALIDATION_FAILED', '请至少添加一名分录员工');
    const plan = b.planEffectiveDate;
    const pos = db.prepare(`SELECT id FROM position_head WHERE id = ? AND is_deleted = 0`).get(b.toPositionHeadId);
    if (!pos)
        throw new BizError('CONFLICT', '目标职位不存在');
    const first = createBill('Fluctuation', b.employeeHeadIds[0], plan, b.reason ?? null, { toPositionHeadId: b.toPositionHeadId });
    let seq = 0;
    for (const eh of b.employeeHeadIds) {
        requireEmp(eh);
        ensureNoOpenBill(eh, 'Fluctuation', plan, '调动单');
        const cur = coveringMember(eh, plan);
        const posCur = cur ? db.prepare(`SELECT code FROM position_head WHERE id = ?`).get(cur.position_head_id) : undefined;
        const posNew = db.prepare(`SELECT code FROM position_head WHERE id = ?`).get(b.toPositionHeadId);
        insertLine(first.id, ++seq, 'Position', posCur?.code ?? null, posNew.code, eh);
    }
    ok(res, { id: first.id, billNo: first.billNo, billType: 'Fluctuation', status: 1, planEffectiveDate: plan, entryCount: b.employeeHeadIds.length });
}));
billsRouter.post('/regular-multi', wrap((req, res) => {
    const b = req.body;
    if (!b.entries?.length)
        throw new BizError('VALIDATION_FAILED', '请至少添加一名分录员工');
    const plan = b.planEffectiveDate;
    for (const e of b.entries) {
        requireEmp(e.employeeHeadId);
        ensureNoOpenBill(e.employeeHeadId, 'Regular', plan, '转正单');
    }
    const first = createBill('Regular', b.entries[0].employeeHeadId, plan, b.reason ?? null);
    let seq = 0;
    for (const e of b.entries) {
        insertLine(first.id, ++seq, 'ExpectRegular', null, e.expectRegular ?? null, e.employeeHeadId);
        insertLine(first.id, ++seq, 'ActualRegular', null, e.actualRegular ?? plan, e.employeeHeadId);
    }
    ok(res, { id: first.id, billNo: first.billNo, billType: 'Regular', status: 1, planEffectiveDate: plan });
}));
billsRouter.post('/secondary-add-multi', wrap((req, res) => {
    const b = req.body;
    const billType = b.billType || 'PluralityAdd';
    const label = billType === 'LoanOut' ? '借调单' : '兼职单';
    if (!b.employeeHeadIds?.length)
        throw new BizError('VALIDATION_FAILED', '请至少添加一名分录员工');
    if (!db.prepare(`SELECT 1 FROM position_head WHERE id = ? AND is_deleted = 0`).get(b.toPositionHeadId))
        throw new BizError('CONFLICT', '目标职位不存在');
    const first = createBill(billType, b.employeeHeadIds[0], b.planEffectiveDate, b.reason ?? null, { toPositionHeadId: b.toPositionHeadId });
    for (const eh of b.employeeHeadIds) {
        requireEmp(eh);
        ensureNoOpenBill(eh, billType, b.planEffectiveDate, label);
    }
    if (b.expectedBackDate)
        insertLine(first.id, 1, 'ExpectedBack', null, b.expectedBackDate, null);
    ok(res, { id: first.id, billNo: first.billNo, billType, status: 1, planEffectiveDate: b.planEffectiveDate, entryCount: b.employeeHeadIds.length });
}));
billsRouter.post('/secondary-end-multi', wrap((req, res) => {
    const b = req.body;
    const billType = b.billType || 'PluralityDel';
    if (!b.employeeHeadIds?.length)
        throw new BizError('VALIDATION_FAILED', '请至少添加一名分录员工');
    const first = createBill(billType, b.employeeHeadIds[0], b.planEffectiveDate, b.reason ?? null);
    for (const eh of b.employeeHeadIds) {
        requireEmp(eh);
        ensureNoOpenBill(eh, billType, b.planEffectiveDate, '终止单');
    }
    ok(res, { id: first.id, billNo: first.billNo, billType, status: 1, planEffectiveDate: b.planEffectiveDate });
}));
billsRouter.post('/grade-adjust-multi', wrap((req, res) => {
    const b = req.body;
    if (!b.entries?.length)
        throw new BizError('VALIDATION_FAILED', '请至少添加一名分录员工');
    const first = createBill('GradeAdjust', b.entries[0].employeeHeadId, b.planEffectiveDate, b.reason ?? null);
    let seq = 0;
    for (const e of b.entries) {
        requireEmp(e.employeeHeadId);
        const g = e.newGradeId ? db.prepare(`SELECT code, name FROM job_grade WHERE id = ?`).get(e.newGradeId) : null;
        const l = e.newLevelId ? db.prepare(`SELECT code, name FROM job_level WHERE id = ?`).get(e.newLevelId) : null;
        insertLine(first.id, ++seq, 'Grade', null, g ? `${g.code} ${g.name}` : null, e.employeeHeadId);
        insertLine(first.id, ++seq, 'Level', null, l ? `${l.code} ${l.name}` : null, e.employeeHeadId);
        if (e.newGradeId)
            insertLine(first.id, ++seq, 'GradeId', null, e.newGradeId, e.employeeHeadId);
        if (e.newLevelId)
            insertLine(first.id, ++seq, 'LevelId', null, e.newLevelId, e.employeeHeadId);
        if (e.remark)
            insertLine(first.id, ++seq, 'Remark', null, e.remark, e.employeeHeadId);
    }
    ok(res, { id: first.id, billNo: first.billNo, billType: 'GradeAdjust', status: 1, planEffectiveDate: b.planEffectiveDate });
}));
billsRouter.post('/resign', wrap((req, res) => {
    const b = req.body;
    requireEmp(b.employeeHeadId);
    ensureNoOpenBill(b.employeeHeadId, 'Resign', b.planEffectiveDate, '离职单');
    const f = createBill('Resign', b.employeeHeadId, b.planEffectiveDate, b.reason ?? null);
    insertLine(f.id, 1, 'TargetRelation', null, '辞职', b.employeeHeadId);
    insertLine(f.id, 2, 'LastWorkDate', null, b.planEffectiveDate, b.employeeHeadId);
    ok(res, { id: f.id, billNo: f.billNo, billType: 'Resign', status: 1, planEffectiveDate: b.planEffectiveDate });
}));
billsRouter.post('/retire', wrap((req, res) => {
    const b = req.body;
    requireEmp(b.employeeHeadId);
    ensureNoOpenBill(b.employeeHeadId, 'Retire', b.planEffectiveDate, '退休单');
    const f = createBill('Retire', b.employeeHeadId, b.planEffectiveDate, b.reason ?? null);
    insertLine(f.id, 1, 'TargetRelation', null, '退休', b.employeeHeadId);
    insertLine(f.id, 2, 'LastWorkDate', null, b.planEffectiveDate, b.employeeHeadId);
    ok(res, { id: f.id, billNo: f.billNo, billType: 'Retire', status: 1, planEffectiveDate: b.planEffectiveDate });
}));
billsRouter.post('/reinvite', wrap((req, res) => {
    const b = req.body;
    requireEmp(b.employeeHeadId);
    ensureNoOpenBill(b.employeeHeadId, 'Reinvite', b.planEffectiveDate, '返聘单');
    const seg = openSeg(b.employeeHeadId);
    if (!seg || !['008', '009', '010', '011', '012'].includes(String(seg.relation_code)))
        throw new BizError('CONFLICT', '现行关系状态非终态,拒绝发起返聘');
    const f = createBill('Reinvite', b.employeeHeadId, b.planEffectiveDate, b.reason ?? null, { toPositionHeadId: b.toPositionHeadId });
    insertLine(f.id, 1, 'RelationState', String(seg.relation_code ?? ''), '004 退休返聘', b.employeeHeadId);
    const g = b.gradeId ? db.prepare(`SELECT code, name FROM job_grade WHERE id = ? COLLATE NOCASE`).get(b.gradeId) : null;
    const l = b.levelId ? db.prepare(`SELECT code, name FROM job_level WHERE id = ? COLLATE NOCASE`).get(b.levelId) : null;
    if (g)
        insertLine(f.id, 2, 'ReinviteGrade', null, `${g.code} ${g.name}`, b.employeeHeadId);
    if (l)
        insertLine(f.id, 3, 'ReinviteLevel', null, `${l.code} ${l.name}`, b.employeeHeadId);
    ok(res, { id: f.id, billNo: f.billNo, billType: 'Reinvite', status: 1, planEffectiveDate: b.planEffectiveDate });
}));
billsRouter.post('/reinvite-fire', wrap((req, res) => {
    const b = req.body;
    requireEmp(b.employeeHeadId);
    ensureNoOpenBill(b.employeeHeadId, 'ReinviteFire', b.planEffectiveDate, '返聘终止单');
    const seg = openSeg(b.employeeHeadId);
    if (!seg || String(seg.relation_code) !== '004')
        throw new BizError('CONFLICT', '现行关系状态非 004 退休返聘,状态已漂移,拒绝发起');
    const f = createBill('ReinviteFire', b.employeeHeadId, b.planEffectiveDate, b.reason ?? null);
    insertLine(f.id, 1, 'RelationState', '004 退休返聘', '13 返聘终止', b.employeeHeadId);
    insertLine(f.id, 2, 'TargetRelation', null, b.targetRelationState || '辞职', b.employeeHeadId);
    ok(res, { id: f.id, billNo: f.billNo, billType: 'ReinviteFire', status: 1, planEffectiveDate: b.planEffectiveDate });
}));
billsRouter.post('/contract', wrap((req, res) => {
    const b = req.body;
    const billType = String(b.billType || 'ContractSign');
    const headId = b.employeeHeadId || b.employeeHeadIds?.[0] || '';
    requireEmp(headId);
    const plan = String(b.planEffectiveDate || today());
    const f = createBill(billType, headId, plan, b.reason ?? null, { sourceContractId: b.sourceContractId ?? null });
    const lines = [
        ['ContractNo', b.contractNo], ['Category', b.category], ['PartyA', b.partyA], ['PartyRep', b.partyRep],
        ['PartyAddr', b.partyAddr], ['AddrB', b.addrB], ['PeriodKind', b.periodKind], ['StartDate', b.startDate],
        ['SignDate', b.signDate], ['EndDate', b.endDate], ['Remark', b.remark],
    ];
    let seq = 0;
    for (const [ref, v] of lines)
        if (v)
            insertLine(f.id, ++seq, ref, null, v, headId);
    ok(res, { id: f.id, billNo: f.billNo, billType, status: 1, planEffectiveDate: plan });
}));
/* ============ 生效引擎 ============ */
function effectByType(bill) {
    const billId = String(bill.id), billType = String(bill.bill_type), plan = String(bill.plan_effective_date);
    const headId = bill.employee_head_id ? String(bill.employee_head_id) : '';
    const lines = db.prepare(`SELECT * FROM bill_line WHERE bill_id = ? ORDER BY seq`).all(billId);
    const lineOf = (ref, eh) => (lines.find(l => l.field_ref === ref && (eh ? l.employee_head_id === eh : !l.employee_head_id)) ?? lines.find(l => l.field_ref === ref))?.after_text ?? null;
    switch (billType) {
        case 'Fluctuation': {
            const entryHeads = [...new Set(lines.filter(l => l.employee_head_id).map(l => l.employee_head_id))];
            const toPos = String(bill.to_position_head_id);
            for (const eh of (entryHeads.length ? entryHeads : [headId]))
                memberMoveCore(billId, eh, toPos, plan);
            insertLce(headId || entryHeads[0], billType, plan, billId);
            break;
        }
        case 'Resign':
        case 'Retire': {
            const target = lineOf('TargetRelation') || (billType === 'Retire' ? '退休' : '辞职');
            const targetCode = target === '退休' ? '008' : '009';
            const segId = { v: '' };
            segSwap(headId, billId, plan, { relation_code: targetCode, left_on: plan, service_state: 2, lifecycle_status: 3 }, segId);
            memberTerminalCore(billId, headId, plan);
            insertLce(headId, billType, plan, billId);
            if (billType === 'Resign' && lineOf('Blacklist')) { /* 个人版:黑名单可选行 */ }
            break;
        }
        case 'Regular': {
            segSwap(headId, billId, plan, { relation_code: '002', actual_regular_date: lineOf('ActualRegular') || plan });
            const cur = coveringMember(headId, plan);
            if (cur) {
                journal('position_member', 'id', String(cur.id), billId);
                db.prepare(`UPDATE position_member SET end_date = ? WHERE id = ?`).run(shiftDate(plan, -1), String(cur.id));
                db.prepare(`INSERT INTO position_member (id, position_head_id, employee_head_id, org_unit_head_id, is_primary, assignment_type, start_date, end_date, source_bill_id, created_at)
                    VALUES (?,?,?,?,1,1,?,?,?,?)`)
                    .run(uuid(), String(cur.position_head_id), headId, cur.org_unit_head_id, plan, OPEN_END, billId, new Date().toISOString());
            }
            insertLce(headId, billType, plan, billId);
            break;
        }
        case 'Reinvite': {
            const toPos = String(bill.to_position_head_id);
            segSwap(headId, billId, plan, { relation_code: '004', rehire_date: plan, service_state: 1, lifecycle_status: 1, left_on: null });
            const cur = coveringMember(headId, plan);
            if (cur) {
                journal('position_member', 'id', String(cur.id), billId);
                db.prepare(`UPDATE position_member SET end_date = ? WHERE id = ?`).run(shiftDate(plan, -1), String(cur.id));
            }
            const pos = db.prepare(`SELECT id, org_unit_head_id FROM position_head WHERE id = ? AND is_deleted = 0`).get(toPos);
            db.prepare(`INSERT INTO position_member (id, position_head_id, employee_head_id, org_unit_head_id, is_primary, assignment_type, start_date, end_date, source_bill_id, created_at)
                  VALUES (?,?,?,?,1,1,?,?,?,?)`)
                .run(uuid(), pos.id, headId, pos.org_unit_head_id, plan, OPEN_END, billId, new Date().toISOString());
            /* 落职级职等:分录首段编码解析(编码+名称),COALESCE 更新目标职位当前版本 */
            const gText = lineOf('ReinviteGrade');
            const lText = lineOf('ReinviteLevel');
            const gid = gText ? db.prepare(`SELECT id FROM job_grade WHERE code = ? OR name = ?`).get(gText.trim().split(' ')[0], gText.trim())?.id : null;
            const lid = lText ? db.prepare(`SELECT id FROM job_level WHERE code = ? OR name = ?`).get(lText.trim().split(' ')[0], lText.trim())?.id : null;
            if (gid || lid) {
                const pv = db.prepare(`SELECT id, grade_id, level_id FROM position WHERE head_id = ? AND effective_to = ?`).get(toPos, OPEN_END);
                db.prepare(`UPDATE position SET grade_id = ?, level_id = ? WHERE id = ?`).run(gid ?? pv.grade_id, lid ?? pv.level_id, pv.id);
            }
            /* 备注盖章 */
            db.prepare(`UPDATE position_member SET remark = (SELECT remark FROM bill WHERE id = ?) WHERE source_bill_id = ?`).run(billId, billId);
            insertLce(headId, billType, plan, billId);
            break;
        }
        case 'ReinviteFire': {
            const target = lineOf('TargetRelation') || '辞职';
            const targetCode = target === '退休' ? '008' : '009';
            /* 任职行:边界(终止日-1==行起始)存终止日;真零期删除;正常截断至终止日-1 */
            const boundary = db.prepare(`SELECT * FROM position_member WHERE employee_head_id = ? AND is_primary = 1 AND end_date = ? AND start_date = ?`).all(headId, OPEN_END, shiftDate(plan, -1));
            for (const m of boundary) {
                journal('position_member', 'id', String(m.id), billId);
                db.prepare(`UPDATE position_member SET end_date = ? WHERE id = ?`).run(plan, String(m.id));
            }
            const zero = db.prepare(`SELECT * FROM position_member WHERE employee_head_id = ? AND is_primary = 1 AND end_date = ? AND start_date >= ?`).all(headId, OPEN_END, plan);
            for (const m of zero)
                db.prepare(`DELETE FROM position_member WHERE id = ?`).run(String(m.id));
            const open = db.prepare(`SELECT * FROM position_member WHERE employee_head_id = ? AND is_primary = 1 AND end_date = ?`).all(headId, OPEN_END);
            for (const m of open) {
                journal('position_member', 'id', String(m.id), billId);
                db.prepare(`UPDATE position_member SET end_date = ? WHERE id = ?`).run(shiftDate(plan, -1), String(m.id));
            }
            /* 履行中合同结束日期前移至终止日(P243) */
            const contracts = db.prepare(`SELECT id, end_date FROM contract WHERE employee_head_id = ? AND status = 1 AND (end_date IS NULL OR end_date > ?)`).all(headId, plan);
            for (const c of contracts) {
                journal('contract', 'id', c.id, billId);
                db.prepare(`UPDATE contract SET end_date = ?, updated_at = ? WHERE id = ?`).run(plan, new Date().toISOString(), c.id);
            }
            /* 段:边界删除或换段 */
            const cur = openSeg(headId);
            if (cur && shiftDate(plan, -1) <= String(cur.effective_from)) {
                /* 边界(单日返聘被终止吸收):004 段删除,新终态段接到前驱(前驱保持关闭) */
                journal('employee', 'id', String(cur.id), billId);
                db.prepare(`DELETE FROM employee WHERE id = ?`).run(String(cur.id));
                const prev = db.prepare(`SELECT * FROM employee WHERE head_id = ? AND id <> ? AND seq_no < ? ORDER BY seq_no DESC LIMIT 1`)
                    .get(headId, String(cur.id), Number(cur.seq_no));
                const base = prev ?? cur;
                const cols = Object.keys(base).filter(k => !['id', 'effective_to', 'seq_no', 'prev_version_id'].includes(k));
                const newId = uuid();
                const nextSeq = db.prepare(`SELECT MAX(seq_no) AS m FROM employee WHERE head_id = ?`).get(headId).m ?? 0;
                const vals = cols.map(k => (k === 'relation_code' ? targetCode : k === 'service_state' ? 2 : k === 'lifecycle_status' ? 3 : k === 'left_on' ? plan : base[k]));
                db.prepare(`INSERT INTO employee (id, head_id, seq_no, prev_version_id, effective_from, effective_to, ${cols.join(', ')})
                    VALUES (?, ?, ?, ?, ?, ?, ${cols.map(() => '?').join(', ')})`)
                    .run(newId, headId, nextSeq + 1, String(base.id), plan, OPEN_END, ...vals);
                db.prepare(`UPDATE employee_head SET current_version_id = ? WHERE id = ?`).run(newId, headId);
            }
            else {
                segSwap(headId, billId, plan, { relation_code: targetCode, service_state: 2, lifecycle_status: 3, left_on: plan });
            }
            insertLce(headId, billType, plan, billId);
            break;
        }
        case 'GradeAdjust': {
            for (const eh of new Set(lines.filter(l => l.employee_head_id).map(l => l.employee_head_id))) {
                const gid = lineOf('GradeId', eh);
                const lid = lineOf('LevelId', eh);
                const mem = coveringMember(eh, plan) ?? db.prepare(`SELECT * FROM position_member WHERE employee_head_id = ? AND is_primary = 1 AND end_date = ? ORDER BY start_date DESC LIMIT 1`).get(eh, OPEN_END);
                if (!mem)
                    continue;
                const pv = db.prepare(`SELECT id, grade_id, level_id FROM position WHERE head_id = ? AND effective_to = ?`).get(String(mem.position_head_id), OPEN_END);
                journal('position', 'id', pv.id, billId);
                db.prepare(`UPDATE position SET grade_id = ?, level_id = ? WHERE id = ?`)
                    .run(gid ?? pv.grade_id, lid ?? pv.level_id, pv.id);
            }
            insertLce(headId, billType, plan, billId);
            break;
        }
        case 'PluralityAdd':
        case 'LoanOut': {
            const at = billType === 'LoanOut' ? 3 : 2;
            const pos = db.prepare(`SELECT id, org_unit_head_id FROM position_head WHERE id = ? AND is_deleted = 0`).get(String(bill.to_position_head_id));
            db.prepare(`INSERT INTO position_member (id, position_head_id, employee_head_id, org_unit_head_id, is_primary, assignment_type, start_date, end_date, source_bill_id, created_at)
                  VALUES (?,?,?,?,0,?,?,'2199-12-31',?,?)`)
                .run(uuid(), pos.id, headId, pos.org_unit_head_id, at, plan, billId, new Date().toISOString());
            insertLce(headId, billType, plan, billId);
            break;
        }
        case 'PluralityDel':
        case 'LoanBack': {
            const at = billType === 'LoanBack' ? 3 : 2;
            const rows = db.prepare(`SELECT * FROM position_member WHERE employee_head_id = ? AND assignment_type = ? AND end_date = ?`).all(headId, at, OPEN_END);
            for (const m of rows) {
                journal('position_member', 'id', String(m.id), billId);
                db.prepare(`UPDATE position_member SET end_date = ? WHERE id = ?`).run(plan, String(m.id));
            }
            insertLce(headId, billType, plan, billId);
            break;
        }
        case 'ContractSign':
        case 'ContractRenew':
        case 'OtherContractSign': {
            const contractNo = lineOf('ContractNo') || `${bill.bill_no}`;
            const cat = lineOf('Category');
            const periodKind = lineOf('PeriodKind');
            db.prepare(`INSERT INTO contract (id, employee_head_id, contract_no, category, period_kind, start_date, sign_date, end_date, party_a, party_rep, party_addr, addr_b, remark, status, source_bill_id, scope, created_at)
                  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)`)
                .run(uuid(), headId, contractNo, cat, periodKind, lineOf('StartDate') || plan, lineOf('SignDate') || today(), lineOf('EndDate') || null, lineOf('PartyA'), lineOf('PartyRep'), lineOf('PartyAddr'), lineOf('AddrB'), lineOf('Remark'), billId, billType === 'OtherContractSign' ? 'other' : 'labor', new Date().toISOString());
            break;
        }
        case 'ContractRenew2': break;
        case 'ContractChange': {
            const sc = bill.source_contract_id ? String(bill.source_contract_id) : null;
            const scResolved = sc ?? (lineOf('ContractNo') ? db.prepare(`SELECT id FROM contract WHERE contract_no = ?`).get(lineOf('ContractNo'))?.id ?? null : null);
            if (scResolved) {
                journal('contract', 'id', scResolved ?? '', billId);
                const sets = [];
                const vals = [];
                const map = [['Category', 'category'], ['PeriodKind', 'period_kind'], ['StartDate', 'start_date'], ['EndDate', 'end_date'], ['PartyA', 'party_a'], ['PartyRep', 'party_rep'], ['PartyAddr', 'party_addr'], ['AddrB', 'addr_b'], ['Remark', 'remark']];
                for (const [ref, col] of map) {
                    const v = lineOf(ref);
                    if (v !== null) {
                        sets.push(`${col} = ?`);
                        vals.push(v);
                    }
                }
                if (sets.length) {
                    db.prepare(`UPDATE contract SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).run(...vals, new Date().toISOString(), scResolved);
                }
            }
            break;
        }
        case 'ContractEnd': {
            const sc = bill.source_contract_id ? String(bill.source_contract_id) : null;
            const scEnd = sc ?? (lineOf('ContractNo') ? db.prepare(`SELECT id FROM contract WHERE contract_no = ?`).get(lineOf('ContractNo'))?.id ?? null : null);
            if (scEnd) {
                journal('contract', 'id', scEnd, billId);
                db.prepare(`UPDATE contract SET terminate_date = ?, status = 3, updated_at = ? WHERE id = ?`).run(plan, new Date().toISOString(), scEnd);
            }
            break;
        }
        case 'ContractFree': {
            const sc = bill.source_contract_id ? String(bill.source_contract_id) : null;
            const scFree = sc ?? (lineOf('ContractNo') ? db.prepare(`SELECT id FROM contract WHERE contract_no = ?`).get(lineOf('ContractNo'))?.id ?? null : null);
            if (scFree) {
                journal('contract', 'id', scFree, billId);
                db.prepare(`UPDATE contract SET free_date = ?, status = 2, updated_at = ? WHERE id = ?`).run(plan, new Date().toISOString(), scFree);
            }
            break;
        }
        default: throw new BizError('CONFLICT', `单据类型 ${billType} 的生效逻辑未实现`);
    }
}
/* ============ 反审批(4→1 按类型回滚) ============ */
function unapplyByType(bill) {
    const billId = String(bill.id), billType = String(bill.bill_type), plan = String(bill.plan_effective_date);
    const headId = bill.employee_head_id ? String(bill.employee_head_id) : '';
    /* 通用:删本单产生的任职行 */
    db.prepare(`DELETE FROM position_member WHERE source_bill_id = ?`).run(billId);
    switch (billType) {
        case 'Fluctuation': {
            /* 恢复被截的主任职行(EndDate=plan-1 且 SourceBillId<>本单) */
            db.prepare(`UPDATE position_member SET end_date = ? WHERE employee_head_id = ? AND is_primary = 1 AND end_date = ? AND (source_bill_id IS NULL OR source_bill_id <> ?)`)
                .run(OPEN_END, headId, shiftDate(plan, -1), billId);
            break;
        }
        case 'Resign':
        case 'Retire': {
            db.prepare(`UPDATE position_member SET end_date = ? WHERE employee_head_id = ? AND is_primary = 1 AND end_date = ?`).run(OPEN_END, headId, plan);
            segRollback(headId, billId);
            break;
        }
        case 'Regular': {
            db.prepare(`UPDATE position_member SET end_date = ? WHERE employee_head_id = ? AND is_primary = 1 AND end_date = ? AND start_date < ?`)
                .run(OPEN_END, headId, shiftDate(plan, -1), shiftDate(plan, -1));
            segRollback(headId, billId);
            break;
        }
        case 'Reinvite': {
            db.prepare(`UPDATE position_member SET end_date = ? WHERE employee_head_id = ? AND is_primary = 1 AND end_date = ? AND (source_bill_id IS NULL OR source_bill_id <> ?)`)
                .run(OPEN_END, headId, shiftDate(plan, -1), billId);
            segRollback(headId, billId);
            break;
        }
        case 'ReinviteFire': {
            db.prepare(`UPDATE position_member SET end_date = ? WHERE employee_head_id = ? AND is_primary = 1 AND end_date = ?`).run(OPEN_END, headId, plan);
            db.prepare(`UPDATE contract SET end_date = (SELECT before_json IS NOT NULL AND 1), updated_at = ? WHERE id IN (SELECT key_value FROM write_journal WHERE bill_fid = ? AND table_name = 'contract')`)
                .run(new Date().toISOString(), billId);
            segRollback(headId, billId);
            break;
        }
        case 'GradeAdjust': {
            /* 按日志还原职位职级 */
            const js = db.prepare(`SELECT key_value, before_json FROM write_journal WHERE bill_fid = ? AND table_name = 'position'`).all(billId);
            for (const j of js) {
                if (!j.before_json)
                    continue;
                const before = JSON.parse(j.before_json);
                db.prepare(`UPDATE position SET grade_id = ?, level_id = ? WHERE id = ?`).run(before.grade_id, before.level_id, j.key_value);
            }
            break;
        }
        case 'PluralityAdd':
        case 'LoanOut': break; /* 已按 source_bill_id 删除 */
        case 'PluralityDel':
        case 'LoanBack': {
            db.prepare(`UPDATE position_member SET end_date = ? WHERE employee_head_id = ? AND assignment_type IN (2,3) AND end_date = ?`).run(OPEN_END, headId, plan);
            break;
        }
        case 'ContractSign':
        case 'OtherContractSign':
        case 'ContractRenew': {
            db.prepare(`DELETE FROM contract WHERE source_bill_id = ?`).run(billId);
            break;
        }
        case 'ContractChange': {
            const scCh = db.prepare(`SELECT key_value FROM write_journal WHERE bill_fid = ? AND table_name = 'contract' ORDER BY created_at DESC LIMIT 1`).get(billId)?.key_value ?? null;
            if (scCh) {
                const j = db.prepare(`SELECT before_json FROM write_journal WHERE bill_fid = ? AND table_name = 'contract' ORDER BY created_at DESC LIMIT 1`).get(billId);
                if (j?.before_json) {
                    const before = JSON.parse(j.before_json);
                    db.prepare(`UPDATE contract SET category = ?, period_kind = ?, start_date = ?, end_date = ?, party_a = ?, party_rep = ?, party_addr = ?, addr_b = ?, remark = ?, updated_at = ? WHERE id = ?`)
                        .run(before.category, before.period_kind, before.start_date, before.end_date, before.party_a, before.party_rep, before.party_addr, before.addr_b, before.remark, new Date().toISOString(), scCh);
                }
            }
            break;
        }
        case 'ContractEnd':
        case 'ContractFree': {
            const sc = bill.source_contract_id ? String(bill.source_contract_id) : null;
            const scU = db.prepare(`SELECT key_value FROM write_journal WHERE bill_fid = ? AND table_name = 'contract' ORDER BY created_at DESC LIMIT 1`).get(billId)?.key_value ?? null;
            if (scU) {
                const j = db.prepare(`SELECT before_json FROM write_journal WHERE bill_fid = ? AND table_name = 'contract' ORDER BY created_at DESC LIMIT 1`).get(billId);
                if (j?.before_json) {
                    const before = JSON.parse(j.before_json);
                    db.prepare(`UPDATE contract SET terminate_date = ?, free_date = ?, status = ?, updated_at = ? WHERE id = ?`)
                        .run(before.terminate_date, before.free_date, before.status, new Date().toISOString(), scU);
                }
            }
            break;
        }
    }
    db.prepare(`DELETE FROM lifecycle_event WHERE bill_id = ?`).run(billId);
}
/* ============ 流转端点 ============ */
function getBill(id) {
    const b = db.prepare(`SELECT * FROM bill WHERE id = ?`).get(id);
    if (!b)
        throw new BizError('CONFLICT', '单据不存在');
    return b;
}
export function setStatus(id, status) {
    db.prepare(`UPDATE bill SET status = ?, updated_at = ? WHERE id = ?`).run(status, new Date().toISOString(), id);
}
const transit = (from, to) => wrap((req, res) => {
    const b = getBill(String(req.params.id));
    if (!from.includes(Number(b.status)))
        throw new BizError('CONFLICT', `单据状态不允许该操作（当前 ${b.status}）`);
    setStatus(String(b.id), to);
    ok(res, { id: b.id, billNo: b.bill_no, billType: b.bill_type, status: to, planEffectiveDate: b.plan_effective_date });
});
billsRouter.post('/:id/submit', transit([1], 2));
billsRouter.post('/:id/approve', transit([2], 3));
billsRouter.post('/:id/withdraw', transit([2], 1));
billsRouter.post('/:id/reject', transit([2], 5));
billsRouter.post('/:id/void', transit([1], 6));
billsRouter.post('/:id/effect', wrap((req, res) => {
    const b = getBill(String(req.params.id));
    if (![2, 3].includes(Number(b.status)))
        throw new BizError('CONFLICT', `单据状态不允许生效（当前 ${b.status},个人版流程:草稿→提交→生效）`);
    db.exec('BEGIN');
    try {
        effectByType(b);
        db.prepare(`UPDATE bill SET status = 4, effected_at = ?, updated_at = ? WHERE id = ?`).run(new Date().toISOString(), new Date().toISOString(), String(b.id));
        db.exec('COMMIT');
    }
    catch (e) {
        db.exec('ROLLBACK');
        throw e;
    }
    ok(res, { id: b.id, billNo: b.bill_no, billType: b.bill_type, status: 4, planEffectiveDate: b.plan_effective_date });
}));
billsRouter.post('/:id/unapprove', wrap((req, res) => {
    const b = getBill(String(req.params.id));
    if (Number(b.status) !== 4)
        throw new BizError('CONFLICT', '只有已生效的单据可反审批');
    db.exec('BEGIN');
    try {
        unapplyByType(b);
        db.prepare(`UPDATE bill SET status = 1, approver_name = NULL, effected_at = NULL, updated_at = ? WHERE id = ?`).run(new Date().toISOString(), String(b.id));
        db.exec('COMMIT');
    }
    catch (e) {
        db.exec('ROLLBACK');
        throw e;
    }
    ok(res, { id: b.id, billNo: b.bill_no, billType: b.bill_type, status: 1, planEffectiveDate: b.plan_effective_date });
}));
billsRouter.delete('/:id/draft', wrap((req, res) => {
    const b = getBill(String(req.params.id));
    if (Number(b.status) !== 1)
        throw new BizError('CONFLICT', '仅草稿可删除');
    db.prepare(`DELETE FROM bill_line WHERE bill_id = ?`).run(String(b.id));
    db.prepare(`DELETE FROM bill WHERE id = ?`).run(String(b.id));
    ok(res, { id: String(b.id), deleted: true });
}));
/* ============ 入职端点(手动建档,预入职池 M4 接入) ============ */
billsRouter.get('/hire-next-code', wrap((req, res) => {
    const count = Math.max(1, Math.min(50, parseInt(req.query.count || '1', 10) || 1));
    const rows = db.prepare(`SELECT code FROM employee_head WHERE code GLOB '[0-9][0-9]*'`).all();
    let max = 0;
    for (const { code } of rows) {
        const n = parseInt(code, 10);
        if (!Number.isNaN(n) && n > max)
            max = n;
    }
    const codes = [];
    for (let i = 1; i <= count; i++)
        codes.push(String(max + i).padStart(8, '0'));
    ok(res, { codes });
}));
billsRouter.post('/hire-manual', wrap((req, res) => {
    const b = req.body;
    const name = String(b.name || '').trim();
    if (!name)
        throw new BizError('VALIDATION_FAILED', '姓名必填');
    const plan = String(b.planEffectiveDate || b.hiredOn || today());
    const str = (k) => { const v = b[k]; return typeof v === 'string' && v.trim() ? v.trim() : null; };
    const headId = uuid();
    const segId = uuid();
    const now = new Date().toISOString();
    db.exec('BEGIN');
    try {
        let code = str('employeeCode') || str('code');
        if (!code) {
            const rows = db.prepare(`SELECT code FROM employee_head WHERE code GLOB '[0-9][0-9]*'`).all();
            let max = 0;
            for (const { code: c } of rows) {
                const n = parseInt(c, 10);
                if (!Number.isNaN(n) && n > max)
                    max = n;
            }
            code = String(max + 1).padStart(8, '0');
        }
        if (db.prepare(`SELECT 1 FROM employee_head WHERE code = ?`).get(code))
            throw new BizError('CONFLICT', `员工编码 ${code} 已存在`);
        const idCard = str('idCardNo');
        if (idCard && db.prepare(`SELECT 1 FROM employee e JOIN employee_head h ON h.id = e.head_id WHERE e.id_card_no = ? AND e.effective_to = ?`).get(idCard, OPEN_END))
            throw new BizError('CONFLICT', '证件号已存在');
        db.prepare(`INSERT INTO employee_head (id, code, is_deleted, current_version_id, created_at) VALUES (?,?,'0',?,?)`).run(headId, code, segId, now);
        db.prepare(`INSERT INTO employee (id, head_id, seq_no, name, en_name, gender, birth_date, id_card_no, id_card_address,
        id_card_valid_from, id_card_valid_to, id_card_long_term, id_card_issuer, passport_no, mobile, email,
        native_place, residence_place, address, household_type_id, ethnicity_id, political_status_id, marital_status_id,
        nationality_id, highest_education_id, highest_degree_id, health_id, foreign_lang, blood_type, height,
        service_state, lifecycle_status, relation_code, hired_on, work_start_date, probation_months,
        formal_title, work_kind_type, work_kind_category, hire_source_id, work_place, computer_skill, recruiter,
        remark, emergency_contact, emergency_contact_phone, employee_type, effective_from, effective_to, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
            .run(segId, headId, 1, name, str('enName'), b.gender === '男' ? 1 : b.gender === '女' ? 2 : null, str('birthDate'), idCard, str('idCardAddress'), str('idCardValidFrom'), str('idCardValidTo'), b.idCardLongTerm ? 1 : 0, str('idCardIssuer'), str('passportNo'), str('mobile'), str('email'), str('nativePlace'), str('residencePlace'), str('address'), str('householdTypeId'), str('ethnicityId'), str('politicalStatusId'), str('maritalStatusId'), str('nationalityId'), str('highestEducationId'), str('highestDegreeId'), str('healthId'), str('foreignLang'), str('bloodType'), b.height ? Number(b.height) : null, 1, 1, str('relationCode') || '001', plan, str('workStartDate') || plan, b.probationMonths ? Number(b.probationMonths) : null, str('formalTitle'), str('workKindType'), str('workKindCategory'), str('hireSourceId'), str('workPlace'), str('computerSkill'), str('recruiter'), str('remark'), str('emergencyContact'), str('emergencyContactPhone'), str('employeeType'), plan, OPEN_END, now);
        db.prepare(`UPDATE employee_head SET current_version_id = ? WHERE id = ?`).run(segId, headId);
        const positionId = str('positionId');
        if (positionId) {
            const pos = db.prepare(`SELECT id, org_unit_head_id FROM position_head WHERE id = ? AND is_deleted = 0`).get(positionId);
            if (!pos)
                throw new BizError('CONFLICT', '入职职位不存在');
            db.prepare(`INSERT INTO position_member (id, position_head_id, employee_head_id, org_unit_head_id, is_primary, assignment_type, start_date, end_date, source_bill_id, created_at)
                  VALUES (?,?,?,?,1,1,?,?,?,?)`)
                .run(uuid(), pos.id, headId, pos.org_unit_head_id, plan, OPEN_END, null, now);
        }
        const billId = uuid();
        const billNo = nextBillNo('Hire');
        db.prepare(`INSERT INTO bill (id, bill_no, bill_type, title, status, employee_head_id, plan_effective_date, reason, created_by, created_at, to_position_head_id, effected_at)
                VALUES (?,?,?,?,4,?,?,?,?,?,?,?)`)
            .run(billId, billNo, 'Hire', '入职', headId, plan, str('reason') ?? null, '管理员', now, positionId ?? null, now);
        if (positionId)
            db.prepare(`UPDATE position_member SET source_bill_id = ? WHERE employee_head_id = ? AND is_primary = 1 AND end_date = ?`).run(billId, headId, OPEN_END);
        db.exec('COMMIT');
        ok(res, { id: billId, billNo, billType: 'Hire', status: 4, planEffectiveDate: plan, employeeHeadId: headId });
    }
    catch (e) {
        db.exec('ROLLBACK');
        throw e;
    }
}));
/* POST /hire — 池人员入职建单并生效(数据源=pre_entry_person 列+extra_json;镜像 hire-manual 建档结构) */
billsRouter.post('/hire', wrap((req, res) => {
    const b = req.body;
    const poolFid = String(b.poolFid || '');
    const pool = db.prepare(`SELECT * FROM pre_entry_person WHERE fid = ?`).get(poolFid);
    if (!pool)
        throw new BizError('CONFLICT', '预入职池人员不存在');
    if (pool.entered)
        throw new BizError('CONFLICT', '该池人员已完成入职');
    if (b.rehireHeadId)
        throw new BizError('VALIDATION_FAILED', '再入职请先在池人员上完成延用编码选择(该流程暂未开放服务端)');
    const positionId = String(b.toPositionHeadId || '');
    const pos = db.prepare(`SELECT id, org_unit_head_id FROM position_head WHERE id = ? AND is_deleted = 0`).get(positionId);
    if (!pos)
        throw new BizError('VALIDATION_FAILED', '入职职位不存在');
    const plan = String(b.planEffectiveDate || today());
    const stateCode = String(b.relationStateCode || '001');
    const str = (k) => { const v = b[k]; return typeof v === 'string' && v.trim() ? v.trim() : null; };
    let extra = {};
    try {
        extra = pool.extra_json ? JSON.parse(pool.extra_json) : {};
    }
    catch {
        extra = {};
    }
    db.exec('BEGIN');
    try {
        let empCode = (typeof b.employeeCode === 'string' && b.employeeCode.trim()) ? b.employeeCode.trim() : null;
        if (!empCode) {
            const rows = db.prepare(`SELECT code FROM employee_head WHERE code GLOB '[0-9][0-9]*'`).all();
            let max = 0;
            for (const { code: c } of rows) {
                const n = parseInt(c, 10);
                if (!Number.isNaN(n) && n > max)
                    max = n;
            }
            empCode = String(max + 1).padStart(8, '0');
        }
        if (db.prepare(`SELECT 1 FROM employee_head WHERE code = ?`).get(empCode))
            throw new BizError('CONFLICT', `员工编码 ${empCode} 已存在`);
        if (pool.id_card_no && db.prepare(`SELECT 1 FROM employee e JOIN employee_head h ON h.id = e.head_id WHERE e.id_card_no = ? AND e.effective_to = ?`).get(pool.id_card_no, OPEN_END))
            throw new BizError('CONFLICT', '证件号已存在在职员工');
        const g = (k) => (extra[k] == null || extra[k] === '') ? null : String(extra[k]);
        const longTerm = (pool.id_card_long_term ?? g('idCardLongTerm')) === '是' ? 1 : 0;
        const headId = uuid();
        const segId = uuid();
        const now = new Date().toISOString();
        db.prepare(`INSERT INTO employee_head (id, code, is_deleted, current_version_id, created_at) VALUES (?,?,'0',?,?)`).run(headId, empCode, segId, now);
        db.prepare(`INSERT INTO employee (id, head_id, seq_no, name, en_name, gender, birth_date, id_card_no, id_card_address,
        id_card_valid_from, id_card_valid_to, id_card_long_term, id_card_issuer, passport_no, mobile, email,
        native_place, residence_place, address, household_type_id, ethnicity_id, political_status_id, marital_status_id,
        nationality_id, highest_education_id, highest_degree_id, health_id, foreign_lang, blood_type, height,
        service_state, lifecycle_status, relation_code, hired_on, work_start_date, probation_months,
        formal_title, work_kind_type, work_kind_category, hire_source_id, work_place, computer_skill, recruiter,
        remark, emergency_contact, emergency_contact_phone, employee_type, effective_from, effective_to, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
            .run(segId, headId, 1, pool.name ?? null, pool.en_name ?? null, pool.gender != null ? Number(pool.gender) : null, pool.birth_date ?? null, pool.id_card_no ?? null, pool.id_card_address ?? null, pool.id_card_begin ?? null, pool.id_card_end ?? null, longTerm, pool.id_card_org ?? null, pool.passport_no ?? null, pool.mobile ?? null, pool.email ?? null, pool.native_place ?? null, pool.homeplace ?? null, g('livingAddress'), pool.household_type ?? null, pool.folk_eas_id ?? null, pool.political_eas_id ?? null, pool.wed_eas_id ?? null, pool.nationality_eas_id ?? null, null, pool.degree_eas_id ?? null, pool.health_eas_id ?? null, g('foreignLang'), pool.blood_type != null ? Number(pool.blood_type) : null, pool.height != null ? Number(pool.height) : null, 1, 1, stateCode, plan, pool.work_start_date ?? plan, pool.probation_months != null ? Number(pool.probation_months) : null, g('title'), g('workType'), g('workCategory'), null, pool.work_place ?? null, g('computerLevel'), pool.recruiter ?? null, g('remark'), pool.emergency_contact ?? null, pool.emergency_phone ?? null, null, plan, OPEN_END, now);
        db.prepare(`UPDATE employee_head SET current_version_id = ? WHERE id = ?`).run(segId, headId);
        db.prepare(`INSERT INTO position_member (id, position_head_id, employee_head_id, org_unit_head_id, is_primary, assignment_type, start_date, end_date, source_bill_id, created_at)
                VALUES (?,?,?,?,1,1,?,?,?,?)`)
            .run(uuid(), pos.id, headId, pos.org_unit_head_id, plan, OPEN_END, null, now);
        const billId = uuid();
        const billNo = nextBillNo('Hire');
        db.prepare(`INSERT INTO bill (id, bill_no, bill_type, title, status, employee_head_id, plan_effective_date, reason, created_by, created_at, to_position_head_id, effected_at)
                VALUES (?,?,?,?,4,?,?,?,?,?,?,?)`)
            .run(billId, billNo, 'Hire', '入职', headId, plan, str('reason') ?? null, now, pos.id, now);
        db.prepare(`UPDATE position_member SET source_bill_id = ? WHERE employee_head_id = ? AND is_primary = 1 AND end_date = ?`).run(billId, headId, OPEN_END);
        db.prepare(`UPDATE pre_entry_person SET entered = 1, updated_at = ? WHERE fid = ?`).run(now, poolFid);
        db.exec('COMMIT');
        ok(res, { id: billId, billNo, billType: 'Hire', status: 4, planEffectiveDate: plan, employeeHeadId: headId });
    }
    catch (e) {
        db.exec('ROLLBACK');
        throw e;
    }
}));
/* ============ 台账列表 ============ */
billsRouter.get('/', wrap((req, res) => {
    const q = req.query;
    const page = Math.max(1, parseInt(q.page || '1', 10) || 1);
    const size = Math.min(200, Math.max(1, parseInt(q.size || '20', 10) || 20));
    const conds = ['1=1'];
    const args = [];
    if (q.status) {
        conds.push('status = ?');
        args.push(parseInt(q.status, 10));
    }
    if (q.billType) {
        conds.push('bill_type = ?');
        args.push(q.billType);
    }
    if (q.group) {
        const groups = {
            contract: ['ContractSign', 'ContractRenew', 'ContractChange', 'ContractEnd', 'ContractFree', 'OtherContractSign'],
            fluctuation: ['Fluctuation'],
        };
        const list = groups[q.group];
        if (list) {
            conds.push(`bill_type IN (${list.map(() => '?').join(',')})`);
            args.push(...list);
        }
    }
    if (q.employeeHeadId) {
        conds.push('(employee_head_id = ? OR id IN (SELECT bill_id FROM bill_line WHERE employee_head_id = ?))');
        args.push(q.employeeHeadId, q.employeeHeadId);
    }
    if (q.submittedOnly === 'true')
        conds.push('status IN (2,3,4,5)');
    const where = conds.join(' AND ');
    const total = db.prepare(`SELECT COUNT(*) AS n FROM bill WHERE ${where}`).get(...args).n;
    const rows = db.prepare(`SELECT * FROM bill WHERE ${where} ORDER BY created_at DESC, bill_no DESC LIMIT ? OFFSET ?`).all(...args, size, (page - 1) * size);
    const data = rows.map(r => {
        const emp = r.employee_head_id ? db.prepare(`SELECT h.code, e.name FROM employee_head h LEFT JOIN employee e ON e.head_id = h.id AND e.effective_to = ? WHERE h.id = ?`).get(OPEN_END, String(r.employee_head_id)) : undefined;
        const fromPos = r.from_position_head_id ? posShape(String(r.from_position_head_id)) : null;
        const toPos = r.to_position_head_id ? posShape(String(r.to_position_head_id)) : null;
        const deptOrg = (toPos?.headId ?? fromPos?.headId) ? db.prepare(`SELECT org_unit_head_id FROM position_head WHERE id = ?`).get((toPos?.headId ?? fromPos?.headId) ?? '') : undefined;
        const org = deptOrg?.org_unit_head_id ? db.prepare(`SELECT name FROM org_unit WHERE head_id = ? AND effective_to = ?`).get(deptOrg.org_unit_head_id ?? '', OPEN_END) : undefined;
        return {
            id: r.id, billNo: r.bill_no, billType: r.bill_type, title: r.title, status: r.status,
            reason: r.reason, remark: r.remark,
            employee: { headId: r.employee_head_id, code: emp?.code ?? null, name: emp?.name ?? null },
            fromPosition: fromPos, toPosition: toPos,
            planEffectiveDate: r.plan_effective_date,
            approvedAt: null, effectedAt: r.effected_at, createdAt: r.created_at,
            approverName: r.approver_name, deptName: org?.name ?? null, companyName: null,
        };
    });
    ok(res, data, { total, page, size });
}));
function posShape(headId) {
    const r = db.prepare(`SELECT h.id, h.code, p.name FROM position_head h JOIN position p ON p.head_id = h.id AND p.effective_to = ? WHERE h.id = ?`).get(OPEN_END, headId);
    if (!r)
        return null;
    const head = db.prepare(`SELECT org_unit_head_id FROM position_head WHERE id = ?`).get(headId);
    const org = head?.org_unit_head_id ? db.prepare(`SELECT name FROM org_unit WHERE head_id = ? AND effective_to = ?`).get(head.org_unit_head_id, OPEN_END) : undefined;
    return { headId: r.id, code: r.code, name: r.name, orgName: org?.name ?? null };
}
/* ============ 详情 ============ */
billsRouter.get('/history', billsHistoryHandler);
/* ============ 流转端点 ============ */
billsRouter.post('/:id/submit', transit([1], 2));
billsRouter.post('/:id/approve', transit([2], 3));
billsRouter.post('/:id/withdraw', transit([2], 1));
billsRouter.post('/:id/reject', transit([2], 5));
billsRouter.post('/:id/void', transit([1], 6));
billsRouter.post('/:id/effect', wrap((req, res) => {
    const b = getBill(String(req.params.id));
    if (![2, 3].includes(Number(b.status)))
        throw new BizError('CONFLICT', `单据状态不允许生效（当前 ${b.status},个人版流程:草稿→提交→生效）`);
    db.exec('BEGIN');
    try {
        effectByType(b);
        db.prepare(`UPDATE bill SET status = 4, effected_at = ?, updated_at = ? WHERE id = ?`).run(new Date().toISOString(), new Date().toISOString(), String(b.id));
        db.exec('COMMIT');
    }
    catch (e) {
        db.exec('ROLLBACK');
        throw e;
    }
    ok(res, { id: b.id, billNo: b.bill_no, billType: b.bill_type, status: 4, planEffectiveDate: b.plan_effective_date });
}));
billsRouter.post('/:id/unapprove', wrap((req, res) => {
    const b = getBill(String(req.params.id));
    if (Number(b.status) !== 4)
        throw new BizError('CONFLICT', '只有已生效的单据可反审批');
    db.exec('BEGIN');
    try {
        unapplyByType(b);
        db.prepare(`UPDATE bill SET status = 1, approver_name = NULL, effected_at = NULL, updated_at = ? WHERE id = ?`).run(new Date().toISOString(), String(b.id));
        db.exec('COMMIT');
    }
    catch (e) {
        db.exec('ROLLBACK');
        throw e;
    }
    ok(res, { id: b.id, billNo: b.bill_no, billType: b.bill_type, status: 1, planEffectiveDate: b.plan_effective_date });
}));
billsRouter.delete('/:id/draft', wrap((req, res) => {
    const b = getBill(String(req.params.id));
    if (Number(b.status) !== 1)
        throw new BizError('CONFLICT', '仅草稿可删除');
    db.prepare(`DELETE FROM bill_line WHERE bill_id = ?`).run(String(b.id));
    db.prepare(`DELETE FROM bill WHERE id = ?`).run(String(b.id));
    ok(res, { id: String(b.id), deleted: true });
}));
/* ============ 详情 ============ */
billsRouter.get('/:id', wrap((req, res) => {
    const r = getBill(String(req.params.id));
    const emp = r.employee_head_id ? db.prepare(`SELECT h.id, h.code, e.name FROM employee_head h LEFT JOIN employee e ON e.head_id = h.id AND e.effective_to = ? WHERE h.id = ?`).get(OPEN_END, String(r.employee_head_id)) : undefined;
    const lines = db.prepare(`SELECT * FROM bill_line WHERE bill_id = ? ORDER BY seq`).all(String(r.id)).map(l => {
        const eh = l.employee_head_id ? db.prepare(`SELECT h.code, e.name FROM employee_head h JOIN employee e ON e.head_id = h.id AND e.effective_to = ? WHERE h.id = ?`).get(OPEN_END, l.employee_head_id) : undefined;
        return { id: l.id, fieldRef: l.field_ref, before: l.before_text, after: l.after_text, employeeHeadId: l.employee_head_id, entryEmpCode: eh?.code ?? null, entryEmpName: eh?.name ?? null };
    });
    ok(res, {
        id: r.id, billNo: r.bill_no, billType: r.bill_type, title: r.title, status: r.status,
        reason: r.reason, remark: r.remark,
        employee: emp ? { headId: emp.id, code: emp.code, name: emp.name } : { headId: '', code: null, name: null },
        applicantName: '个人版', createdAt: r.created_at, effectedAt: r.effected_at,
        planEffectiveDate: r.plan_effective_date,
        sourceRef: r.source_ref, sourceContractId: r.source_contract_id,
        toPosition: r.to_position_head_id ? posShape(String(r.to_position_head_id)) : null,
        fromPosition: r.from_position_head_id ? posShape(String(r.from_position_head_id)) : null,
        lines,
    });
}));
/* ============ 入职端点(手动建档,预入职池 M4 接入) ============ */
billsRouter.post('/hire-manual', wrap((req, res) => {
    const b = req.body;
    const name = String(b.name || '').trim();
    if (!name)
        throw new BizError('VALIDATION_FAILED', '姓名必填');
    const plan = String(b.planEffectiveDate || b.hiredOn || today());
    const str = (k) => { const v = b[k]; return typeof v === 'string' && v.trim() ? v.trim() : null; };
    const headId = uuid();
    const segId = uuid();
    const now = new Date().toISOString();
    db.exec('BEGIN');
    try {
        let code = str('employeeCode') || str('code');
        if (!code) {
            const rows = db.prepare(`SELECT code FROM employee_head WHERE code GLOB '[0-9][0-9]*'`).all();
            let max = 0;
            for (const { code: c } of rows) {
                const n = parseInt(c, 10);
                if (!Number.isNaN(n) && n > max)
                    max = n;
            }
            code = String(max + 1).padStart(8, '0');
        }
        if (db.prepare(`SELECT 1 FROM employee_head WHERE code = ?`).get(code))
            throw new BizError('CONFLICT', `员工编码 ${code} 已存在`);
        const idCard = str('idCardNo');
        if (idCard && db.prepare(`SELECT 1 FROM employee e JOIN employee_head h ON h.id = e.head_id WHERE e.id_card_no = ? AND e.effective_to = ?`).get(idCard, OPEN_END))
            throw new BizError('CONFLICT', '证件号已存在');
        db.prepare(`INSERT INTO employee_head (id, code, is_deleted, current_version_id, created_at) VALUES (?,?,'0',?,?)`).run(headId, code, segId, now);
        db.prepare(`INSERT INTO employee (id, head_id, seq_no, name, en_name, gender, birth_date, id_card_no, id_card_address,
        id_card_valid_from, id_card_valid_to, id_card_long_term, id_card_issuer, passport_no, mobile, email,
        native_place, residence_place, address, household_type_id, ethnicity_id, political_status_id, marital_status_id,
        nationality_id, highest_education_id, highest_degree_id, health_id, foreign_lang, blood_type, height,
        service_state, lifecycle_status, relation_code, hired_on, work_start_date, probation_months,
        formal_title, work_kind_type, work_kind_category, hire_source_id, work_place, computer_skill, recruiter,
        remark, emergency_contact, emergency_contact_phone, employee_type, effective_from, effective_to, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
            .run(segId, headId, 1, name, str('enName'), b.gender === '男' ? 1 : b.gender === '女' ? 2 : null, str('birthDate'), idCard, str('idCardAddress'), str('idCardValidFrom'), str('idCardValidTo'), b.idCardLongTerm ? 1 : 0, str('idCardIssuer'), str('passportNo'), str('mobile'), str('email'), str('nativePlace'), str('residencePlace'), str('address'), str('householdTypeId'), str('ethnicityId'), str('politicalStatusId'), str('maritalStatusId'), str('nationalityId'), str('highestEducationId'), str('highestDegreeId'), str('healthId'), str('foreignLang'), str('bloodType'), b.height ? Number(b.height) : null, 1, 1, str('relationCode') || '001', plan, str('workStartDate') || plan, b.probationMonths ? Number(b.probationMonths) : null, str('formalTitle'), str('workKindType'), str('workKindCategory'), str('hireSourceId'), str('workPlace'), str('computerSkill'), str('recruiter'), str('remark'), str('emergencyContact'), str('emergencyContactPhone'), str('employeeType'), plan, OPEN_END, now);
        db.prepare(`UPDATE employee_head SET current_version_id = ? WHERE id = ?`).run(segId, headId);
        const positionId = str('positionId');
        if (positionId) {
            const pos = db.prepare(`SELECT id, org_unit_head_id FROM position_head WHERE id = ? AND is_deleted = 0`).get(positionId);
            if (!pos)
                throw new BizError('CONFLICT', '入职职位不存在');
            db.prepare(`INSERT INTO position_member (id, position_head_id, employee_head_id, org_unit_head_id, is_primary, assignment_type, start_date, end_date, source_bill_id, created_at)
                  VALUES (?,?,?,?,1,1,?,?,?,?)`)
                .run(uuid(), pos.id, headId, pos.org_unit_head_id, plan, OPEN_END, null, now);
        }
        const billId = uuid();
        const billNo = nextBillNo('Hire');
        db.prepare(`INSERT INTO bill (id, bill_no, bill_type, title, status, employee_head_id, plan_effective_date, reason, created_by, created_at, to_position_head_id, effected_at)
                VALUES (?,?,?,?,4,?,?,?,?,?,?,?)`)
            .run(billId, billNo, 'Hire', '入职', headId, plan, str('reason') ?? null, '管理员', now, positionId ?? null, now);
        if (positionId)
            db.prepare(`UPDATE position_member SET source_bill_id = ? WHERE employee_head_id = ? AND is_primary = 1 AND end_date = ?`).run(billId, headId, OPEN_END);
        db.exec('COMMIT');
        ok(res, { id: billId, billNo, billType: 'Hire', status: 4, planEffectiveDate: plan, employeeHeadId: headId });
    }
    catch (e) {
        db.exec('ROLLBACK');
        throw e;
    }
}));
/* ============ 池转入职(hire-multi) ============ */
billsRouter.post('/hire-multi', wrap((req, res) => {
    const b = req.body;
    if (!b.poolFids?.length)
        throw new BizError('VALIDATION_FAILED', '请至少选择一名池人员');
    const pos = db.prepare(`SELECT id, org_unit_head_id FROM position_head WHERE id = ? AND is_deleted = 0`).get(b.toPositionHeadId);
    if (!pos)
        throw new BizError('CONFLICT', '入职职位不存在');
    const plan = b.planEffectiveDate || today();
    const results = [];
    db.exec('BEGIN');
    try {
        for (let i = 0; i < b.poolFids.length; i++) {
            const fid = b.poolFids[i];
            const p = db.prepare(`SELECT * FROM pre_entry_person WHERE fid = ?`).get(fid);
            if (!p)
                throw new BizError('CONFLICT', `池人员不存在: ${fid}`);
            if (p.entered)
                throw new BizError('CONFLICT', `编号 ${p.number} 已入职`);
            const poolStr = (col) => { const v = p[col]; return v === null || v === undefined || v === '' ? null : String(v); };
            const headId = uuid();
            const segId = uuid();
            const now = new Date().toISOString();
            let code = b.employeeCodes?.[i] ?? '';
            if (!code) {
                const rows = db.prepare(`SELECT code FROM employee_head WHERE code GLOB '[0-9][0-9]*'`).all();
                let max = 0;
                for (const { code: c } of rows) {
                    const n = parseInt(c, 10);
                    if (!Number.isNaN(n) && n > max)
                        max = n;
                }
                code = String(max + 1).padStart(8, '0');
            }
            if (db.prepare(`SELECT 1 FROM employee_head WHERE code = ?`).get(code))
                throw new BizError('CONFLICT', `员工编码 ${code} 已存在`);
            const genderNum = Number(p.gender) || 1;
            db.prepare(`INSERT INTO employee_head (id, code, is_deleted, current_version_id, created_at) VALUES (?,?,'0',?,?)`).run(headId, code, segId, now);
            db.prepare(`INSERT INTO employee (id, head_id, seq_no, name, en_name, gender, birth_date, id_card_no, id_card_address,
          id_card_valid_from, id_card_valid_to, id_card_issuer, passport_no, mobile, email, native_place,
          household_type_id, ethnicity_id, political_status_id, marital_status_id, nationality_id,
          highest_education_id, health_id, blood_type, height, service_state, lifecycle_status, relation_code,
          hired_on, work_start_date, probation_months, recruiter, criminal_record, work_place,
          detention_record, dismissal_record, drug_record, family_history, credit_issue, company_understanding,
          emergency_contact, emergency_contact_phone, effective_from, effective_to, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
                .run(segId, headId, 1, p.name ?? '', poolStr('en_name'), genderNum, poolStr('birth_date'), poolStr('id_card_no'), poolStr('id_card_address'), poolStr('id_card_begin'), poolStr('id_card_end'), poolStr('id_card_org'), poolStr('passport_no'), poolStr('mobile'), poolStr('email'), poolStr('native_place'), poolStr('household_type'), poolStr('folk_eas_id'), poolStr('political_eas_id'), poolStr('wed_eas_id'), poolStr('nationality_eas_id'), poolStr('degree_eas_id'), poolStr('health_eas_id'), p.blood_type ? Number(p.blood_type) : null, p.height ? Number(p.height) : null, 1, 1, b.relationStateCode || '001', plan, poolStr('work_start_date') || plan, p.probation_months ? Number(p.probation_months) : null, poolStr('recruiter'), poolStr('criminal_record'), poolStr('work_place'), poolStr('detention_record'), poolStr('dismissal_record'), poolStr('drug_record'), poolStr('family_history'), poolStr('credit_issue'), poolStr('company_understanding'), poolStr('emergency_contact'), poolStr('emergency_phone'), plan, '2199-12-31', now);
            db.prepare(`UPDATE employee_head SET current_version_id = ? WHERE id = ?`).run(segId, headId);
            db.prepare(`INSERT INTO position_member (id, position_head_id, employee_head_id, org_unit_head_id, is_primary, assignment_type, start_date, end_date, source_bill_id, created_at)
                  VALUES (?,?,?,?,1,1,?,?,?,?)`)
                .run(uuid(), pos.id, headId, pos.org_unit_head_id, plan, '2199-12-31', null, now);
            const billId = uuid();
            const billNo = nextBillNo('Hire');
            db.prepare(`INSERT INTO bill (id, bill_no, bill_type, title, status, employee_head_id, plan_effective_date, reason, created_by, created_at, to_position_head_id, effected_at)
                  VALUES (?,?,?,?,4,?,?,?,?,?,?,?)`)
                .run(billId, billNo, 'Hire', '入职', headId, plan, b.reason ?? null, now, pos.id, now);
            db.prepare(`UPDATE pre_entry_person SET entered = 1, updated_at = ? WHERE fid = ?`).run(now, fid);
            results.push({ billNo, headId, number: String(p.number) });
        }
        db.exec('COMMIT');
    }
    catch (e) {
        db.exec('ROLLBACK');
        throw e;
    }
    ok(res, { id: results[0]?.billNo ?? '', billNo: results[0]?.billNo ?? '', billType: 'Hire', status: 4, planEffectiveDate: plan, employeeHeadId: results[0]?.headId });
}));
billsRouter.get('/rehire-check', wrap((req, res) => {
    const poolFid = String(req.query.poolFid || '');
    const pool = db.prepare(`SELECT id_card_no FROM pre_entry_person WHERE fid = ?`).get(poolFid);
    if (!pool?.id_card_no) {
        ok(res, null);
        return;
    }
    const hit = db.prepare(`SELECT h.id, h.code, e.name, rs.name AS state_name FROM employee e
      JOIN employee_head h ON h.id = e.head_id LEFT JOIN relation_state rs ON rs.code = e.relation_code
      WHERE e.id_card_no = ? AND e.effective_to = ?`).get(pool.id_card_no, '2199-12-31');
    ok(res, hit ? { headId: hit.id, code: hit.code, name: hit.name, stateName: hit.state_name } : null);
}));
