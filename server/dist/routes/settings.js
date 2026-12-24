import { Router } from 'express';
import { db, uuid, ok, BizError, wrap } from '../db.js';
export const settingsRouter = Router();
/* ---------- 编号规则 ---------- */
settingsRouter.get('/numbering', wrap((_req, res) => {
    const rules = db.prepare(`SELECT * FROM numbering_rule ORDER BY code`).all();
    const data = rules.map(r => ({
        id: r.id, entityType: r.entity_type, code: r.code, name: r.name,
        isEnabled: !!r.is_enabled, splitSign: r.split_sign, remark: r.remark,
        counters: db.prepare(`SELECT period_key, current_value FROM numbering_counter WHERE rule_id = ? ORDER BY period_key`).all(r.id)
            .map(c => ({ periodKey: c.period_key, currentValue: c.current_value })),
    }));
    ok(res, data);
}));
/* ---------- 单据配置(个人版口径:requireApproval 默认全 0) ---------- */
settingsRouter.get('/billconfigs', wrap((_req, res) => {
    const rows = db.prepare(`SELECT * FROM bill_config ORDER BY bill_type`).all();
    ok(res, rows.map(r => ({
        billType: r.bill_type, name: r.name, requireApproval: !!r.require_approval,
        allowFutureEffective: !!r.allow_future_effective, editableDaysAfterEffect: r.editable_days_after_effect,
        isActive: !!r.is_active, approverSteps: r.approver_steps,
    })));
}));
settingsRouter.put('/billconfigs/:billType', wrap((req, res) => {
    const { billType } = req.params;
    const b = req.body;
    const row = db.prepare(`SELECT 1 FROM bill_config WHERE bill_type = ?`).get(billType);
    if (!row)
        throw new BizError('CONFLICT', `单据类型 ${billType} 未配置`);
    const sets = [];
    const args = [];
    if (b.requireApproval !== undefined) {
        sets.push('require_approval = ?');
        args.push(b.requireApproval ? 1 : 0);
    }
    if (b.allowFutureEffective !== undefined) {
        sets.push('allow_future_effective = ?');
        args.push(b.allowFutureEffective ? 1 : 0);
    }
    if (b.editableDaysAfterEffect !== undefined) {
        sets.push('editable_days_after_effect = ?');
        args.push(b.editableDaysAfterEffect);
    }
    if (b.isActive !== undefined) {
        sets.push('is_active = ?');
        args.push(b.isActive ? 1 : 0);
    }
    if (b.approverSteps !== undefined) {
        sets.push('approver_steps = ?');
        args.push(b.approverSteps);
    }
    if (sets.length) {
        args.push(billType);
        db.prepare(`UPDATE bill_config SET ${sets.join(', ')} WHERE bill_type = ?`).run(...args);
    }
    ok(res, { data: true });
}));
/* ---------- 工作流角色(单用户默认空) ---------- */
settingsRouter.get('/wfroles', wrap((_req, res) => {
    const rows = db.prepare(`SELECT * FROM wf_role ORDER BY code`).all();
    ok(res, rows.map(r => ({ id: r.id, code: r.code, name: r.name, descr: r.descr ?? '', isEnabled: !!r.is_enabled, memberCount: 0, members: [] })));
}));
settingsRouter.post('/wfroles', wrap((req, res) => {
    const b = req.body;
    if (!b.code?.trim() || !b.name?.trim())
        throw new BizError('VALIDATION_FAILED', '编码与名称必填');
    if (db.prepare(`SELECT 1 FROM wf_role WHERE code = ?`).get(b.code.trim()))
        throw new BizError('CONFLICT', `角色 ${b.code} 已存在`);
    db.prepare(`INSERT INTO wf_role (id, code, name, descr, is_enabled, created_at) VALUES (?,?,?,?,?,?)`)
        .run(uuid(), b.code.trim(), b.name.trim(), b.descr ?? '', b.isEnabled === false ? 0 : 1, new Date().toISOString());
    ok(res, { data: true });
}));
settingsRouter.put('/wfroles/:id', wrap((req, res) => {
    const b = req.body;
    db.prepare(`UPDATE wf_role SET code = ?, name = ?, descr = ?, is_enabled = ? WHERE id = ?`)
        .run(b.code.trim(), b.name.trim(), b.descr ?? '', b.isEnabled === false ? 0 : 1, req.params.id);
    ok(res, { data: true });
}));
settingsRouter.delete('/wfroles/:id', wrap((req, res) => {
    db.prepare(`DELETE FROM wf_role WHERE id = ?`).run(req.params.id);
    ok(res, { data: true });
}));
/* ---------- 定时任务(个人版:展示+立即执行为 no-op 提示) ---------- */
settingsRouter.get('/jobs', wrap((_req, res) => {
    const rows = db.prepare(`SELECT * FROM job ORDER BY code`).all();
    ok(res, rows.map(r => ({
        code: r.code, name: r.name, entityName: r.entity_name,
        intervalSeconds: r.interval_seconds ?? 0, cronExpr: r.cron_expr,
        isEnabled: !!r.is_enabled, lastFinishedAt: null, lastResult: null,
    })));
}));
settingsRouter.post('/jobs/:code/run', wrap((req, res) => {
    ok(res, { data: { message: '个人版:该任务为手动触发占位,数据同步类任务不适用' } });
}));
/* ---------- 数据对账(个人版默认空) ---------- */
settingsRouter.get('/reconcile', wrap((_req, res) => {
    /* 真实对账:各域头/段计数 + 版本指针校验(头表 current_version_id 应指向该头最新写入的段) */
    const cnt = (sql) => db.prepare(sql).get().c;
    const summary = {
        orgHeads: cnt('SELECT COUNT(*) AS c FROM org_unit_head'),
        orgSegments: cnt('SELECT COUNT(*) AS c FROM org_unit'),
        positionHeads: cnt('SELECT COUNT(*) AS c FROM position_head'),
        positionSegments: cnt('SELECT COUNT(*) AS c FROM position'),
        empHeads: cnt('SELECT COUNT(*) AS c FROM employee_head'),
        empSegments: cnt('SELECT COUNT(*) AS c FROM employee'),
        members: cnt('SELECT COUNT(*) AS c FROM position_member'),
        bills: cnt('SELECT COUNT(*) AS c FROM bill'),
        activeBills: cnt('SELECT COUNT(*) AS c FROM bill WHERE status IN (1,2,3)'),
        effectedBills: cnt('SELECT COUNT(*) AS c FROM bill WHERE status = 4'),
        journalRows: cnt('SELECT COUNT(*) AS c FROM write_journal'),
    };
    const orgMismatches = db.prepare(`SELECT h.code AS code, h.current_version_id AS currentVersionId,
      (SELECT v.id FROM org_unit v WHERE v.head_id = h.id ORDER BY v.created_at DESC, v.id DESC LIMIT 1) AS actualCurrentId
    FROM org_unit_head h
    WHERE h.current_version_id IS NULL OR h.current_version_id != (SELECT v.id FROM org_unit v WHERE v.head_id = h.id ORDER BY v.created_at DESC, v.id DESC LIMIT 1)
    LIMIT 50`).all();
    const empMismatches = db.prepare(`SELECT h.code AS code, h.current_version_id AS currentVersionId,
      (SELECT e.id FROM employee e WHERE e.head_id = h.id ORDER BY e.created_at DESC, e.id DESC LIMIT 1) AS actualCurrentId
    FROM employee_head h
    WHERE h.current_version_id IS NULL OR h.current_version_id != (SELECT e.id FROM employee e WHERE e.head_id = h.id ORDER BY e.created_at DESC, e.id DESC LIMIT 1)
    LIMIT 50`).all();
    const reconOk = orgMismatches.length === 0 && empMismatches.length === 0;
    ok(res, { summary, orgMismatches, empMismatches }, { ok: reconOk });
}));
/* ---------- 用工状态规则(独立 router:挂 /api/org/state-rules) ---------- */
export const stateRulesRouter = Router();
stateRulesRouter.get('/', wrap((_req, res) => {
    const rows = db.prepare(`SELECT code, name, category, is_terminal, counts_against_est, counts_as_headcount FROM relation_state ORDER BY code`).all();
    ok(res, rows.map(r => ({ code: r.code, name: r.name, category: r.category === '1' ? 1 : Number(r.category) || 1, isTerminal: !!r.is_terminal, countsAgainstEst: !!r.counts_against_est, countsAsHeadcount: !!r.counts_as_headcount })));
}));
stateRulesRouter.put('/:code', wrap((req, res) => {
    const { code } = req.params;
    const b = req.body;
    const row = db.prepare(`SELECT 1 FROM relation_state WHERE code = ?`).get(code);
    if (!row)
        throw new BizError('CONFLICT', '状态不存在');
    if (b.name?.trim())
        db.prepare(`UPDATE relation_state SET name = ? WHERE code = ?`).run(b.name.trim(), code);
    if (b.isTerminal !== undefined)
        db.prepare(`UPDATE relation_state SET is_terminal = ? WHERE code = ?`).run(b.isTerminal ? 1 : 0, code);
    ok(res, { data: true });
}));
