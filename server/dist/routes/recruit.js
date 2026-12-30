import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, uuid, ok, BizError, wrap } from '../db.js';
import { ATT_DIR } from './attachments.js';
/* /api/recruit/* — 候选人自助登记(P204~P206, /recruit 公网页)。鉴权=token(即池 fid,uuid 不可猜) */
export const recruitRouter = Router();
/* FE 字段 → 池列(与 preentry.ts FIELDMAP 对齐,独立副本避免跨模块耦合) */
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
/* /recruit 表单提交但池表无对应列的字段 → extra_json(camelCase 原样) */
const EXTRA_KEYS = ['age', 'livingAddress', 'weight', 'vision', 'title', 'workType', 'workCategory',
    'empSource', 'foreignLang', 'computerLevel', 'trafficSituation', 'hobby', 'currentStatus', 'remark',
    'regResidence', 'idCardLongTerm'];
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
const hashPwd = (v) => crypto.createHash('sha256').update('hrnext:' + v).digest('hex');
function byMobile(phone) {
    return db.prepare(`SELECT * FROM pre_entry_person WHERE mobile = ?`).get(phone);
}
function byToken(token) {
    const row = db.prepare(`SELECT * FROM pre_entry_person WHERE fid = ?`).get(String(token || ''));
    if (!row)
        throw new BizError('UNAUTHORIZED', '登记凭据无效,请重新登录');
    return row;
}
function extraOf(row) {
    try {
        return row.extra_json ? JSON.parse(row.extra_json) : {};
    }
    catch {
        return {};
    }
}
/* POST /api/recruit/login {phone, password?} — 手机号登录:无记录建档;未设密→set;已设密→pwd;校验通过→token */
recruitRouter.post('/login', wrap((req, res) => {
    const b = req.body;
    const phone = String(b.phone || '').trim();
    if (!/^1\d{10}$/.test(phone))
        throw new BizError('VALIDATION_FAILED', '请输入正确的 11 位手机号');
    let row = byMobile(phone);
    const password = typeof b.password === 'string' ? b.password.trim() : '';
    if (!row) {
        if (!password) {
            const fid = uuid();
            const now = new Date().toISOString();
            db.prepare(`INSERT INTO pre_entry_person (fid, number, mobile, entered, created_at) VALUES (?,?,?,0,?)`)
                .run(fid, nextPoolNumber(), phone, now);
            return ok(res, { next: 'set' });
        }
        throw new BizError('CONFLICT', '手机号未登记');
    }
    if (row.entered)
        return ok(res, { next: 'closed' });
    if (!password)
        return ok(res, { next: row.login_pwd ? 'pwd' : 'set' });
    if (row.login_pwd) {
        if (hashPwd(password) !== row.login_pwd)
            throw new BizError('UNAUTHORIZED', '密码不正确,可用「忘记密码」重置为证件号');
        return ok(res, { next: 'form', token: row.fid });
    }
    db.prepare(`UPDATE pre_entry_person SET login_pwd = ?, updated_at = ? WHERE fid = ?`).run(hashPwd(password), new Date().toISOString(), row.fid);
    ok(res, { next: 'form', token: row.fid });
}));
/* POST /api/recruit/reset {phone} — 忘记密码:清空密码并返回证件号作为默认密码 */
recruitRouter.post('/reset', wrap((req, res) => {
    const b = req.body;
    const phone = String(b.phone || '').trim();
    const row = byMobile(phone);
    if (!row)
        throw new BizError('CONFLICT', '该手机号未登记');
    if (!row.id_card_no)
        throw new BizError('VALIDATION_FAILED', '证件号未登记,请联系 HR 重置密码');
    db.prepare(`UPDATE pre_entry_person SET login_pwd = NULL, updated_at = ? WHERE fid = ?`).run(new Date().toISOString(), row.fid);
    ok(res, { defaultPwd: row.id_card_no });
}));
/* GET /api/recruit/form?token= — 表单回显 */
recruitRouter.get('/form', wrap((req, res) => {
    const row = byToken(String(req.query.token || ''));
    const form = {};
    for (const [api, col] of Object.entries(FIELDMAP)) {
        if (api === 'number')
            continue;
        form[api] = row[col] ?? null;
    }
    Object.assign(form, extraOf(row));
    ok(res, { closed: !!row.entered, number: row.number, exists: true, form });
}));
/* GET /api/recruit/dicts — 登记表单所需字典 */
const DICT_TYPES = ['FAMILYREL', 'emp.EducationType', 'emp.EduMode', 'emp.HighestDegree', 'emp.Ethnicity',
    'emp.MaritalStatus', 'emp.PoliticalStatus', 'emp.Nationality', 'emp.Health', 'emp.HouseholdType', 'emp.EmpSource'];
