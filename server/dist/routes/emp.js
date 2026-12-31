import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { db, uuid, ok, BizError, wrap, today, OPEN_END } from '../db.js';
import { ATT_DIR } from './attachments.js';
export const empRouter = Router();
const maskId = (v) => !v ? null : v.length >= 11 ? v.slice(0, 6) + '********' + v.slice(-4) : '****';
const dictName = new Map(db.prepare(`SELECT id, name FROM dict_item`).all().map(r => [r.id, r.name]));
const relState = new Map(db.prepare(`SELECT rs.*, t.name AS type_name FROM relation_state rs LEFT JOIN relation_type t ON t.id = rs.relation_type_id`).all().map(r => [r.code, { name: r.name, category: r.category, is_terminal: r.is_terminal, typeName: r.type_name }]));
const categoryTextOf = (cat) => cat == null ? null : cat === '1' ? '在职' : '不在职';
const shiftDate = (d, days) => { const x = new Date(d); x.setDate(x.getDate() + days); return x.toISOString().slice(0, 10); };
const yearsBetween = (from, to) => {
    if (!from)
        return null;
    const d1 = new Date(from), d2 = new Date(to);
    return Math.round(((d2.getTime() - d1.getTime()) / 31557600000) * 100) / 100;
};
const genderText = (g) => g === 1 ? '男' : g === 2 ? '女' : null;
function openSeg(headId) {
    return db.prepare(`SELECT * FROM employee WHERE head_id = ? AND effective_to = ?`).get(headId, OPEN_END);
}
function primaryMember(headId, date) {
    return db.prepare(`SELECT * FROM position_member WHERE employee_head_id = ? AND is_primary = 1 AND start_date <= ? AND end_date >= ? ORDER BY start_date DESC LIMIT 1`)
        .get(headId, date, date);
}
function empCodeNext() {
    const rows = db.prepare(`SELECT code FROM employee_head WHERE code GLOB '[0-9][0-9]*'`).all();
    let max = 0;
    for (const { code } of rows) {
        const n = parseInt(code, 10);
        if (!Number.isNaN(n) && n > max)
            max = n;
    }
    return String(max + 1).padStart(8, '0');
}
/* ---------- 列表 ---------- */
empRouter.get('/employees', wrap((req, res) => {
    const page = Math.max(1, parseInt(req.query.page || '1', 10) || 1);
    const size = Math.min(200, Math.max(1, parseInt(req.query.size || '20', 10) || 20));
    const date = req.query.asOf || today();
    const search = (req.query.search || '').trim();
    const kwAny = (req.query.kwAny || '').trim();
    const inWin = `effective_from <= '${date}' AND effective_to > '${date}'`;
    const conds = [`e.${inWin}`, `h.is_deleted = 0`];
    const args = [];
    if (kwAny) {
        const tokens = kwAny.split(/[,;\t\n]+/).map(t => t.trim()).filter(Boolean).slice(0, 200);
        if (tokens.length) {
            conds.push(`(${tokens.map(() => `e.name = ? OR h.code = ?`).join(' OR ')})`);
            for (const t of tokens)
                args.push(t, t);
        }
    }
    else if (search) {
        conds.push(`(e.name LIKE ? OR h.code LIKE ?)`);
        args.push(`%${search}%`, `%${search}%`);
    }
    /* 2026-12-30 用户指定:左树点组织=该组织及全部下级(任意层级)——按 org_unit.long_code 前缀圈后代,
       员工主任职组织(primary position_member→position_head.org_unit_head_id)落在集合内才计入 */
    const orgHeadId = (req.query.orgHeadId || '').trim();
    if (orgHeadId) {
        const selOrg = db.prepare(`SELECT long_code FROM org_unit WHERE head_id = ? AND effective_to = ?`).get(orgHeadId, OPEN_END);
        const ids = selOrg
            ? db.prepare(`SELECT head_id FROM org_unit WHERE effective_to = ? AND (long_code = ? OR long_code LIKE ?)`)
                .all(OPEN_END, selOrg.long_code, selOrg.long_code + '/%').map(r => r.head_id)
            : [];
        if (ids.length) {
            conds.push(`(SELECT h2.org_unit_head_id FROM position_member m2 JOIN position_head h2 ON h2.id = m2.position_head_id
        WHERE m2.employee_head_id = e.head_id AND m2.is_primary = 1 AND m2.start_date <= '${date}' AND m2.end_date >= '${date}'
        ORDER BY m2.start_date DESC LIMIT 1) IN (${ids.map(() => '?').join(',')})`);
            args.push(...ids);
        }
        else {
            conds.push(`0`);
        }
    }
    const where = conds.join(' AND ');
    /* 2026-12-31 用户指定:员工档案列筛选生效——漏斗 specs(key/op/value)按 shape 后显示文本过滤(有内容/无内容按'—'占位判定),分页在过滤结果上 */
    const colSpecs = (() => {
        try {
            const arr = JSON.parse((req.query.filters || '[]'));
            return Array.isArray(arr) ? arr : [];
        }
        catch {
            return [];
        }
    })();
    const allRows = db.prepare(`
    SELECT e.*, h.code AS code FROM employee e JOIN employee_head h ON h.id = e.head_id
    WHERE ${where} ORDER BY h.code`).all(...args);
    const opHit = (text, op, v) => {
        const a = (text ?? '').trim();
        if (op === 'has')
            return a !== '' && a !== '—';
        if (op === 'none')
            return a === '' || a === '—';
        const b = v.trim().toLowerCase();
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
    };
    const data0 = allRows.map(r => {
        const rel = r.relation_code ? relState.get(r.relation_code) : undefined;
        const mem = primaryMember(r.head_id, date);
        let posName = null, orgName = null, orgCompany = null;
        if (mem) {
            const pos = db.prepare(`SELECT p.name, h.org_unit_head_id FROM position p JOIN position_head h ON h.id = p.head_id WHERE p.head_id = ? AND p.effective_to = ?`)
                .get(mem.position_head_id, OPEN_END);
            posName = pos?.name ?? null;
            if (pos?.org_unit_head_id || mem.org_unit_head_id) {
                const org = db.prepare(`SELECT name, long_code, hierarchy_level FROM org_unit WHERE head_id = ? AND effective_to = ?`)
                    .get(pos?.org_unit_head_id ?? mem.org_unit_head_id, OPEN_END);
                orgName = org?.name ?? null;
                orgCompany = companyOf(org?.long_code ?? null, org?.hierarchy_level ?? 99);
            }
        }
        return {
            headId: r.head_id, code: r.code, name: r.name, enName: r.en_name,
            gender: genderText(r.gender), serviceState: r.service_state, lifecycle: r.lifecycle_status,
            serviceStateName: r.service_state === 1 ? '在职' : r.service_state === 2 ? '离职' : r.service_state === 3 ? '退休' : String(r.service_state),
            lifecycleName: r.lifecycle_status === 1 ? '在职' : r.lifecycle_status === 2 ? '离职' : r.lifecycle_status === 3 ? '退休' : String(r.lifecycle_status),
            relationState: rel?.name ?? null,
            relationStateCode: r.relation_code,
            relationType: rel?.typeName ?? null,
            categoryText: categoryTextOf(rel?.category ?? null),
            birthDate: r.birth_date,
            age: r.birth_date ? Math.floor((Date.now() - new Date(r.birth_date).getTime()) / 31557600000) : null,
            idCardMasked: maskId(r.id_card_no),
            idCardAddress: r.id_card_address, idCardValidFrom: r.id_card_valid_from, idCardValidTo: r.id_card_valid_to,
            idCardLongTerm: r.id_card_long_term, idCardIssuer: r.id_card_issuer, passportNo: r.passport_no,
            nativePlace: r.native_place, email: r.email, residencePlace: r.residence_place, address: r.address,
            householdType: r.household_type_id ? dictName.get(r.household_type_id) ?? null : null,
            ethnicityName: r.ethnicity_id ? dictName.get(r.ethnicity_id) ?? null : null,
            maritalStatusName: r.marital_status_id ? dictName.get(r.marital_status_id) ?? null : null,
            politicalStatusName: r.political_status_id ? dictName.get(r.political_status_id) ?? null : null,
            nationalityName: r.nationality_id ? dictName.get(r.nationality_id) ?? null : null,
            healthName: r.health_id ? dictName.get(r.health_id) ?? null : null,
            vision: null, height: r.height, weight: null, bloodType: r.blood_type,
            title: r.formal_title, workKindType: r.work_kind_type, workKindCategory: r.work_kind_category,
            hireSource: r.hire_source_id ? dictName.get(r.hire_source_id) ?? null : null,
            workPlace: r.work_place, foreignLang: r.foreign_lang, computerSkill: r.computer_skill,
            probationMonths: r.probation_months, expectRegularDate: r.expect_regular_date, actualRegularDate: r.actual_regular_date,
            workStartDate: r.work_start_date, recruiter: r.recruiter,
            criminalRecord: r.criminal_record, nonCompete: r.non_compete, secrecy: r.secrecy,
            isStp: r.is_stp, isDorm: r.is_dorm, internDormUntil: r.intern_dorm_until,
            detentionRecord: r.detention_record, dismissalRecord: r.dismissal_record, drugRecord: r.drug_record,
            familyHistory: r.family_history, creditIssue: r.credit_issue,
            companyUnderstanding: r.company_understanding, trafficSituation: r.traffic_situation,
            hobby: r.hobby, currentStatus: r.current_status, remark: r.remark,
            emergencyContact: r.emergency_contact, emergencyContactPhone: r.emergency_contact_phone,
            hiredOn: r.hired_on, leftOn: r.left_on,
            posName, orgName, orgCompany,
        };
    });
    let data = data0;
    if (colSpecs.length) {
        data = data.filter((row) => colSpecs.every(sp => {
            const text = String(row[sp.key] ?? '');
            return opHit(text, sp.op || 'contains', sp.value || '');
        }));
    }
    const total = data.length;
    data = data.slice((page - 1) * size, page * size);
    ok(res, data, { asOf: date, total, page, size });
}));
function companyOf(longCode, level) {
    if (!longCode)
        return null;
    const self = db.prepare(`SELECT name, hierarchy_level FROM org_unit WHERE long_code = ? AND effective_to = ?`).get(longCode, OPEN_END);
    if (!self)
        return null;
    if (self.hierarchy_level <= 2)
        return self.name;
    const parts = longCode.split('/');
    for (let i = parts.length - 2; i >= 1; i--) {
        const anc = db.prepare(`SELECT name, hierarchy_level FROM org_unit WHERE long_code = ? AND effective_to = ?`).get(parts.slice(0, i + 1).join('/'), OPEN_END);
        if (anc && anc.hierarchy_level <= 2)
            return anc.name;
    }
    return null;
}
/* ---------- 详情 ---------- */
empRouter.get('/employees/:headId', wrap((req, res) => {
    const { headId } = req.params;
    const r = openSeg(headId);
    if (!r)
        return fail404(res);
    const head = db.prepare(`SELECT code FROM employee_head WHERE id = ?`).get(headId);
    const rel = r.relation_code ? relState.get(r.relation_code) : undefined;
    const mem = primaryMember(headId, today());
    const members = db.prepare(`SELECT * FROM position_member WHERE employee_head_id = ? ORDER BY start_date`).all(headId).map(m => {
        const pos = db.prepare(`SELECT p.name, h.code AS posCode, h.org_unit_head_id FROM position p JOIN position_head h ON h.id = p.head_id WHERE p.head_id = ? AND p.effective_to = ?`)
            .get(m.position_head_id, OPEN_END);
        const org = pos?.org_unit_head_id ? db.prepare(`SELECT name FROM org_unit WHERE head_id = ? AND effective_to = ?`).get(pos.org_unit_head_id, OPEN_END) : undefined;
        return {
            id: m.id, startDate: m.start_date, endDate: m.end_date === OPEN_END ? null : m.end_date,
            position: pos ? `${pos.posCode} ${pos.name}`.trim() : null, dept: org?.name ?? null,
            isPrimary: !!m.is_primary, assignmentType: m.assignment_type,
            positionType: m.assignment_type === 1 ? '主职任职' : '兼职任职',
            remark: m.remark,
        };
    });
    const segs = db.prepare(`SELECT effective_from, effective_to FROM employee WHERE head_id = ? ORDER BY seq_no`).all(headId);
    const firstFrom = segs[0]?.effective_from ?? r.hired_on ?? null;
    const workAge = {
        socialYears: r.work_start_date ? yearsBetween(r.work_start_date, today()) : null,
        socialAdj: r.social_work_years_adj,
        firstGroupDate: firstFrom,
        currentGroupDate: r.effective_from,
        groupYears: yearsBetween(firstFrom, today()),
        groupAdj: r.group_years_adj,
    };
    const inBlack = !!db.prepare(`SELECT 1 FROM blacklist WHERE employee_head_id = ?`).get(headId);
    ok(res, {
        headId: r.head_id, code: head.code, name: r.name, enName: r.en_name,
        gender: genderText(r.gender), hiredOn: r.hired_on, leftOn: r.left_on,
        age: r.birth_date ? Math.floor((Date.now() - new Date(r.birth_date).getTime()) / 31557600000) : null,
        birthDate: r.birth_date, mobile: r.mobile, email: r.email,
        serviceState: r.service_state, lifecycleStatus: r.lifecycle_status,
        serviceStateName: r.service_state === 1 ? '在职' : r.service_state === 2 ? '离职' : r.service_state === 3 ? '退休' : String(r.service_state),
        lifecycleStatusName: r.lifecycle_status === 1 ? '在职' : r.lifecycle_status === 2 ? '离职' : r.lifecycle_status === 3 ? '退休' : String(r.lifecycle_status),
        nativePlace: r.native_place, residencePlace: r.residence_place, address: r.address,
        bloodType: r.blood_type, height: r.height, weight: null,
        idCardMasked: maskId(r.id_card_no), idCardNo: r.id_card_no,
        ethnicityId: r.ethnicity_id, ethnicityName: r.ethnicity_id ? dictName.get(r.ethnicity_id) ?? null : null,
        politicalStatusId: r.political_status_id, politicalStatusName: r.political_status_id ? dictName.get(r.political_status_id) ?? null : null,
        maritalStatusId: r.marital_status_id, maritalStatusName: r.marital_status_id ? dictName.get(r.marital_status_id) ?? null : null,
        nationalityId: r.nationality_id, nationalityName: r.nationality_id ? dictName.get(r.nationality_id) ?? null : null,
        highestEducationId: r.highest_education_id, highestEducationName: r.highest_education_id ? dictName.get(r.highest_education_id) ?? null : null,
        highestDegreeId: r.highest_degree_id, highestDegreeName: r.highest_degree_id ? dictName.get(r.highest_degree_id) ?? null : null,
        healthId: r.health_id, healthName: r.health_id ? dictName.get(r.health_id) ?? null : null,
        foreignLang: r.foreign_lang, passportNo: r.passport_no,
        idCardAddress: r.id_card_address, idCardValidFrom: r.id_card_valid_from, idCardValidTo: r.id_card_valid_to,
        idCardLongTerm: r.id_card_long_term, idCardIssuer: r.id_card_issuer,
        householdTypeId: r.household_type_id, householdType: r.household_type_id ? dictName.get(r.household_type_id) ?? null : null,
        vision: null, formalTitle: r.formal_title, workKindType: r.work_kind_type, workKindCategory: r.work_kind_category,
        hireSource: r.hire_source_id, hireSourceName: r.hire_source_id ? dictName.get(r.hire_source_id) ?? null : null,
        workPlace: r.work_place, computerSkill: r.computer_skill,
        probationMonths: r.probation_months, expectRegularDate: r.expect_regular_date, actualRegularDate: r.actual_regular_date,
        rehireDate: r.rehire_date, workStartDate: r.work_start_date, recruiter: r.recruiter,
        criminalRecord: r.criminal_record, nonCompete: r.non_compete, secrecy: r.secrecy,
        isStp: r.is_stp, isDorm: r.is_dorm, internDormUntil: r.intern_dorm_until,
        remark: r.remark, emergencyContact: r.emergency_contact, emergencyContactPhone: r.emergency_contact_phone,
        detentionRecord: r.detention_record, dismissalRecord: r.dismissal_record, drugRecord: r.drug_record,
        familyHistory: r.family_history, creditIssue: r.credit_issue,
        companyUnderstanding: r.company_understanding, trafficSituation: r.traffic_situation,
        hobby: r.hobby, currentStatus: r.current_status, employeeType: r.employee_type,
        relationState: rel?.name ?? null, relationStateCode: r.relation_code,
        relationType: rel?.typeName ?? null, categoryText: categoryTextOf(rel?.category ?? null),
        againstEst: r.against_est,
        period: { from: r.effective_from, to: r.effective_to === OPEN_END ? null : r.effective_to },
        members, inBlacklist: inBlack,
        workAge,
    });
}));
function fail404(res) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: '员工不存在', traceId: `local-${Date.now()}` } });
}
/* ---------- 建档 ---------- */
empRouter.post('/employees', wrap((req, res) => {
    const b = req.body;
    const name = (b.name || '').trim();
    if (!name)
        throw new BizError('VALIDATION_FAILED', '姓名必填');
    const str = (k) => { const v = b[k]; return typeof v === 'string' && v.trim() ? v.trim() : null; };
    const idCard = str('idCardNo');
    if (idCard) {
        const dup = db.prepare(`SELECT h.code FROM employee e JOIN employee_head h ON h.id = e.head_id WHERE e.id_card_no = ? AND e.effective_to = ?`).get(idCard, OPEN_END);
        if (dup)
            throw new BizError('CONFLICT', `证件号已被员工 ${dup.code} 使用`);
    }
    const mobile = str('mobile');
    if (mobile) {
        const dup = db.prepare(`SELECT h.code FROM employee e JOIN employee_head h ON h.id = e.head_id WHERE e.mobile = ? AND e.effective_to = ?`).get(mobile, OPEN_END);
        if (dup)
            throw new BizError('CONFLICT', `手机号已被员工 ${dup.code} 使用`);
    }
    const headId = uuid();
    const segId = uuid();
    const now = new Date().toISOString();
    const code = (str('code') || empCodeNext());
    const positionId = str('positionId');
    let pos;
    if (positionId) {
        pos = db.prepare(`SELECT h.id, h.org_unit_head_id FROM position_head h WHERE h.id = ? AND h.is_deleted = 0`).get(positionId);
        if (!pos)
            throw new BizError('CONFLICT', '入职职位不存在');
    }
    db.exec('BEGIN');
    try {
        if (db.prepare(`SELECT 1 FROM employee_head WHERE code = ?`).get(code))
            throw new BizError('CONFLICT', `员工编码 ${code} 已存在`);
        const hiredOn = str('hiredOn') || today();
        db.prepare(`INSERT INTO employee_head (id, code, is_deleted, current_version_id, created_at) VALUES (?,?,'0',?,?)`)
            .run(headId, code, segId, now);
        db.prepare(`INSERT INTO employee (id, head_id, seq_no, name, en_name, gender, birth_date, id_card_no, id_card_address,
      id_card_valid_from, id_card_valid_to, id_card_long_term, id_card_issuer, passport_no, mobile, email,
      native_place, residence_place, address, household_type_id, ethnicity_id, political_status_id, marital_status_id,
      nationality_id, highest_education_id, highest_degree_id, health_id, foreign_lang, blood_type, height,
      service_state, lifecycle_status, relation_code, hired_on, rehire_date, left_on, work_start_date,
      probation_months, expect_regular_date, actual_regular_date, formal_title, work_kind_type, work_kind_category,
      hire_source_id, work_place, computer_skill, recruiter, criminal_record, non_compete, secrecy, is_stp, is_dorm,
      intern_dorm_until, detention_record, dismissal_record, drug_record, family_history, credit_issue,
      company_understanding, traffic_situation, hobby, current_status, remark, emergency_contact, emergency_contact_phone,
      employee_type, against_est, effective_from, effective_to, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
            .run(segId, headId, 1, name, str('enName'), b.gender === '男' ? 1 : b.gender === '女' ? 2 : b.gender === 1 ? 1 : b.gender === 2 ? 2 : null, str('birthDate'), idCard, str('idCardAddress'), str('idCardValidFrom'), str('idCardValidTo'), b.idCardLongTerm ? 1 : 0, str('idCardIssuer'), str('passportNo'), mobile, str('email'), str('nativePlace'), str('residencePlace'), str('address'), str('householdTypeId'), str('ethnicityId'), str('politicalStatusId'), str('maritalStatusId'), str('nationalityId'), str('highestEducationId'), str('highestDegreeId'), str('healthId'), str('foreignLang'), str('bloodType'), b.height ? Number(b.height) : null, 1, 1, str('relationCode') || '001', hiredOn, str('rehireDate'), null, str('workStartDate'), b.probationMonths ? Number(b.probationMonths) : null, str('expectRegularDate'), str('actualRegularDate'), str('formalTitle'), str('workKindType'), str('workKindCategory'), str('hireSourceId'), str('workPlace'), str('computerSkill'), str('recruiter'), str('criminalRecord'), str('nonCompete'), str('secrecy'), b.isStp ? 1 : 0, b.isDorm ? 1 : 0, str('internDormUntil'), str('detentionRecord'), str('dismissalRecord'), str('drugRecord'), str('familyHistory'), str('creditIssue'), str('companyUnderstanding'), str('trafficSituation'), str('hobby'), str('currentStatus'), str('remark'), str('emergencyContact'), str('emergencyContactPhone'), str('employeeType'), b.againstEst ? 1 : 0, hiredOn, OPEN_END, now);
        db.prepare(`UPDATE employee_head SET current_version_id = ? WHERE id = ?`).run(segId, headId);
        /* 主任职行(可选:带 positionId 时) */
        if (pos) {
            db.prepare(`INSERT INTO position_member (id, position_head_id, employee_head_id, org_unit_head_id, is_primary, assignment_type, start_date, end_date, created_at)
                VALUES (?,?,?,?,1,1,?,?,?)`)
                .run(uuid(), pos.id, headId, pos.org_unit_head_id, hiredOn, OPEN_END, now);
        }
        db.exec('COMMIT');
    }
    catch (e) {
        db.exec('ROLLBACK');
        throw e;
    }
    ok(res, { headId, code, name });
}));
/* ---------- 更新(开放段直改,个人版口径:信息修改不走单据) ---------- */
const EDITABLE = ['name', 'enName', 'birthDate', 'idCardNo', 'idCardAddress', 'idCardValidFrom', 'idCardValidTo',
    'idCardIssuer', 'passportNo', 'mobile', 'email', 'nativePlace', 'residencePlace', 'address',
    'householdTypeId', 'ethnicityId', 'politicalStatusId', 'maritalStatusId', 'nationalityId',
    'highestEducationId', 'highestDegreeId', 'healthId', 'foreignLang', 'bloodType', 'formalTitle',
    'workKindType', 'workKindCategory', 'workPlace', 'computerSkill', 'recruiter', 'criminalRecord',
    'nonCompete', 'secrecy', 'internDormUntil', 'detentionRecord', 'dismissalRecord', 'drugRecord',
    'familyHistory', 'creditIssue', 'companyUnderstanding', 'trafficSituation', 'hobby', 'currentStatus',
    'remark', 'emergencyContact', 'emergencyContactPhone', 'workStartDate', 'expectRegularDate',
    'actualRegularDate', 'employeeType'];
const COLMAP = Object.fromEntries(EDITABLE.map(k => [k, k.replace(/[A-Z]/g, c => '_' + c.toLowerCase())]));
empRouter.put('/employees/:headId', wrap((req, res) => {
    const { headId } = req.params;
    const r = openSeg(headId);
    if (!r)
        return fail404(res);
    const b = req.body;
    const sets = [];
    const args = [];
    for (const k of EDITABLE) {
        if (k in b) {
            sets.push(`${COLMAP[k]} = ?`);
            args.push(typeof b[k] === 'string' ? (b[k].trim() || null) : String(b[k]));
        }
    }
    if (!sets.length) {
        ok(res, { data: true });
        return;
    }
    args.push(r.id);
    db.prepare(`UPDATE employee SET ${sets.join(', ')} WHERE id = ?`).run(...args);
    db.prepare(`UPDATE employee_head SET updated_at = ? WHERE id = ?`).run(new Date().toISOString(), headId);
    ok(res, { data: true });
}));
/* PUT /employees/:headId/fields — 档案编辑态字段保存(P144:字段更新+write_journal 修改记录) */
const PROFILE_FIELDS = {
    name: 'name', enName: 'en_name', birthDate: 'birth_date', idCardNo: 'id_card_no', idCardAddress: 'id_card_address',
    idCardValidFrom: 'id_card_valid_from', idCardValidTo: 'id_card_valid_to', idCardIssuer: 'id_card_issuer',
    passportNo: 'passport_no', nativePlace: 'native_place', residencePlace: 'residence_place', address: 'address',
    mobile: 'mobile', email: 'email', householdTypeId: 'household_type_id', ethnicityId: 'ethnicity_id',
    politicalStatusId: 'political_status_id', maritalStatusId: 'marital_status_id', nationalityId: 'nationality_id',
    highestEducationId: 'highest_education_id', highestDegreeId: 'highest_degree_id', healthId: 'health_id',
    foreignLang: 'foreign_lang', bloodType: 'blood_type', height: 'height', weight: 'weight',
    formalTitle: 'formal_title', workKindType: 'work_kind_type', workKindCategory: 'work_kind_category',
    hireSourceId: 'hire_source_id', workPlace: 'work_place', computerSkill: 'computer_skill', recruiter: 'recruiter',
    remark: 'remark', emergencyContact: 'emergency_contact', emergencyContactPhone: 'emergency_contact_phone',
    detentionRecord: 'detention_record', dismissalRecord: 'dismissal_record', drugRecord: 'drug_record',
    familyHistory: 'family_history', creditIssue: 'credit_issue', companyUnderstanding: 'company_understanding',
    trafficSituation: 'traffic_situation', hobby: 'hobby', currentStatus: 'current_status',
    probationMonths: 'probation_months', expectedRegularDate: 'expected_regular_date', gender: 'gender',
    socialWorkYearsAdj: 'social_work_years_adj', groupYearsAdj: 'group_years_adj',
};
const PROFILE_NUM_KEYS = new Set(['bloodType', 'height', 'weight', 'probationMonths', 'gender', 'socialWorkYearsAdj', 'groupYearsAdj']);
empRouter.put('/employees/:headId/fields', wrap((req, res) => {
    const { headId } = req.params;
    const r = openSeg(headId);
    if (!r)
        return fail404(res);
    const b = req.body;
    const beforeJson = JSON.stringify(r);
    const sets = [];
    const args = [];
    for (const [api, col] of Object.entries(PROFILE_FIELDS)) {
        if (!(api in b))
            continue;
        const v = b[api];
        if (v === undefined || v === null || v === '') {
            sets.push(`${col} = ?`);
            args.push(null);
            continue;
        }
        if (PROFILE_NUM_KEYS.has(api)) {
            const n = Number(v);
            if (Number.isNaN(n))
                throw new BizError('VALIDATION_FAILED', `${api} 须为数字`);
            sets.push(`${col} = ?`);
            args.push(n);
        }
        else {
            sets.push(`${col} = ?`);
            args.push(String(v).trim() || null);
        }
    }
    if ('code' in b) {
        const nc = String(b.code).trim();
        if (nc) {
            if (db.prepare(`SELECT 1 FROM employee_head WHERE code = ? AND id != ?`).get(nc, headId))
                throw new BizError('CONFLICT', `员工编码 ${nc} 已存在`);
            db.prepare(`UPDATE employee_head SET code = ?, updated_at = ? WHERE id = ?`).run(nc, new Date().toISOString(), headId);
        }
    }
    const journalId = uuid();
    if (sets.length) {
        args.push(r.id);
        db.prepare(`UPDATE employee SET ${sets.join(', ')} WHERE id = ?`).run(...args);
        db.prepare(`UPDATE employee_head SET updated_at = ? WHERE id = ?`).run(new Date().toISOString(), headId);
        db.prepare(`INSERT INTO write_journal (id, table_name, key_column, key_value, operation, bill_fid, before_json, after_json, created_at)
                VALUES (?,?,?,?,?,?,?,?,?)`)
            .run(journalId, 'employee', 'id', r.id, 'update', 'PROFILE-EDIT-' + headId, beforeJson, JSON.stringify({ ...r, ...Object.fromEntries(Object.entries(PROFILE_FIELDS).filter(([api]) => api in b).map(([api, col]) => [col, b[api]])) }), new Date().toISOString());
    }
    ok(res, { headId, updated: sets.length, journalId: sets.length ? journalId : null });
}));
/* ---------- 工龄司龄调整 ---------- */
empRouter.put('/employees/:headId/workage', wrap((req, res) => {
    const { headId } = req.params;
    const r = openSeg(headId);
    if (!r)
        return fail404(res);
    const { socialAdj, groupAdj } = req.body;
    db.prepare(`UPDATE employee SET social_work_years_adj = ?, group_years_adj = ? WHERE id = ?`)
        .run(socialAdj ?? null, groupAdj ?? null, r.id);
    ok(res, { data: true });
}));
/* ============ 花名册导出(12 sheet 数据源,FE 组装 XLSX) ============ */
const dname = (id) => (id ? dictName.get(id) ?? null : null);
empRouter.post('/employees/export-bulk', wrap((req, res) => {
    const { headIds } = req.body;
    if (!headIds?.length)
        throw new BizError('VALIDATION_FAILED', 'headIds 必填');
    const ph = headIds.map(() => '?').join(',');
    const heads = db.prepare(`SELECT id, code FROM employee_head WHERE id IN (${ph})`).all(...headIds);
    const codeByHead = new Map(heads.map(h => [h.id, h.code]));
    const segs = db.prepare(`SELECT * FROM employee WHERE head_id IN (${ph}) AND effective_to = ?`).all(...headIds, OPEN_END);
    const basic = segs.map(r => ({
        code: codeByHead.get(r.head_id), name: r.name, enName: r.en_name,
        idCardNo: r.id_card_no, gender: r.gender, birthDate: r.birth_date,
        mobile: r.mobile, email: r.email, nativePlace: r.native_place,
        residencePlace: r.residence_place, address: r.address, passportNo: r.passport_no,
        idCardAddress: r.id_card_address, idCardIssuer: r.id_card_issuer,
        idCardLongTerm: r.id_card_long_term, idCardValidFrom: r.id_card_valid_from, idCardValidTo: r.id_card_valid_to,
        householdTypeId: dname(r.household_type_id), folk: dname(r.ethnicity_id), wed: dname(r.marital_status_id),
        political: dname(r.political_status_id), nationality: dname(r.nationality_id), health: dname(r.health_id),
        vision: null, height: r.height, weight: null, bloodType: r.blood_type,
        formalTitle: r.formal_title, workKindType: r.work_kind_type, workKindCategory: r.work_kind_category,
        hireSource: dname(r.hire_source_id), workPlace: r.work_place, foreignLang: r.foreign_lang,
        computerSkill: r.computer_skill, probationMonths: r.probation_months,
        expectRegularDate: r.expect_regular_date, actualRegularDate: r.actual_regular_date,
        workStartDate: r.work_start_date, recruiter: r.recruiter,
        criminalRecord: r.criminal_record, nonCompete: r.non_compete, secrecy: r.secrecy,
        isStp: r.is_stp, isDorm: r.is_dorm, internDormUntil: r.intern_dorm_until,
        detentionRecord: r.detention_record, dismissalRecord: r.dismissal_record, drugRecord: r.drug_record,
        familyHistory: r.family_history, creditIssue: r.credit_issue,
        companyUnderstanding: r.company_understanding, trafficSituation: r.traffic_situation,
        hobby: r.hobby, currentStatus: r.current_status, remark: r.remark,
        emergencyContact: r.emergency_contact, emergencyContactPhone: r.emergency_contact_phone,
    }));
    const edu = db.prepare(`SELECT * FROM emp_education WHERE employee_head_id IN (${ph}) ORDER BY from_date`).all(...headIds).map(r => ({
        code: codeByHead.get(r.employee_head_id), fromDate: r.from_date, toDate: r.to_date,
        schoolName: r.school_name, major: r.major_name, eduType: dname(r.edu_type_eas_id),
        degree: dname(r.degree_eas_id), eduMode: r.edu_mode, remark: r.remark,
    }));
    const work = db.prepare(`SELECT * FROM emp_work WHERE employee_head_id IN (${ph}) ORDER BY from_date`).all(...headIds).map(r => ({
        code: codeByHead.get(r.employee_head_id), fromDate: r.from_date, toDate: r.to_date,
        unitName: r.unit_name, department: r.department, positionName: r.position_name, remark: r.remark,
    }));
    const family = db.prepare(`SELECT * FROM emp_family WHERE employee_head_id IN (${ph})`).all(...headIds).map(r => ({
        code: codeByHead.get(r.employee_head_id), name: r.name, relation: dname(r.relation_eas_id),
        birthDate: r.birth_date, workUnit: r.work_unit, phone: r.phone, post: r.post, remark: r.remark,
    }));
    const posts = db.prepare(`SELECT * FROM position_member WHERE employee_head_id IN (${ph}) AND is_primary = 1 ORDER BY start_date`).all(...headIds).map(r => {
        const pos = db.prepare(`SELECT h.code AS pcode, p.name AS pname, h.org_unit_head_id FROM position p JOIN position_head h ON h.id = p.head_id WHERE p.head_id = ? AND p.effective_to = ?`).get(r.position_head_id, OPEN_END);
        const org = pos?.org_unit_head_id ? db.prepare(`SELECT name FROM org_unit WHERE head_id = ? AND effective_to = ?`).get(pos.org_unit_head_id, OPEN_END) : undefined;
        return {
            code: codeByHead.get(r.employee_head_id), posCode: pos?.pcode ?? null, posName: pos?.pname ?? null,
            orgName: org?.name ?? null, primary: r.is_primary ? '是' : '否',
            assignmentType: r.assignment_type === 1 ? '主职任职' : r.assignment_type === 2 ? '兼职任职' : '借调任职',
            startDate: r.start_date, endDate: r.end_date >= OPEN_END ? null : r.end_date,
        };
    });
    /* 职等职级:GA/返聘单分录(M3 口径,按生效日排序闭合) */
    const gradeBills = db.prepare(`SELECT * FROM bill WHERE bill_type IN ('GradeAdjust','Reinvite') AND status = 4 AND employee_head_id IN (${ph}) ORDER BY plan_effective_date`).all(...headIds);
    const grades = [];
    const perHead = {};
    for (const b of gradeBills) {
        const code = codeByHead.get(b.employee_head_id);
        if (!code)
            continue;
        const lines = db.prepare(`SELECT field_ref, after_text FROM bill_line WHERE bill_id = ?`).all(b.id);
        const lo = (ref) => lines.find(l => l.field_ref === ref)?.after_text ?? null;
        (perHead[code] ??= []).push({
            start: String(b.plan_effective_date),
            grade: b.bill_type === 'Reinvite' ? lo('ReinviteGrade') : lo('Grade'),
            level: b.bill_type === 'Reinvite' ? lo('ReinviteLevel') : lo('Level'),
            reason: b.bill_type === 'Reinvite' ? '返聘' : lo('Remark') ?? '职级调整',
            remark: b.bill_type === 'Reinvite' ? b.remark : lo('Remark'),
        });
    }
    for (const [code, items] of Object.entries(perHead)) {
        items.sort((a, b) => a.start.localeCompare(b.start));
        items.forEach((it, i) => grades.push({
            code, startDate: it.start,
            endDate: i + 1 < items.length ? shiftDate(items[i + 1].start, -1) : null,
            grade: it.grade, level: it.level, changeReason: it.reason, company: null, remark: it.remark,
        }));
    }
    const bank = db.prepare(`SELECT * FROM emp_bank WHERE employee_head_id IN (${ph})`).all(...headIds).map(r => ({
        code: codeByHead.get(r.employee_head_id), bankName: r.bank_name, cardNo: r.card_no, branchName: r.branch_name, remark: r.remark,
    }));
    const cert = db.prepare(`SELECT * FROM emp_certificate WHERE employee_head_id IN (${ph})`).all(...headIds).map(r => ({
        code: codeByHead.get(r.employee_head_id), certName: r.cert_name, certNo: r.cert_no, type: null,
        issuedOn: r.issued_on, expiresOn: r.expires_on, issuingAuthority: r.issuing_authority,
    }));
    const exam = db.prepare(`SELECT * FROM emp_exam WHERE employee_head_id IN (${ph})`).all(...headIds).map(r => ({
        code: codeByHead.get(r.employee_head_id), examDate: r.exam_date, hospital: r.hospital, result: r.result, remark: r.remark,
    }));
    const rp = db.prepare(`SELECT * FROM emp_reward WHERE employee_head_id IN (${ph})`).all(...headIds).map(r => ({
        code: codeByHead.get(r.employee_head_id), kind: r.kind === 1 ? '奖励' : '惩罚', rDate: r.r_date,
        reason: r.reason, approvedBy: r.approved_by, remark: r.remark,
    }));
    const training = db.prepare(`SELECT * FROM emp_training WHERE employee_head_id IN (${ph})`).all(...headIds).map(r => ({
        code: codeByHead.get(r.employee_head_id), fromDate: r.from_date, toDate: r.to_date,
        trainingName: r.training_name, organization: r.organization, result: r.result, remark: r.remark,
    }));
    const skill = db.prepare(`SELECT * FROM emp_skill WHERE employee_head_id IN (${ph})`).all(...headIds).map(r => ({
        code: codeByHead.get(r.employee_head_id), skillName: r.skill_name, level: r.level, remark: r.remark,
    }));
    ok(res, { basic, edu, work, family, posts, grades, bank, cert, exam, rp, training, skill });
}));
/* ============ 员工照片(GET/POST/DELETE,存 attachment 体系) ============ */
empRouter.get('/employees/:headId/photo', wrap((req, res) => {
    const r = db.prepare(`SELECT * FROM attachment WHERE biz_type = 'photo' AND biz_id = ? ORDER BY created_at DESC LIMIT 1`).get(String(req.params.headId));
    if (!r) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: '无照片' } });
        return;
    }
    const file = path.join(ATT_DIR, String(r.stored_name));
    if (!fs.existsSync(file)) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: '无照片' } });
        return;
    }
    res.setHeader('Content-Type', String(r.content_type || 'image/jpeg'));
    fs.createReadStream(file).pipe(res);
}));
empRouter.post('/employees/:headId/photo', wrap((req, res) => {
    const headId = String(req.params.headId);
    if (!db.prepare(`SELECT 1 FROM employee_head WHERE id = ?`).get(headId))
        return fail404(res);
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
        try {
            const data = Buffer.concat(chunks);
            if (!data.length)
                throw new BizError('VALIDATION_FAILED', '照片内容为空');
            const ct = String(req.headers['content-type'] || 'image/jpeg');
            if (!ct.startsWith('image/'))
                throw new BizError('VALIDATION_FAILED', '仅支持图片文件');
            const stored = uuid() + '.jpg';
            fs.writeFileSync(path.join(ATT_DIR, stored), data);
            /* 覆盖旧照片 */
            const old = db.prepare(`SELECT id, stored_name FROM attachment WHERE biz_type = 'photo' AND biz_id = ?`).all(headId);
            for (const o of old) {
                const f = path.join(ATT_DIR, o.stored_name);
                if (fs.existsSync(f))
                    fs.unlinkSync(f);
                db.prepare(`DELETE FROM attachment WHERE id = ?`).run(o.id);
            }
            db.prepare(`INSERT INTO attachment (id, biz_type, biz_id, file_name, content_type, size_bytes, stored_name, created_at)
                  VALUES (?,?,?,?,?,?,?,?)`)
                .run(uuid(), 'photo', headId, 'avatar.jpg', ct, data.length, stored, new Date().toISOString());
            ok(res, { saved: true });
        }
        catch (e) {
            res.status(400).json({ error: { code: 'VALIDATION_FAILED', message: e.message, traceId: `local-${Date.now()}` } });
        }
    });
}));
empRouter.delete('/employees/:headId/photo', wrap((req, res) => {
    const headId = String(req.params.headId);
    const old = db.prepare(`SELECT id, stored_name FROM attachment WHERE biz_type = 'photo' AND biz_id = ?`).all(headId);
    for (const o of old) {
        const f = path.join(ATT_DIR, o.stored_name);
        if (fs.existsSync(f))
            fs.unlinkSync(f);
    }
    db.prepare(`DELETE FROM attachment WHERE biz_type = 'photo' AND biz_id = ?`).run(headId);
    ok(res, { deleted: true });
}));
