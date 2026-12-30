import { Router } from 'express';
import { db, uuid, ok, BizError, wrap, OPEN_END } from '../db.js';
import fs from 'node:fs';
import path from 'node:path';
import { listFor, saveUpload, ATT_DIR } from './attachments.js';
export const infosetsRouter = Router();
/* 字段映射:api 字段 → 列 */
const KINDS = {
    education: {
        table: 'emp_education', required: 'schoolName', order: 'sort, from_date',
        map: { fromDate: 'from_date', toDate: 'to_date', schoolName: 'school_name', majorName: 'major_name', eduTypeEasId: 'edu_type_eas_id', degreeEasId: 'degree_eas_id', eduMode: 'edu_mode', isHighest: 'is_highest', sortOrder: 'sort', remark: 'remark' },
    },
    work: {
        table: 'emp_work', required: 'unitName', order: 'from_date',
        map: { fromDate: 'from_date', toDate: 'to_date', unitName: 'unit_name', department: 'department', positionName: 'position_name', remark: 'remark' },
    },
    certificates: {
        table: 'emp_certificate', required: 'certName', order: 'issued_on',
        map: { certName: 'cert_name', certNo: 'cert_no', issuedOn: 'issued_on', expiresOn: 'expires_on', issuingAuthority: 'issuing_authority', remark: 'remark' },
    },
    bankinfos: {
        table: 'emp_bank', required: 'bankName', order: 'created_at',
        map: { bankName: 'bank_name', cardNo: 'card_no', branchName: 'branch_name', remark: 'remark' },
    },
    family: {
        table: 'emp_family', required: 'name', order: 'created_at',
        map: { name: 'name', relationEasId: 'relation_eas_id', birthDate: 'birth_date', workUnit: 'work_unit', post: 'post', phone: 'phone', isContactPerson: 'is_contact_person', remark: 'remark' },
    },
    exams: {
        table: 'emp_exam', required: 'examDate', order: 'exam_date',
        map: { examDate: 'exam_date', hospital: 'hospital', result: 'result', remark: 'remark' },
    },
    rewards: {
        table: 'emp_reward', required: 'kind', order: 'r_date',
        map: { kind: 'kind', rDate: 'r_date', reason: 'reason', approvedBy: 'approved_by', remark: 'remark' },
    },
    trainings: {
        table: 'emp_training', required: 'trainingName', order: 'from_date',
        map: { trainingName: 'training_name', organization: 'organization', result: 'result', fromDate: 'from_date', toDate: 'to_date', remark: 'remark' },
    },
    skills: {
        table: 'emp_skill', required: 'skillName', order: 'created_at',
        map: { skillName: 'skill_name', level: 'level', remark: 'remark' },
    },
};
const dictName = new Map(db.prepare(`SELECT id, name FROM dict_item`).all().map(r => [r.id, r.name]));
const maskNo = (v) => {
    if (!v)
        return null;
    const s = String(v);
    return s.length <= 4 ? '****' : s.slice(0, Math.max(0, s.length - 4)).replace(/./g, '*') + s.slice(-4);
};
function rowShape(kind, r) {
    const base = { id: r.id };
    const m = KINDS[kind].map;
    for (const [api, col] of Object.entries(m)) {
        let v = r[col] ?? null;
        if (kind === 'education' && api === 'eduTypeName') {
            base[api] = r.edu_type_eas_id ? dictName.get(r.edu_type_eas_id) ?? null : null;
            continue;
        }
        if (kind === 'education' && api === 'degreeName') {
            base[api] = r.degree_eas_id ? dictName.get(r.degree_eas_id) ?? null : null;
            continue;
        }
        if (kind === 'certificates' && api === 'certNoMasked') {
            base[api] = maskNo(r.cert_no);
            continue;
        }
        if (kind === 'certificates' && api === 'certNo') {
            base[api] = r.cert_no;
            continue;
        }
        if (kind === 'certificates' && api === 'typeName') {
            base[api] = r.cert_name ? null : null;
            continue;
        }
        if (kind === 'family' && api === 'relationName') {
            base[api] = r.relation_eas_id ? dictName.get(r.relation_eas_id) ?? null : null;
            continue;
        }
        if (kind === 'family' && api === 'isContactPerson') {
            base[api] = !!r.is_contact_person;
            continue;
        }
        if (kind === 'exams' && api === 'examDate') {
            base[api] = v ?? '';
            continue;
        }
        if (api === 'isHighest') {
            base[api] = !!r.is_highest;
            continue;
        }
        if (typeof v === 'number')
            v = v;
        base[api] = v;
    }
    if (kind === 'education') {
        base.majorEasId = r.major_name ?? null;
        base.eduMode = r.edu_mode ?? null;
    }
    return base;
}
const findKind = (kind) => KINDS[kind] ?? null;
/* GET 列表 */
infosetsRouter.get('/attachments', wrap((req, res) => {
    const rowId = String(req.query.rowId || '');
    ok(res, listFor('infoset', rowId));
}));
infosetsRouter.post('/attachments', wrap((req, res) => {
    const rowId = String(req.query.rowId || '');
    saveUpload(req, res, 'infoset', rowId);
}));
infosetsRouter.delete('/attachments/:attId', wrap((req, res) => {
    db.prepare(`DELETE FROM attachment WHERE id = ?`).run(req.params.attId);
    ok(res, { deleted: true });
}));
infosetsRouter.get('/attachments/:attId/content', wrap((req, res) => {
    const r0 = db.prepare(`SELECT * FROM attachment WHERE id = ?`).get(req.params.attId);
    if (!r0) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: '附件不存在' } });
        return;
    }
    const file = path.join(ATT_DIR, String(r0.stored_name));
    if (!fs.existsSync(file)) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: '附件文件缺失' } });
        return;
    }
    res.setHeader('Content-Type', String(r0.content_type || 'application/octet-stream'));
    fs.createReadStream(file).pipe(res);
}));
infosetsRouter.get('/:kind', wrap((req, res) => {
    const kind = req.params.kind;
    const cfg = findKind(kind);
    if (!cfg || kind === 'attachments')
        return fail404(res);
    const headId = String(req.query.employeeHeadId || '');
    if (!headId)
        throw new BizError('VALIDATION_FAILED', 'employeeHeadId 必填');
    const rows = db.prepare(`SELECT * FROM ${cfg.table} WHERE employee_head_id = ? ORDER BY ${cfg.order}`).all(headId);
    ok(res, rows.map(r => rowShape(kind, r)));
}));
/* POST 新增 */
infosetsRouter.post('/:kind', wrap((req, res) => {
    const kind = req.params.kind;
    const cfg = findKind(kind);
    if (!cfg)
        return fail404(res);
    const b = req.body;
    const headId = String(b.employeeHeadId || '');
    if (!headId)
        throw new BizError('VALIDATION_FAILED', 'employeeHeadId 必填');
    const val = (api) => {
        const v = b[api];
        if (v === undefined || v === null || v === '')
            return null;
        return typeof v === 'number' ? v : String(v);
    };
    if (!val(cfg.required))
        throw new BizError('VALIDATION_FAILED', '必填项缺失');
    const pairs = Object.entries(cfg.map);
    const cols = pairs.map(([, col]) => col);
    const args = pairs.map(([api]) => val(api));
    const ph = cols.map(() => '?').join(', ');
    const rowId = uuid();
    db.prepare(`INSERT INTO ${cfg.table} (id, employee_head_id, ${cols.join(', ')}, created_at) VALUES (?, ?, ${ph}, ?)`)
        .run(rowId, headId, ...args, new Date().toISOString());
    ok(res, { id: rowId, message: '已保存' });
}));
/* PUT 修改 */
infosetsRouter.put('/:kind/:id', wrap((req, res) => {
    const kind = req.params.kind;
    const cfg = findKind(kind);
    if (!cfg)
        return fail404(res);
    const rowId = req.params.id;
    const row = db.prepare(`SELECT * FROM ${cfg.table} WHERE id = ?`).get(rowId);
    if (!row)
        throw new BizError('CONFLICT', '记录不存在');
    const b = req.body;
    const sets = [];
    const args = [];
    for (const [api, col] of Object.entries(cfg.map)) {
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
        args.push(rowId);
        db.prepare(`UPDATE ${cfg.table} SET ${sets.join(', ')} WHERE id = ?`).run(...args);
    }
    ok(res, { message: '已保存' });
}));
/* DELETE */
infosetsRouter.delete('/:kind/:id', wrap((req, res) => {
    const kind = req.params.kind;
    const cfg = findKind(kind);
    if (!cfg)
        return fail404(res);
    db.prepare(`DELETE FROM ${cfg.table} WHERE id = ?`).run(req.params.id);
    ok(res, { message: '已删除' });
}));
function fail404(res) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: '请求未命中任何端点（404）', traceId: `local-${Date.now()}` } });
}
void OPEN_END;
