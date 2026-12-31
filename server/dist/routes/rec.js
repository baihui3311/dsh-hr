import { Router } from 'express';
import { db, uuid, ok, BizError, wrap } from '../db.js';
import { mirrorRow } from '../util/plugin-mirror.js';
export const recRouter = Router();
const RESUME_COLS = {
    name: 'name', gender: 'gender', birthDate: 'birth_date', mobile: 'mobile', email: 'email',
    school: 'school', major: 'major', highestDegree: 'highest_degree', workStartDate: 'work_start_date',
    workYears: 'work_years', workLocation: 'work_location', expectPosition: 'expect_position',
    expectSalary: 'expect_salary', advantage: 'advantage', position: 'position',
    positionJobName: 'position_job_name', deptName: 'dept_name', companyName: 'company_name',
    tags: 'tags', stage: 'stage', channel: 'channel', recruitTask: 'recruit_task',
    positionHeadId: 'position_head_id', source: 'source',
};
function resumeShape(r) {
    const age = r.birth_date ? Math.floor((Date.now() - new Date(r.birth_date).getTime()) / 31557600000) : null;
    const seniority = r.work_start_date ? `${Math.floor((Date.now() - new Date(r.work_start_date).getTime()) / 31557600000)} 年` : null;
    return {
        id: r.id, code: r.code, name: r.name, gender: r.gender, age,
        workSeniority: seniority, state: r.state, stage: r.stage,
        positionName: r.position, deptName: r.dept_name, demandName: r.recruit_task,
        ownerName: null, coordinatorName: null, isBlackList: !!r.is_blacklist,
        isPrivate: false, source: r.channel ?? '手工',
        tags: r.tags, expectPosition: r.expect_position, mobile: r.mobile,
        highestDegree: r.highest_degree, birthDate: r.birth_date, email: r.email,
        school: r.school, major: r.major, workLocation: r.work_location,
        expectSalary: r.expect_salary, resumeUrl: null, attachmentUrl: null,
        recruitTask: r.recruit_task ?? '', screenScore: null, hrMark: null,
        positionJobName: r.position_job_name ?? null, positionHeadId: r.position_head_id ?? null,
        companyName: r.company_name ?? null,
        idCardNo: r.id_card_no ?? null, planHireDate: null,
    };
}
/* 12-31 双向镜像防撞号:插件内嵌侧(HRNEXT_DB 已设)生成 RSP 前缀,8120 独立侧 RS;parseInt NaN 守卫天然互斥 */
function nextResumeCode() {
    const prefix = process.env.HRNEXT_DB ? 'RSP' : 'RS';
    const rows = db.prepare(`SELECT code FROM rec_resume WHERE code LIKE ?`).all(`${prefix}%`);
    let max = 0;
    for (const { code } of rows) {
        const n = parseInt(code.slice(prefix.length), 10);
        if (!Number.isNaN(n) && n > max)
            max = n;
    }
    return `${prefix}${String(max + 1).padStart(6, '0')}`;
}
/* GET /api/rec/screen — 简历列表 */
recRouter.get('/screen', wrap((req, res) => {
    const q = req.query;
    const page = Math.max(1, parseInt(q.page || '1', 10) || 1);
    const pageSize = Math.min(200, Math.max(1, parseInt(q.pageSize || '10', 10) || 10));
    const conds = ['1=1'];
    const args = [];
    if (q.kw && q.kw.trim()) {
        conds.push('(name LIKE ? OR mobile LIKE ? OR code LIKE ?)');
        args.push(`%${q.kw.trim()}%`, `%${q.kw.trim()}%`, `%${q.kw.trim()}%`);
    }
    if (q.state && q.state.trim()) {
        conds.push('state = ?');
        args.push(q.state.trim());
    }
    if (q.task && q.task.trim()) {
        conds.push('recruit_task = ?');
        args.push(q.task.trim());
    }
    const where = conds.join(' AND ');
    const total = db.prepare(`SELECT COUNT(*) AS n FROM rec_resume WHERE ${where}`).get(...args).n;
    const rows = db.prepare(`SELECT * FROM rec_resume WHERE ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`).all(...args, pageSize, (page - 1) * pageSize);
    ok(res, rows.map(resumeShape), { total, page, pageSize });
}));
/* POST /api/rec/screen — 创建简历 */
recRouter.post('/screen', wrap((req, res) => {
    const b = req.body;
    if (!b.name)
        throw new BizError('VALIDATION_FAILED', '姓名必填');
    const id = uuid();
    const code = nextResumeCode();
    const cols = Object.keys(RESUME_COLS).filter(k => k in b);
    const args = cols.map(k => { const v = b[k]; return v === undefined || v === null || v === '' ? null : String(v); });
    db.prepare(`INSERT INTO rec_resume (id, code, name, state, created_at, updated_at, ${cols.map(c => RESUME_COLS[c]).join(', ')})
              VALUES (?,?,?, '待筛选', ?, ?, ${cols.map(() => '?').join(', ')})`)
        .run(id, code, String(b.name), new Date().toISOString(), new Date().toISOString(), ...args);
    mirrorRow('rec_resume', id);
    ok(res, { id, code, name: String(b.name), state: '待筛选' });
}));
/* GET /:id 详情 */
recRouter.get('/screen/:id', wrap((req, res) => {
    const r = db.prepare(`SELECT * FROM rec_resume WHERE id = ?`).get(req.params.id);
    if (!r)
        throw new BizError('CONFLICT', '简历不存在');
    ok(res, resumeShape(r));
}));
/* PUT /:id 更新 */
recRouter.put('/screen/:id', wrap((req, res) => {
    if (!db.prepare(`SELECT 1 FROM rec_resume WHERE id = ?`).get(req.params.id))
        throw new BizError('CONFLICT', '简历不存在');
    const b = req.body;
    const sets = [];
    const args = [];
    for (const [api, col] of Object.entries(RESUME_COLS)) {
        if (api in b) {
            const v = b[api];
            sets.push(`${col} = ?`);
            args.push(v === undefined || v === null || v === '' ? null : String(v));
        }
    }
    /* 12-31 修复:原写法把 id 推进 args 后再附时间戳,参数序变成(值,id,时间戳)——updated_at 被赋成 id、WHERE id=时间戳,永远匹配 0 行,更新静默失效 */
    if (sets.length) {
        db.prepare(`UPDATE rec_resume SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).run(...args, new Date().toISOString(), req.params.id);
        mirrorRow('rec_resume', req.params.id);
    }
    ok(res, { id: req.params.id, updatedAt: new Date().toISOString() });
}));
/* PUT /:id/tags — 标签写入(解析评级/人工) */
recRouter.put('/screen/:id/tags', wrap((req, res) => {
    const r = db.prepare(`SELECT id FROM rec_resume WHERE id = ?`).get(req.params.id);
    if (!r)
        throw new BizError('CONFLICT', '简历不存在');
    const b = req.body;
    const tags = Array.isArray(b.tags) ? b.tags.filter(Boolean).map(String).join(',') : String(b.tags ?? '').trim();
    db.prepare(`UPDATE rec_resume SET tags = ?, updated_at = ? WHERE id = ?`).run(tags || null, new Date().toISOString(), req.params.id);
    mirrorRow('rec_resume', req.params.id);
    ok(res, { id: req.params.id, tags: tags || null });
}));
/* POST /:id/pass — 筛选通过(可转预入职) */
recRouter.post('/screen/:id/pass', wrap((req, res) => {
    const r = db.prepare(`SELECT * FROM rec_resume WHERE id = ?`).get(req.params.id);
    if (!r)
        throw new BizError('CONFLICT', '简历不存在');
    db.prepare(`UPDATE rec_resume SET state = '筛选通过', updated_at = ? WHERE id = ?`).run(new Date().toISOString(), r.id);
    mirrorRow('rec_resume', r.id);
    ok(res, { id: r.id, state: '筛选通过', stage: null });
}));
/* POST /:id/nopass */
recRouter.post('/screen/:id/nopass', wrap((req, res) => {
    const r = db.prepare(`SELECT * FROM rec_resume WHERE id = ?`).get(req.params.id);
    if (!r)
        throw new BizError('CONFLICT', '简历不存在');
    db.prepare(`UPDATE rec_resume SET state = '筛选不通过', updated_at = ? WHERE id = ?`).run(new Date().toISOString(), r.id);
    mirrorRow('rec_resume', r.id);
    ok(res, { id: r.id, state: '筛选不通过' });
}));
/* POST /:id/pending */
recRouter.post('/screen/:id/pending', wrap((req, res) => {
    const r = db.prepare(`SELECT * FROM rec_resume WHERE id = ?`).get(req.params.id);
    if (!r)
        throw new BizError('CONFLICT', '简历不存在');
    db.prepare(`UPDATE rec_resume SET state = '待筛选', updated_at = ? WHERE id = ?`).run(new Date().toISOString(), r.id);
    mirrorRow('rec_resume', r.id);
    ok(res, { id: r.id, state: '待筛选' });
}));
/* POST /:id/black, /:id/unblack */
recRouter.post('/screen/:id/black', wrap((req, res) => {
    db.prepare(`UPDATE rec_resume SET is_blacklist = 1, updated_at = ? WHERE id = ?`).run(new Date().toISOString(), req.params.id);
    mirrorRow('rec_resume', req.params.id);
    ok(res, { id: req.params.id, isBlackList: true });
}));
recRouter.post('/screen/:id/unblack', wrap((req, res) => {
    db.prepare(`UPDATE rec_resume SET is_blacklist = 0, updated_at = ? WHERE id = ?`).run(new Date().toISOString(), req.params.id);
    mirrorRow('rec_resume', req.params.id);
    ok(res, { id: req.params.id, isBlackList: false });
}));
/* DELETE /:id */
recRouter.delete('/screen/:id', wrap((req, res) => {
    db.prepare(`DELETE FROM rec_resume WHERE id = ?`).run(req.params.id);
    ok(res, { id: req.params.id, deleted: true });
}));
/* POST /:id/topool — 转预入职(个人版口径) */
recRouter.post('/screen/:id/topool', wrap((req, res) => {
    const r = db.prepare(`SELECT * FROM rec_resume WHERE id = ?`).get(req.params.id);
    if (!r)
        throw new BizError('CONFLICT', '简历不存在');
    const pool = db.prepare(`SELECT fid FROM pre_entry_person WHERE source_resume_id = ?`).get(r.id);
    if (pool)
        throw new BizError('CONFLICT', '该简历已在预入职池');
    const fid = uuid();
    const lastNum = db.prepare(`SELECT number FROM pre_entry_person WHERE number GLOB '[0-9]*' ORDER BY CAST(number AS INTEGER) DESC LIMIT 1`).get()?.number ?? '100000';
    const number = String(parseInt(lastNum, 10) + 1);
    db.prepare(`INSERT INTO pre_entry_person (fid, number, name, gender, mobile, email, degree_eas_id, work_start_date,
              work_place, source_resume_id, created_at, updated_at)
              VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(fid, number, r.name, Number(r.gender) || 1, r.mobile, r.email, r.highest_degree, r.work_start_date, r.work_location, r.id, new Date().toISOString(), new Date().toISOString());
    ok(res, { fid, number });
}));
/* ============ 采集任务骨架(一期:配置+POC 模拟抓取) ============ */
recRouter.get('/collect/tasks', wrap((_req, res) => {
    const rows = db.prepare(`SELECT * FROM rec_fetch_task ORDER BY created_at DESC`).all();
    ok(res, rows.map(r => ({
        id: r.id, demandName: r.demand_name, channels: r.channels, cronExpr: r.cron_expr,
        siteUrl: r.site_url, loginAccount: r.login_account, hasPwd: !!r.has_pwd,
        dedupEnabled: !!r.dedup_enabled, lastRunAt: r.last_run_at,
        lastFetchedCount: r.last_fetched_count, lastSkipCount: 0, totalFetched: r.total_fetched,
        isEnabled: !!r.is_enabled, recruitStartDate: r.recruit_start_date, recruitEndDate: r.recruit_end_date,
        recruitHeadcount: r.recruit_headcount, recruitRequirement: r.recruit_requirement,
        positionHeadId: r.position_head_id, positionName: null, deptName: null, companyName: null,
    })));
}));
recRouter.post('/collect/tasks', wrap((req, res) => {
    const b = req.body;
    if (!b.demandName)
        throw new BizError('VALIDATION_FAILED', '需求名称必填');
    const id = uuid();
    db.prepare(`INSERT INTO rec_fetch_task (id, demand_name, channels, cron_expr, site_url, login_account, has_pwd, dedup_enabled, is_enabled, recruit_start_date, recruit_end_date, recruit_headcount, recruit_requirement, position_head_id, created_at)
              VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(id, String(b.demandName), String(b.channels || 'boss'), b.cronExpr ?? null, b.siteUrl ?? null, b.loginAccount ?? null, b.hasPwd ? 1 : 0, b.dedupEnabled === false ? 0 : 1, b.isEnabled === false ? 0 : 1, b.recruitStartDate ?? null, b.recruitEndDate ?? null, b.recruitHeadcount ? Number(b.recruitHeadcount) : null, b.recruitRequirement ?? null, b.positionHeadId ?? null, new Date().toISOString());
    mirrorRow('rec_fetch_task', id);
    ok(res, { id });
}));
recRouter.delete('/collect/tasks/:id', wrap((req, res) => {
    db.prepare(`DELETE FROM rec_fetch_task WHERE id = ?`).run(req.params.id);
    ok(res, { id: req.params.id, deleted: true });
}));
/* ---------- P1-POC 采集任务/简历:缺失端点补齐(2026-12-24) ---------- */
recRouter.put('/collect/tasks/:id', wrap((req, res) => {
    const b = req.body;
    const id = String(req.params.id);
    const exists = db.prepare(`SELECT id FROM rec_fetch_task WHERE id = ?`).get(id);
    if (!exists)
        throw new BizError('NOT_FOUND', '采集任务不存在');
    db.prepare(`UPDATE rec_fetch_task SET demand_name = ?, channels = ?, cron_expr = ?, site_url = ?, login_account = ?, has_pwd = ?, dedup_enabled = ?, is_enabled = ?, recruit_start_date = ?, recruit_end_date = ?, recruit_headcount = ?, recruit_requirement = ?, position_head_id = ? WHERE id = ?`)
        .run(String(b.demandName ?? ''), String(b.channels || 'boss'), b.cronExpr ?? null, b.siteUrl ?? null, b.loginAccount ?? null, b.hasPwd ? 1 : 0, b.dedupEnabled === false ? 0 : 1, b.isEnabled === false ? 0 : 1, b.recruitStartDate ?? null, b.recruitEndDate ?? null, b.recruitHeadcount ? Number(b.recruitHeadcount) : null, b.recruitRequirement ?? null, b.positionHeadId ?? null, id);
    mirrorRow('rec_fetch_task', id);
    ok(res, { id });
}));
/* 立即执行全部启用任务(POC:采集引擎未部署,如实记录执行时间并回报) */
recRouter.post('/collect/run-all', wrap((_req, res) => {
    const tasks = db.prepare(`SELECT id, demand_name FROM rec_fetch_task WHERE is_enabled = 1`).all();
    const now = new Date().toISOString();
    for (const t of tasks) {
        db.prepare(`UPDATE rec_fetch_task SET last_run_at = ? WHERE id = ?`).run(now, t.id);
        mirrorRow('rec_fetch_task', t.id);
    }
    ok(res, { ran: tasks.length, results: tasks.map(t => ({ demandName: t.demand_name, status: 'engine-not-deployed', fetched: 0, skipped: 0, total: 0, message: '采集引擎(POC 阶段)未部署,本次仅记录执行时间' })) });
}));
/* 采集简历列表(带筛选与分页) */
recRouter.get('/collect/resumes', wrap((req, res) => {
    const q = req.query;
    const page = Math.max(1, Number(q.page) || 1);
    const size = Math.min(100, Math.max(1, Number(q.pageSize) || 20));
    const conds = [];
    const args = [];
    if (q.task) {
        conds.push('recruit_task = ?');
        args.push(q.task);
    }
    if (q.kw) {
        conds.push('(name LIKE ? OR code LIKE ? OR expect_position LIKE ?)');
        args.push(`%${q.kw}%`, `%${q.kw}%`, `%${q.kw}%`);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const total = db.prepare(`SELECT COUNT(*) AS c FROM rec_resume ${where}`).get(...args).c;
    const rows = db.prepare(`SELECT * FROM rec_resume ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`).all(...args, size, (page - 1) * size);
    ok(res, rows.map(r => ({
        id: r.id, code: r.code, name: r.name, gender: r.gender || null,
        birthDate: r.birth_date || null, age: r.birth_date ? Math.floor((Date.now() - new Date(r.birth_date).getTime()) / 31557600000) : null,
        workStartDate: r.work_start_date || null, workSeniority: r.work_years || null,
        mobile: r.mobile || '', email: r.email || null, school: r.school || null, major: r.major || null,
        highestDegree: r.highest_degree || '', workLocation: r.work_location || null,
        position: r.expect_position || null, positionJobName: r.position_job_name || null,
        deptName: r.dept_name || null, companyName: r.company_name || null,
        expectSalary: r.expect_salary || '', advantage: r.advantage || null,
        resumeUrl: null, channelAttUrl: r.channel_resume_id || null, tags: r.tags || null, extJson: null,
        attachment: null, createdAt: r.created_at,
        recruitTask: r.recruit_task || null, gradeRank: 0, bucket: null,
    })));
}));
/* 加入筛选(采集简历 → 简历筛选):置状态为待筛选 */
recRouter.post('/collect/resumes/inscreen', wrap((req, res) => {
    const b = req.body;
    const ids = Array.isArray(b.ids) ? b.ids.filter(Boolean) : [];
    if (!ids.length)
        return ok(res, { added: 0 });
    const upd = db.prepare(`UPDATE rec_resume SET state = '待筛选', updated_at = ? WHERE id = ? AND is_blacklist = 0`);
    let n = 0;
    for (const id of ids)
        n += Number(upd.run(new Date().toISOString(), String(id)).changes);
    ok(res, { added: n });
}));
/* 简历处理日志(POC:暂无日志存储,返回空) */
recRouter.get('/collect/resumes/:id/logs', wrap((req, res) => {
    ok(res, []);
}));
/* 简历报告(POC:由入库字段拼装) */
recRouter.get('/collect/resumes/:id/report', wrap((req, res) => {
    const r = db.prepare(`SELECT * FROM rec_resume WHERE id = ?`).get(req.params.id);
    if (!r)
        throw new BizError('NOT_FOUND', '简历不存在');
    ok(res, {
        textFound: true, sourceName: '采集入库', fileName: null, parseStatus: 'parsed',
        parsed: { name: r.name || null, mobile: r.mobile || null, email: r.email || null, degree: r.highest_degree || null, workYears: r.work_years || null, skills: (r.tags || '').split(',').filter(Boolean), skillScore: 0 },
        fields: { age: r.birth_date ? Math.floor((Date.now() - new Date(r.birth_date).getTime()) / 31557600000) : null, workLocation: r.work_location || null, expectSalary: r.expect_salary || null, workYears: r.work_years || null },
        grade: { grade: '', yearsBucket: '', score: 0, hits: '', misses: '', dims: [] },
        completeness: 0, requirement: null, requirementSpec: null, excerpt: (r.advantage || '').slice(0, 200),
    });
}));
/* AI 分析全部(POC:无 AI 服务,如实返回零) */
recRouter.post('/collect/analyze-all', wrap((_req, res) => {
    ok(res, { total: 0, summary: {} });
}));
/* 登录引擎(POC 桩:扫码/验证码流程未接入) */
recRouter.post('/collect/tasks/:id/login-code', wrap((_req, res) => {
    ok(res, { status: 'unsupported', message: 'POC 阶段:登录引擎未部署,暂不支持验证码回填' });
}));
recRouter.post('/collect/tasks/:id/login-qr', wrap((_req, res) => {
    ok(res, { status: 'unsupported', message: 'POC 阶段:登录引擎未部署,暂不支持扫码' });
}));
recRouter.get('/collect/tasks/:id/login-qr', wrap((_req, res) => {
    ok(res, { status: 'unsupported', message: 'POC 阶段:登录引擎未部署' });
}));
/* POST /api/rec/collect/tasks/:id/run — POC 模拟抓取:插入一条样例简历(一期单通道打通) */
recRouter.post('/collect/tasks/:id/run', wrap((req, res) => {
    const t = db.prepare(`SELECT * FROM rec_fetch_task WHERE id = ?`).get(req.params.id);
    if (!t)
        throw new BizError('CONFLICT', '任务不存在');
    const code = nextResumeCode();
    const sampleName = `模拟简历-${String(t.total_fetched + 1).padStart(2, '0')}`;
    db.prepare(`INSERT INTO rec_resume (id, code, name, state, channel, recruit_task, position, highest_degree,
              expect_position, expect_salary, created_at, updated_at)
              VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(uuid(), code, sampleName, '待筛选', String(t.channels || 'boss').split(',')[0], String(t.demand_name), null, '本科', String(t.demand_name), '面议', new Date().toISOString(), new Date().toISOString());
    db.prepare(`UPDATE rec_fetch_task SET last_run_at = ?, total_fetched = total_fetched + 1, last_fetched_count = 1 WHERE id = ?`)
        .run(new Date().toISOString(), String(t.id));
    ok(res, { fetched: 1, skipped: 0, sampleCode: code });
}));
/* 扫码状态检查(POC 桩) */
recRouter.post('/collect/tasks/:id/scan-check', wrap((req, res) => {
    const id = String(req.params.id);
    const t = db.prepare(`SELECT id FROM rec_fetch_task WHERE id = ?`).get(id);
    if (!t)
        throw new BizError('NOT_FOUND', '采集任务不存在');
    ok(res, { id, lastRunAt: null, fetched: 0, skipped: 0, total: 0, status: 'unsupported', message: 'POC 阶段:登录引擎未部署,暂不支持扫码' });
}));
/* 单简历 AI 分析(POC 桩:AI 服务未部署) */
recRouter.post('/collect/resumes/:id/analyze', wrap((req, res) => {
    const id = String(req.params.id);
    const r = db.prepare(`SELECT id FROM rec_resume WHERE id = ?`).get(id);
    if (!r)
        throw new BizError('NOT_FOUND', '简历不存在');
    ok(res, { id, grade: '', bucket: '', score: 0, comment: 'POC 阶段:AI 分析服务未部署', filled: [], source: '', tags: null });
}));
