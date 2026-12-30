/* chat-service.ts — AI 问答服务(自 routes/ai.ts POST /chat handler 抽取;路由与微信桥共用,设计稿 §9.1) */
import { db, uuid } from '../db.js';
import { getSetting, modelReady } from '../routes/ai.js';
export async function chatOnce(b) {
    const content = (b.content || '').trim();
    if (!content)
        return { sessionId: b.sessionId ?? '', reply: '', skillHit: null, citations: [] };
    let sessionId = b.sessionId ?? '';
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
    return { sessionId, reply, skillHit: null, citations: [] };
}