recruitRouter.get('/dicts', wrap((_req, res) => {
    const out = {};
    for (const t of DICT_TYPES) {
        out[t] = db.prepare(`SELECT id, name FROM dict_item WHERE type_code = ? AND is_active = 1 ORDER BY sort, code`).all(t);
    }
    ok(res, out);
}));
/* POST /api/recruit/submit {token, signAttach?, ...表单字段} — 更新登记信息(承诺签名存附件) */
recruitRouter.post('/submit', wrap((req, res) => {
    const b = req.body;
    const row = byToken(String(b.token || ''));
    if (row.entered)
        throw new BizError('CONFLICT', '该手机号已完成入职登记');
    const sets = [];
    const args = [];
    for (const [api, col] of Object.entries(FIELDMAP)) {
        if (api === 'number' || !(api in b))
            continue;
        const v = b[api];
        if (api === 'gender' && v != null && v !== '') {
            sets.push(`${col} = ?`);
            args.push(Number(v) || 1);
            continue;
        }
        if (v === undefined || v === null || v === '') {
            sets.push(`${col} = NULL`);
            continue;
        }
        sets.push(`${col} = ?`);
        args.push(typeof v === 'number' ? v : String(v));
    }
    const prevExtra = extraOf(row);
    const extra = { ...prevExtra };
    for (const k of EXTRA_KEYS) {
        if (!(k in b))
            continue;
        const v = b[k];
        extra[k] = v === undefined || v === null || v === '' ? null : (typeof v === 'number' ? v : String(v));
    }
    sets.push('extra_json = ?');
    args.push(JSON.stringify(extra));
    sets.push('updated_at = ?');
    args.push(new Date().toISOString());
    db.prepare(`UPDATE pre_entry_person SET ${sets.join(', ')} WHERE fid = ?`).run(...args, row.fid);
    const sign = typeof b.signAttach === 'string' ? b.signAttach : '';
    if (sign.startsWith('data:image/png;base64,')) {
        db.prepare(`DELETE FROM attachment WHERE biz_type = 'pool-sign' AND biz_id = ?`).run(row.fid);
        const bin = Buffer.from(sign.slice('data:image/png;base64,'.length), 'base64');
        const stored = uuid() + '.png';
        fs.writeFileSync(path.join(ATT_DIR, stored), bin);
        db.prepare(`INSERT INTO attachment (id, biz_type, biz_id, file_name, content_type, size_bytes, stored_name, created_at)
                VALUES (?,?,?,?,?,?,?,?)`)
            .run(uuid(), 'pool-sign', row.fid, `入职登记承诺书-${row.number}.png`, 'image/png', bin.length, stored, new Date().toISOString());
    }
    ok(res, { number: row.number, saved: true });
}));
/* GET /api/recruit/subs?token= — 子表明细(家庭/教育/工作) */
recruitRouter.get('/subs', wrap((req, res) => {
    const row = byToken(String(req.query.token || ''));
    const rows = db.prepare(`SELECT kind, order_no, data FROM pre_entry_sub WHERE fid = ? ORDER BY kind, order_no`).all(row.fid);
    ok(res, rows.map(r => ({ kind: r.kind, order: r.order_no, data: r.data })));
}));
/* POST /api/recruit/subs {token, rows:[{kind,data}]} — 整体替换子表明细 */
recruitRouter.post('/subs', wrap((req, res) => {
    const b = req.body;
    const row = byToken(String(b.token || ''));
    const rows = Array.isArray(b.rows) ? b.rows : [];
    const now = new Date().toISOString();
    db.prepare(`DELETE FROM pre_entry_sub WHERE fid = ?`).run(row.fid);
    let saved = 0;
    rows.forEach((r, i) => {
        const kind = Number(r.kind);
        if (!Number.isInteger(kind) || kind < 1 || kind > 9)
            return;
        const data = typeof r.data === 'string' ? r.data : JSON.stringify(r.data ?? {});
        db.prepare(`INSERT INTO pre_entry_sub (id, fid, kind, order_no, data, created_at) VALUES (?,?,?,?,?,?)`)
            .run(uuid(), row.fid, kind, i, data, now);
        saved++;
    });
    ok(res, { saved });
}));
