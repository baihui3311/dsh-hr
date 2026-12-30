import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { db, uuid, ok, BizError, wrap } from '../db.js';
import { ATT_DIR, saveUpload } from './attachments.js';
export const preentryRouter = Router();
/* PreEntryPerson FE 字段 → 池列 */
const FIELDMAP = {
    number: 'number', name: 'name', enName: 'en_name', gender: 'gender', birthDate: 'birth_date',
    idCardNo: 'id_card_no', idCardAddress: 'id_card_address', idCardBegin: 'id_card_begin',
    idCardEnd: 'id_card_end', idCardOrg: 'id_card_org', mobile: 'mobile', email: 'email',
    nativePlace: 'native_place', homeplace: 'homeplace', politicalEasId: 'political_eas_id',
    folkEasId: 'folk_eas_id', wedEasId: 'wed_eas_id', nationalityEasId: 'nationality_eas_id',
    degreeEasId: 'degree_eas_id', healthEasId: 'health_eas_id', bloodType: 'blood_type', height: 'height',
    passportNo: 'passport_no', fileNo: 'file_no', jobStartDate: 'job_start_date',
    probationMonths: 'probation_months', expectedRegularDate: 'expected_regular_date',
    workStartDate: 'work_start_date', recruiter: 'recruiter', criminalRecord: 'criminal_record',
    competeAgreement: 'compete_agreement', secretAgreement: 'secret_agreement', isSTP: 'is_stp',
    householdType: 'household_type', isAccommodation: 'is_accommodation', accomEndDate: 'accom_end_date',
    workPlace: 'work_place', detentionRecord: 'detention_record', dismissalRecord: 'dismissal_record',
    drugRecord: 'drug_record', familyHistory: 'family_history', creditIssue: 'credit_issue',
    companyUnderstanding: 'company_understanding', emergencyContact: 'emergency_contact',
    emergencyPhone: 'emergency_phone',
};
const maskId = (v) => !v ? null : v.length >= 11 ? v.slice(0, 6) + '********' + v.slice(-4) : '****';
function poolShape(r) {
    const out = { fid: r.fid, number: r.number, entered: !!r.entered, inHire: false, createTime: r.created_at };
    for (const [api, col] of Object.entries(FIELDMAP)) {
        let v = r[col] ?? null;
        if (api === 'gender') {
            v = Number(v) || 1;
        }
        out[api] = v;
    }
    out.idCardMasked = maskId(r.id_card_no);
    out.blacklisted = false;
    out.blackReason = null;
    return out;
}
function nextPoolNumber() {
    const rows = db.prepare(`SELECT number FROM pre_entry_person WHERE number GLOB '[0-9]*'`).all();
    let max = 100000;
    for (const { number } of rows) {
        const n = parseInt(number, 10);
        if (!Number.isNaN(n) && n > max)
            max = n;
    }
    return String(max + 1);
}
/* GET /api/emp/preentry — 池列表 */
preentryRouter.get('/preentry', wrap((_req, res) => {
    const rows = db.prepare(`SELECT * FROM pre_entry_person ORDER BY created_at DESC`).all();
    ok(res, rows.map(poolShape));
}));
/* POST /api/emp/preentry — 新增池人员 */
preentryRouter.post('/preentry', wrap((req, res) => {
    const b = req.body;
    const number = (typeof b.number === 'string' && b.number.trim()) ? b.number.trim() : nextPoolNumber();
    if (db.prepare(`SELECT 1 FROM pre_entry_person WHERE number = ?`).get(number))
        throw new BizError('CONFLICT', `编号 ${number} 已存在`);
    const name = typeof b.name === 'string' ? b.name.trim() : null;
    const idCard = typeof b.idCardNo === 'string' ? b.idCardNo.trim() : null;
    if (idCard) {
        const dup = db.prepare(`SELECT fid, number FROM pre_entry_person WHERE id_card_no = ?`).get(idCard);
        if (dup)
            throw new BizError('CONFLICT', `证件号已存在（编号 ${dup.number}）`);
    }
    const fid = uuid();
    const now = new Date().toISOString();
    if (!('number' in b) || !b.number)
        b.number = number;
    if (!('name' in b) && name)
        b.name = name;
    const pairs = Object.entries(FIELDMAP).filter(([k]) => k in b);
    const cols = pairs.map(([, col]) => col);
    const args = pairs.map(([k]) => {
        const v = b[k];
        if (v === undefined || v === null || v === '')
            return null;
        return typeof v === 'number' ? v : String(v);
    });
    db.prepare(`INSERT INTO pre_entry_person (fid, entered, source_resume_id, created_at, updated_at, ${cols.join(', ')})
              VALUES (?,0,NULL,?,?,${cols.map(() => '?').join(', ')})`)
        .run(fid, now, now, ...args);
    ok(res, { fid, number });
}));
/* PUT /api/emp/preentry/:fid */
preentryRouter.put('/preentry/:fid', wrap((req, res) => {
    const { fid } = req.params;
    if (!db.prepare(`SELECT 1 FROM pre_entry_person WHERE fid = ?`).get(fid))
        throw new BizError('CONFLICT', '池人员不存在');
    const b = req.body;
    const sets = [];
    const args = [];
    for (const [api, col] of Object.entries(FIELDMAP)) {
        if (api in b) {
            const v = b[api];
            if (v === undefined || v === null || v === '') {
                sets.push(`${col} = NULL`);
                continue;
            }
            sets.push(`${col} = ?`);
            args.push(typeof v === 'number' ? v : String(v));
        }
    }
    if (sets.length) {
        args.push(fid);
        db.prepare(`UPDATE pre_entry_person SET ${sets.join(', ')}, updated_at = ? WHERE fid = ?`).run(...args, new Date().toISOString());
    }
    ok(res, { fid, number: fid });
}));
/* DELETE */
preentryRouter.delete('/preentry/:fid', wrap((req, res) => {
    db.prepare(`DELETE FROM pre_entry_person WHERE fid = ?`).run(req.params.fid);
    ok(res, { fid: req.params.fid, deleted: true });
}));
/* GET /api/emp/preentry/:fid/subs — 池子表明细(家庭1/教育2/工作3, 与候选人侧共用 pre_entry_sub) */
preentryRouter.get('/preentry/:fid/subs', wrap((req, res) => {
    if (!db.prepare(`SELECT 1 FROM pre_entry_person WHERE fid = ?`).get(req.params.fid))
        throw new BizError('CONFLICT', '池人员不存在');
    const rows = db.prepare(`SELECT kind, order_no, data FROM pre_entry_sub WHERE fid = ? ORDER BY kind, order_no`).all(req.params.fid);
    ok(res, rows.map(r => ({ kind: r.kind, order: r.order_no, data: r.data })));
}));
/* PUT /api/emp/preentry/:fid/subs — 整体替换 */
preentryRouter.put('/preentry/:fid/subs', wrap((req, res) => {
    if (!db.prepare(`SELECT 1 FROM pre_entry_person WHERE fid = ?`).get(req.params.fid))
        throw new BizError('CONFLICT', '池人员不存在');
    const rows = Array.isArray(req.body) ? req.body : [];
    const now = new Date().toISOString();
    db.prepare(`DELETE FROM pre_entry_sub WHERE fid = ?`).run(req.params.fid);
    let saved = 0;
    rows.forEach((r, i) => {
        const kind = Number(r.kind);
        if (!Number.isInteger(kind) || kind < 1 || kind > 9)
            return;
        const data = typeof r.data === 'string' ? r.data : JSON.stringify(r.data ?? {});
        db.prepare(`INSERT INTO pre_entry_sub (id, fid, kind, order_no, data, created_at) VALUES (?,?,?,?,?,?)`)
            .run(uuid(), req.params.fid, kind, i, data, now);
        saved++;
    });
    ok(res, { fid: req.params.fid, saved });
}));
/* GET /api/emp/preentry/:fid/salary — P213 定薪明细 */
const SALARY_MAP = { base: 'salary_base', age: 'salary_age', skill: 'salary_skill', perf: 'salary_perf', monthly: 'salary_monthly', subsidy: 'salary_subsidy', total: 'salary_total' };
preentryRouter.get('/preentry/:fid/salary', wrap((req, res) => {
    const r = db.prepare(`SELECT * FROM pre_entry_person WHERE fid = ?`).get(req.params.fid);
    if (!r)
        throw new BizError('CONFLICT', '池人员不存在');
    const out = {};
    for (const [api, col] of Object.entries(SALARY_MAP))
        out[api] = r[col] == null ? null : Number(r[col]);
    ok(res, out);
}));
/* PUT /api/emp/preentry/:fid/salary */
preentryRouter.put('/preentry/:fid/salary', wrap((req, res) => {
    if (!db.prepare(`SELECT 1 FROM pre_entry_person WHERE fid = ?`).get(req.params.fid))
        throw new BizError('CONFLICT', '池人员不存在');
    const b = req.body;
    const sets = [];
    const args = [];
    for (const [api, col] of Object.entries(SALARY_MAP)) {
        if (!(api in b))
            continue;
        const v = b[api];
        const n = v == null || v === '' ? null : Number(v);
        if (n != null && Number.isNaN(n))
            throw new BizError('VALIDATION_FAILED', '定薪明细须为数字');
        sets.push(`${col} = ?`);
        args.push(n);
    }
    if (sets.length) {
        db.prepare(`UPDATE pre_entry_person SET ${sets.join(', ')}, updated_at = ? WHERE fid = ?`).run(...args, new Date().toISOString(), req.params.fid);
    }
    ok(res, { fid: req.params.fid, saved: true });
}));
/* GET /api/emp/preentry/:fid/attachments — 池附件列表(手工上传 pool + 候选人签字确认书 pool-sign) */
preentryRouter.get('/preentry/:fid/attachments', wrap((req, res) => {
    if (!db.prepare(`SELECT 1 FROM pre_entry_person WHERE fid = ?`).get(req.params.fid))
        throw new BizError('CONFLICT', '池人员不存在');
    const rows = db.prepare(`SELECT * FROM attachment WHERE biz_id = ? AND biz_type IN ('pool','pool-sign') ORDER BY created_at`).all(req.params.fid);
    ok(res, rows.map(r => ({ id: r.id, fileName: r.file_name, contentType: r.content_type, sizeBytes: r.size_bytes, createdAt: r.created_at })));
}));
/* POST /api/emp/preentry/:fid/attachments — multipart 上传(类型 pool) */
preentryRouter.post('/preentry/:fid/attachments', wrap((req, res) => {
    if (!db.prepare(`SELECT 1 FROM pre_entry_person WHERE fid = ?`).get(req.params.fid))
        throw new BizError('CONFLICT', '池人员不存在');
    saveUpload(req, res, 'pool', req.params.fid);
}));
/* GET /api/emp/preentry/:fid/attachments/:attId/content — 下载 */
preentryRouter.get('/preentry/:fid/attachments/:attId/content', wrap((req, res) => {
    const r = db.prepare(`SELECT * FROM attachment WHERE id = ? AND biz_id = ? AND biz_type IN ('pool','pool-sign')`).get(req.params.attId, req.params.fid);
    if (!r) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: '附件不存在' } });
        return;
    }
    const file = path.join(ATT_DIR, String(r.stored_name));
    if (!fs.existsSync(file)) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: '附件文件缺失' } });
        return;
    }
    res.setHeader('Content-Type', String(r.content_type || 'application/octet-stream'));
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(String(r.file_name))}`);
    fs.createReadStream(file).pipe(res);
}));
/* DELETE /api/emp/preentry/:fid/attachments/:attId */
preentryRouter.delete('/preentry/:fid/attachments/:attId', wrap((req, res) => {
    const r = db.prepare(`SELECT stored_name FROM attachment WHERE id = ? AND biz_id = ? AND biz_type IN ('pool','pool-sign')`).get(req.params.attId, req.params.fid);
    if (r) {
        db.prepare(`DELETE FROM attachment WHERE id = ?`).run(req.params.attId);
        const file = path.join(ATT_DIR, String(r.stored_name));
        if (fs.existsSync(file))
            fs.unlinkSync(file);
    }
    ok(res, { fid: req.params.fid, deleted: true });
}));
/* GET /api/emp/bills/rehire-check?poolFid= — 再入职检测(个人版:查同证件号离职员工) */
export const rehireCheckHandler = wrap((req, res) => {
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
});
