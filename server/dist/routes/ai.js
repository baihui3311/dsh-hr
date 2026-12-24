import { Router } from 'express';
import { db, uuid, ok, BizError, wrap, today } from '../db.js';
export const aiRouter = Router();
const getSetting = () => (db.prepare(`SELECT * FROM ai_setting WHERE id = 1`).get() ?? { enabled: 0 });
const modelReady = () => {
    const s = getSetting();
    return !!(s.enabled && s.api_key && s.base_url && s.model);
};
/* GET /status */
aiRouter.get('/status', wrap((_req, res) => ok(res, { modelReady: modelReady() })));
/* GET/POST /config */
aiRouter.get('/config', wrap((_req, res) => {
    const s = getSetting();
    ok(res, {
        enabled: !!s.enabled, provider: s.provider ?? 'OpenAICompatible', baseUrl: s.base_url ?? '',
        apiKeyMasked: s.api_key ? s.api_key.slice(0, 4) + '****' + s.api_key.slice(-4) : '',
        model: s.model ?? '', temperature: s.temperature ?? 0.3,
    });
}));
aiRouter.post('/config', wrap((req, res) => {
    const b = req.body;
    db.prepare(`UPDATE ai_setting SET enabled = ?, provider = ?, base_url = ?, api_key = COALESCE(?, api_key), model = ?, temperature = ?, updated_at = ? WHERE id = 1`)
        .run(b.enabled ? 1 : 0, b.provider ?? 'OpenAICompatible', b.baseUrl ?? null, b.apiKey ?? null, b.model ?? null, b.temperature ?? 0.3, new Date().toISOString());
    ok(res, { saved: true });
}));
/* POST /test — 连通性测试 */
aiRouter.post('/test', wrap(async (_req, res) => {
    const s = getSetting();
    if (!modelReady()) {
        ok(res, { ok: false, message: '未配置完整(需要 Key/BaseURL/模型名)' });
        return;
    }
    try {
        const r = await fetch(`${String(s.base_url).replace(/\/$/, '')}/chat/completions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.api_key}` },
            body: JSON.stringify({ model: s.model, messages: [{ role: 'user', content: 'ping' }], max_tokens: 8 }),
        });
        ok(res, { ok: r.ok, message: r.ok ? '连通成功' : `HTTP ${r.status}` });
    }
    catch (e) {
        ok(res, { ok: false, message: `连接失败: ${e.message}` });
    }
}));
/* GET /suggestions — 数据驱动建议 */
aiRouter.get('/suggestions', wrap((_req, res) => {
    const out = [];
    const pending = db.prepare(`SELECT COUNT(*) AS n FROM bill WHERE status IN (2,3)`).get().n;
    if (pending > 0)
        out.push({ kind: 'bill', title: `${pending} 张单据待生效`, detail: '处理路径:员工变动管理/入职管理', command: '员工变动管理' });
    const expiring = db.prepare(`SELECT COUNT(*) AS n FROM contract WHERE scope='labor' AND end_date IS NOT NULL AND end_date >= date('now') AND end_date <= date('now','+30 day') AND status = 1`).get().n;
    if (expiring > 0)
        out.push({ kind: 'contract', title: `${expiring} 份合同 30 天内到期`, detail: '处理路径:劳动合同台账(筛选 履行中)', command: '劳动合同台账' });
    const poolCnt = db.prepare(`SELECT COUNT(*) AS n FROM pre_entry_person WHERE entered = 0`).get().n;
    if (poolCnt > 0)
        out.push({ kind: 'pool', title: `预入职池 ${poolCnt} 人待入职`, detail: '处理路径:预入职管理 → 发起入职', command: '预入职管理' });
    ok(res, out);
}));
/* GET /sessions + messages */
aiRouter.get('/sessions', wrap((_req, res) => {
    const rows = db.prepare(`SELECT id, title, updated_at FROM ai_session ORDER BY updated_at DESC LIMIT 50`).all();
    ok(res, rows.map(r => ({ id: r.id, title: r.title, updatedAt: r.updated_at })));
}));
aiRouter.get('/sessions/:id/messages', wrap((req, res) => {
    const rows = db.prepare(`SELECT role, content, created_at FROM ai_message WHERE session_id = ? ORDER BY created_at`).all(req.params.id);
    ok(res, rows);
}));
aiRouter.delete('/sessions/:id', wrap((req, res) => {
    db.prepare(`DELETE FROM ai_session WHERE id = ?`).run(req.params.id);
    ok(res, { deleted: true });
}));
/* POST /chat — OpenAI 兼容代理 + 记忆/知识挂载 */
aiRouter.post('/chat', wrap(async (req, res) => {
    const b = req.body;
    const content = (b.content || '').trim();
    if (!content) {
        ok(res, { sessionId: b.sessionId ?? null, reply: '', skillHit: null, citations: [] });
        return;
    }
    let sessionId = b.sessionId ?? null;
    const now = new Date().toISOString();
    db.exec('BEGIN');
    try {
        if (!sessionId) {
            sessionId = uuid();
            db.prepare(`INSERT INTO ai_session (id, title, created_at, updated_at) VALUES (?,?,?,?)`)
                .run(sessionId, content.slice(0, 20), now, now);
        }
        db.prepare(`INSERT INTO ai_message (id, session_id, role, content, created_at) VALUES (?,?,?,?,?)`)
            .run(uuid(), sessionId, 'user', content, now);
        db.prepare(`UPDATE ai_session SET updated_at = ? WHERE id = ?`).run(now, sessionId);
        db.exec('COMMIT');
    }
    catch (e) {
        db.exec('ROLLBACK');
        throw e;
    }
    let reply;
    if (!modelReady()) {
        reply = '尚未配置大模型 Key。请点击右上角「模型配置」填写 BaseURL / API Key / 模型名(OpenAI 兼容协议);菜单直达与今日建议不依赖大模型,可正常使用。';
    }
    else {
        const s = getSetting();
        const ctx = [];
        if (b.mountMemory !== false) {
            const mems = db.prepare(`SELECT content FROM ai_memory WHERE is_enabled = 1 ORDER BY created_at DESC LIMIT 10`).all();
            if (mems.length)
                ctx.push({ role: 'system', content: '用户长期记忆:\n' + mems.map(m => `- ${m.content}`).join('\n') });
        }
        if (b.mountKnowledge !== false) {
            const kw = content.slice(0, 20);
            const docs = db.prepare(`SELECT name, content FROM ai_knowledge_doc WHERE is_enabled = 1 AND content LIKE ? LIMIT 3`).all(`%${kw}%`);
            for (const d of docs) {
                const i = d.content.indexOf(kw);
                ctx.push({ role: 'system', content: `知识库[${d.name}]片段:${d.content.slice(Math.max(0, i - 200), i + 400)}` });
            }
        }
        const history = db.prepare(`SELECT role, content FROM ai_message WHERE session_id = ? ORDER BY created_at DESC LIMIT 10`).all(sessionId).reverse();
        ctx.push(...history);
        try {
            const r = await fetch(`${String(s.base_url).replace(/\/$/, '')}/chat/completions`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.api_key}` },
                body: JSON.stringify({ model: s.model, temperature: s.temperature ?? 0.3, messages: ctx }),
            });
            if (!r.ok) {
                reply = `大模型调用失败(HTTP ${r.status}),请检查模型配置。`;
            }
            else {
                const j = await r.json();
                reply = j.choices?.[0]?.message?.content ?? '(空回复)';
            }
        }
        catch (e) {
            reply = `大模型连接失败: ${e.message}`;
        }
    }
    db.prepare(`INSERT INTO ai_message (id, session_id, role, content, created_at) VALUES (?,?,?,?,?)`)
        .run(uuid(), sessionId, 'assistant', reply, new Date().toISOString());
    ok(res, { sessionId, reply, skillHit: null, citations: [] });
}));
/* 记忆 CRUD */
aiRouter.get('/memories', wrap((_req, res) => {
    const rows = db.prepare(`SELECT * FROM ai_memory ORDER BY created_at DESC`).all();
    ok(res, rows.map(r => ({ id: r.id, content: r.content, source: r.source, isEnabled: !!r.is_enabled, createdAt: r.created_at })));
}));
aiRouter.post('/memories', wrap((req, res) => {
    const id = uuid();
    db.prepare(`INSERT INTO ai_memory (id, content, source, is_enabled, created_at) VALUES (?,?,?,1,?)`)
        .run(id, String(req.body.content || '').trim(), '对话提取', new Date().toISOString());
    ok(res, { id });
}));
aiRouter.put('/memories/:id', wrap((req, res) => {
    const b = req.body;
    if (b.isEnabled !== undefined)
        db.prepare(`UPDATE ai_memory SET is_enabled = ? WHERE id = ?`).run(b.isEnabled ? 1 : 0, req.params.id);
    if (b.content !== undefined)
        db.prepare(`UPDATE ai_memory SET content = ? WHERE id = ?`).run(String(b.content), req.params.id);
    ok(res, { saved: true });
}));
aiRouter.delete('/memories/:id', wrap((req, res) => {
    db.prepare(`DELETE FROM ai_memory WHERE id = ?`).run(req.params.id);
    ok(res, { deleted: true });
}));
/* 知识库(文本/文件 b64 + LIKE 检索) */
const chunkCount = (text) => Math.max(1, Math.ceil(text.length / 400));
aiRouter.get('/knowledge', wrap((_req, res) => {
    const rows = db.prepare(`SELECT * FROM ai_knowledge_doc ORDER BY created_at DESC`).all();
    ok(res, rows.map(r => ({ id: r.id, name: r.name, kind: r.kind, sizeBytes: r.size_bytes, chunkCount: r.chunk_count, isEnabled: !!r.is_enabled, createdAt: r.created_at })));
}));
aiRouter.post('/knowledge/text', wrap((req, res) => {
    const b = req.body;
    if (!b.name?.trim() || !b.text?.trim())
        throw new BizError('VALIDATION_FAILED', '名称与内容必填');
    const id = uuid();
    const text = b.text;
    db.prepare(`INSERT INTO ai_knowledge_doc (id, name, kind, size_bytes, content, chunk_count, is_enabled, created_at) VALUES (?,?,?,?,?,?,1,?)`)
        .run(id, b.name.trim(), 'text', text.length, text, chunkCount(text), new Date().toISOString());
    ok(res, { id, chunks: chunkCount(text) });
}));
aiRouter.post('/knowledge/file', wrap((req, res) => {
    const b = req.body;
    const text = Buffer.from(b.bytesB64, 'base64').toString('utf-8');
    const id = uuid();
    db.prepare(`INSERT INTO ai_knowledge_doc (id, name, kind, size_bytes, content, chunk_count, is_enabled, created_at) VALUES (?,?,?,?,?,?,1,?)`)
        .run(id, b.fileName, 'file', Buffer.byteLength(b.bytesB64, 'base64'), text, chunkCount(text), new Date().toISOString());
    ok(res, { id, chunks: chunkCount(text) });
}));
aiRouter.post('/knowledge/:id/toggle', wrap((req, res) => {
    const b = req.body;
    db.prepare(`UPDATE ai_knowledge_doc SET is_enabled = ? WHERE id = ?`).run(b.isEnabled ? 1 : 0, req.params.id);
    ok(res, { saved: true });
}));
aiRouter.delete('/knowledge/:id', wrap((req, res) => {
    db.prepare(`DELETE FROM ai_knowledge_doc WHERE id = ?`).run(req.params.id);
    ok(res, { deleted: true });
}));
aiRouter.post('/knowledge/search', wrap((req, res) => {
    const q = String(req.body.query || '').trim();
    if (!q) {
        ok(res, []);
        return;
    }
    const docs = db.prepare(`SELECT name, content FROM ai_knowledge_doc WHERE is_enabled = 1 AND content LIKE ? LIMIT 3`).all(`%${q}%`);
    ok(res, docs.map(d => {
        const i = d.content.indexOf(q);
        return { name: d.name, snippet: d.content.slice(Math.max(0, i - 60), i + 160) };
    }));
}));
/* 月度人力报表 */
aiRouter.get('/report/monthly', wrap((req, res) => {
    const y = parseInt(req.query.year || String(new Date().getFullYear()), 10);
    const m = parseInt(req.query.month || String(new Date().getMonth() + 1), 10);
    const monthStart = `${y}-${String(m).padStart(2, '0')}-01`;
    const nm = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
    const onDuty = db.prepare(`SELECT COUNT(*) AS n FROM employee WHERE effective_from <= ? AND effective_to > ? AND relation_code NOT IN ('008','009','010','011','012','013')`).get(nm, nm).n;
    const hires = db.prepare(`SELECT COUNT(*) AS n FROM employee WHERE effective_from >= ? AND effective_from < ?`).get(monthStart, nm).n;
    const leaves = db.prepare(`SELECT COUNT(*) AS n FROM employee WHERE relation_code IN ('009','010','011','012','013') AND effective_from >= ? AND effective_from < ?`).get(monthStart, nm).n;
    const contracts = db.prepare(`SELECT COUNT(*) AS n FROM contract WHERE sign_date >= ? AND sign_date < ?`).get(monthStart, nm).n;
    const dist = db.prepare(`SELECT rs.name AS state, COUNT(*) AS count FROM employee e LEFT JOIN relation_state rs ON rs.code = e.relation_code WHERE e.effective_from <= ? AND e.effective_to > ? GROUP BY rs.name ORDER BY count DESC`).all(nm, nm);
    ok(res, {
        rows: [
            { metric: `期末在职(${y}-${String(m).padStart(2, '0')})`, value: String(onDuty) },
            { metric: '本月入职', value: String(hires) },
            { metric: '本月离职(含退休)', value: String(leaves) },
            { metric: '本月新签合同', value: String(contracts) },
        ],
        dist: dist.map(d => ({ state: d.state ?? '未知', count: d.count })),
        year: y, month: m,
    });
}));
/* ============ 简历解析(OpenAI 兼容主路径+启发式降级)与转池 ============ */
function heuristicParse(text) {
    const fields = {};
    const pick = (re) => { const m = re.exec(text); return m ? m[1].trim() : null; };
    const nameHit = pick(/姓名[:：：]\s*([\u4e00-\u9fa5]{2,4})/);
    if (nameHit)
        fields['姓名'] = nameHit;
    else {
        const firstLine = text.split(/\r?\n/).map(l => l.trim()).find(l => /^[\u4e00-\u9fa5]{2,4}$/.test(l));
        if (firstLine)
            fields['姓名'] = firstLine;
    }
    const mobile = pick(/(?:手机|电话|联系方式)[:：：]?\s*(1[3-9]\d{9})/) || pick(/\b(1[3-9]\d{9})\b/);
    if (mobile)
        fields['手机号'] = mobile;
    const email = pick(/([\w.+-]+@[\w-]+\.[\w.-]+)/);
    if (email)
        fields['邮箱'] = email;
    const idCard = pick(/(\d{17}[\dXx])/);
    if (idCard)
        fields['身份证号'] = idCard;
    const degree = pick(/(博士|硕士|MBA|本科|大专|专科)/);
    if (degree)
        fields['学历'] = degree;
    const years = pick(/(?:工作|从业|开发)[^\n]{0,6}?(\d+)\s*年/);
    if (years)
        fields['工作年限'] = years + ' 年';
    const pos = pick(/(?:期望职位|应聘岗位|求职意向|应聘职位)[:：：]\s*([^\n\r，,。；]{2,30})/);
    if (pos)
        fields['期望职位'] = pos;
    const salary = pick(/(?:期望薪资|期望工资|薪资要求)[:：：]\s*([^\n\r，,。；]{2,20})/);
    if (salary)
        fields['期望薪资'] = salary;
    const gender = pick(/性别[:：：]\s*(男|女)/);
    if (gender)
        fields['性别'] = gender;
    const skills = [...text.matchAll(/(Java|Python|Vue|React|SQL|Node|Go|Spring|Linux|英语六级|C\+\+|Photoshop)/g)].map(m => m[1]);
    if (skills.length)
        fields['技能'] = [...new Set(skills)].slice(0, 8).join('、');
    return fields;
}
async function llmParse(text) {
    const s = getSetting();
    if (!modelReady())
        return null;
    try {
        const r = await fetch(`${String(s.base_url).replace(/\/$/, '')}/chat/completions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.api_key}` },
            body: JSON.stringify({
                model: s.model, temperature: 0,
                messages: [
                    { role: 'system', content: '从简历文本提取字段,只输出 JSON(键:姓名/性别/手机号/邮箱/身份证号/学历/工作年限/期望职位/期望薪资/技能),缺失键省略,不要输出其他内容。' },
                    { role: 'user', content: text.slice(0, 6000) },
                ],
            }),
        });
        if (!r.ok)
            return null;
        const j = await r.json();
        const raw = j.choices?.[0]?.message?.content ?? '';
        const m = /\{[\s\S]*\}/.exec(raw);
        if (!m)
            return null;
        return JSON.parse(m[0]);
    }
    catch {
        return null;
    }
}
aiRouter.post('/resume/parse', wrap(async (req, res) => {
    const b = req.body;
    const buf = Buffer.from(b.bytesB64 || '', 'base64');
    let text = '';
    let warn = null;
    if ((b.fileName || '').toLowerCase().endsWith('.docx')) {
        warn = 'docx 解析二期支持,请另存为 txt 后重新上传';
    }
    else {
        text = buf.toString('utf-8').replace(/\u0000/g, '');
        if (/[\ufffd]/.test(text.slice(0, 200))) {
            text = buf.toString('utf-16le');
        }
    }
    let fields = modelReady() ? await llmParse(text) : null;
    let used = '大模型';
    if (!fields || !Object.keys(fields).length) {
        fields = heuristicParse(text);
        used = '规则启发式';
    }
    ok(res, { fields, fullText: text.slice(0, 4000), warn: warn ?? (Object.keys(fields).length ? null : `未提取到字段(${used})`) });
}));
aiRouter.post('/resume/topool', wrap((req, res) => {
    const fields = req.body.fields || {};
    const dictId = (type, text) => {
        const hit = db.prepare(`SELECT id FROM dict_item WHERE type_code = ? AND (name = ? OR name LIKE ?) ORDER BY sort LIMIT 1`)
            .get(type, text, `%${text}%`);
        return hit?.id ?? null;
    };
    const fid = uuid();
    const lastNum = db.prepare(`SELECT number FROM pre_entry_person WHERE number GLOB '[0-9]*' ORDER BY CAST(number AS INTEGER) DESC LIMIT 1`).get()?.number ?? '100000';
    const number = String(parseInt(lastNum, 10) + 1);
    const name = fields['姓名'] ?? null;
    const gender = fields['性别'] === '女' ? 2 : 1;
    const degree = fields['学历'] ? dictId('emp.HighestDegree', fields['学历']) : null;
    const folk = fields['民族'] ? dictId('emp.Ethnicity', fields['民族']) : null;
    const political = fields['政治面貌'] ? dictId('emp.PoliticalStatus', fields['政治面貌']) : null;
    const wed = fields['婚姻状况'] ? dictId('emp.MaritalStatus', fields['婚姻状况']) : null;
    db.prepare(`INSERT INTO pre_entry_person (fid, number, name, gender, mobile, email, id_card_no, degree_eas_id,
              folk_eas_id, political_eas_id, wed_eas_id, job_start_date, entered, created_at, updated_at)
              VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0,?,?)`)
        .run(fid, number, name, gender, fields['手机号'] ?? null, fields['邮箱'] ?? null, fields['身份证号'] ?? null, degree, folk, political, wed, fields['到岗时间'] ?? today(), new Date().toISOString(), new Date().toISOString());
    ok(res, { fid, number });
}));
