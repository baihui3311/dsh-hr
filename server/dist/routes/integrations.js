/* integrations.ts — 微信联动桥端点(设计稿 §4.2 HTTP 契约)
   期 1:POST /command(方案 D 本机验证通道,同步 JSON)+config/test/logs;
   C1 测试号回调路由为期 3 实装(期 1 提供路由占位与验签框架)。
   鉴权:X-Bridge-Token 必填(回调路由除外——走各自签名验证 §4.2);
   限流:每 fromId 10 次/分钟(§8.1)。 */
import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import { db, ok, wrap } from '../db.js';
import { executeWxCommand } from '../wxbridge/exec.js';
import { finalize } from '../wxbridge/render.js';
import { verifySignature, handleInbound } from '../wxbridge/adapters/testmp.js';
export const integrationsRouter = Router();
/* ---- 配置就绪:无配置行时生成随机桥令牌(§8.1 随机 32 字节;期 1 与 ai_setting.api_key 同安全域明文存库,加密随期 2/3) ---- */
export function ensureBridgeConfig() {
    const row = db.prepare(`SELECT bridge_token FROM wx_bridge_config WHERE id = 1`).get();
    if (row?.bridge_token)
        return { bridgeToken: row.bridge_token };
    const token = randomBytes(16).toString('hex');
    db.prepare(`UPDATE wx_bridge_config SET bridge_token = ?, updatedAt = ? WHERE id = 1`).run(token, new Date().toISOString());
    return { bridgeToken: token };
}
function tokenOk(req) {
    const { bridgeToken } = ensureBridgeConfig();
    const h = String(req.headers['x-bridge-token'] ?? '');
    return !!bridgeToken && h === bridgeToken;
}
/* 限流:每 fromId 10 次/分钟(内存窗口;§8.1) */
const rateWindow = new Map();
function rateOk(fromId) {
    const now = Date.now();
    const arr = (rateWindow.get(fromId) ?? []).filter(t => now - t < 60000);
    if (arr.length >= 10) {
        rateWindow.set(fromId, arr);
        return false;
    }
    arr.push(now);
    rateWindow.set(fromId, arr);
    return true;
}
function maskToken(t) {
    if (!t)
        return null;
    return `${t.slice(0, 4)}…${t.slice(-4)}`;
}
/* ---- POST /api/integrations/wx/command — 指令投递(方案 B/D;通道 A/C 走回调路由不经过此端点) ---- */
integrationsRouter.post('/command', wrap(async (req, res) => {
    if (!tokenOk(req)) {
        res.status(401).json({ ok: false, error: { code: 'BRIDGE_AUTH', message: 'X-Bridge-Token 缺失或不匹配' } });
        return;
    }
    const b = req.body;
    const text = String(b.text ?? '');
    const fromId = String(b.fromId ?? 'self');
    const channel = String(b.channel ?? 'local');
    if (!text.trim()) {
        ok(res, { ok: true, handled: false, reply: '', kind: 'ignored' });
        return;
    }
    if (!(channel === 'local' && fromId === 'self') && !rateOk(fromId)) {
        ok(res, { ok: true, handled: true, reply: '【错误】指令过频,请稍后再试。', kind: 'error' });
        return;
    }
    const cfg = db.prepare(`SELECT maskSensitive FROM wx_bridge_config WHERE id = 1`).get();
    const r = await executeWxCommand(text, fromId, channel);
    const reply = r.reply ? finalize(r.reply, { mask: !!cfg?.maskSensitive }) : '';
    /* 审计日志(ignored 不记录——设计稿 §3.1 不回复不记录;其余落 wx_bridge_log) */
    if (r.kind !== 'ignored') {
        db.prepare(`INSERT INTO wx_bridge_log (createdAt, channel, fromId, rawText, kind, replyDigest, deliverStatus, sessionId)
      VALUES (?,?,?,?,?,?,?,?)`)
            .run(new Date().toISOString(), channel, fromId, text.slice(0, 500), r.kind, reply.slice(0, 200), r.reply ? 'sent' : 'failed', r.sessionId);
    }
    ok(res, { ok: true, handled: r.handled, reply, sessionId: r.sessionId, kind: r.kind });
}));
/* ---- GET /api/integrations/wx/config — 配置读取(掩码) ---- */
integrationsRouter.get('/config', wrap((req, res) => {
    if (!tokenOk(req)) {
        res.status(401).json({ ok: false, error: { code: 'BRIDGE_AUTH', message: 'X-Bridge-Token 缺失或不匹配' } });
        return;
    }
    ensureBridgeConfig();
    const r = db.prepare(`SELECT enabled, channel, triggers, allowFrom, cmdLevel, maskSensitive, bridge_token, updatedAt FROM wx_bridge_config WHERE id = 1`).get();
    ok(res, { ...r, bridgeTokenMasked: maskToken(String(r.bridge_token ?? '')), bridge_token: undefined });
}));
/* ---- POST /api/integrations/wx/config — 保存(通道/触发词/白名单/档位/脱敏开关) ---- */
integrationsRouter.post('/config', wrap((req, res) => {
    if (!tokenOk(req)) {
        res.status(401).json({ ok: false, error: { code: 'BRIDGE_AUTH', message: 'X-Bridge-Token 缺失或不匹配' } });
        return;
    }
    const b = req.body;
    const cmdLevel = Number(b.cmdLevel ?? 0);
    /* L2 生效档微信侧永久禁用(§8.2 D3):最高只存 L1 */
    const lv = Math.max(0, Math.min(1, cmdLevel));
    db.prepare(`UPDATE wx_bridge_config SET enabled = ?, channel = ?, triggers = ?, allowFrom = ?, cmdLevel = ?, maskSensitive = ?, updatedAt = ? WHERE id = 1`)
        .run(Number(b.enabled ?? 1), String(b.channel ?? 'local'), String(b.triggers ?? 'AIHR,AI HR,M10,M10HR,@AIHR'), String(b.allowFrom ?? 'self'), lv, Number(b.maskSensitive ?? 1), new Date().toISOString());
    ok(res, { ok: true });
}));
/* ---- POST /api/integrations/wx/test — 发测试消息(检查通道连通;期 1 local 回显) ---- */
integrationsRouter.post('/test', wrap(async (req, res) => {
    if (!tokenOk(req)) {
        res.status(401).json({ ok: false, error: { code: 'BRIDGE_AUTH', message: 'X-Bridge-Token 缺失或不匹配' } });
        return;
    }
    const b = req.body;
    const text = String(b.text ?? 'M10 AI HR 测试消息');
    const cfg = db.prepare(`SELECT maskSensitive FROM wx_bridge_config WHERE id = 1`).get();
    const r = await executeWxCommand(text, 'self', 'local');
    const reply = r.reply ? finalize(r.reply, { mask: !!cfg?.maskSensitive }) : '';
    ok(res, { ok: true, handled: r.handled, reply, kind: r.kind });
}));
/* ---- GET /api/integrations/wx/logs?days=7 — 指令审计日志(§6.2 7 天) ---- */
integrationsRouter.get('/logs', wrap((req, res) => {
    if (!tokenOk(req)) {
        res.status(401).json({ ok: false, error: { code: 'BRIDGE_AUTH', message: 'X-Bridge-Token 缺失或不匹配' } });
        return;
    }
    const days = Math.max(1, Math.min(30, parseInt(String(req.query.days ?? '7'), 10) || 7));
    const since = new Date(Date.now() - days * 86400000).toISOString();
    const rows = db.prepare(`SELECT createdAt, channel, fromId, rawText, kind, replyDigest, deliverStatus, sessionId FROM wx_bridge_log WHERE createdAt >= ? ORDER BY id DESC LIMIT 200`).all(since);
    ok(res, { rows });
}));
/* ---- C1 公众号测试号回调路由(主形态;期 3 实装——期 1 提供路由占位与验签框架) ----
   GET:echostr 验签(signature = sha1(sort(token, timestamp, nonce)),token 取配置 secretEnc 字段——C1 通道令牌);
   POST:XML 解析 + 5 秒被动回复 XML(期 3)。期 1 阶段返回 501 占位,不拦截穿透测试。 */
integrationsRouter.get('/callback/testmp', wrap((req, res) => {
    const v = verifySignature(req.query);
    if (v.ok && v.echostr) {
        res.send(v.echostr);
        return;
    }
    res.status(v.reason === 'signature mismatch' ? 403 : 400).send(v.reason ?? 'verify failed');
}));
integrationsRouter.post('/callback/testmp', wrap(async (req, res) => {
    /* 验签(POST 同 GET 口径;防伪造回调) */
    const v = verifySignature(req.query);
    if (!v.ok) {
        res.status(v.reason === 'signature mismatch' ? 403 : 400).send(v.reason ?? 'verify failed');
        return;
    }
    /* XML 入站(raw body——测试号回调 Content-Type 为 text/xml,express.json 不处理) */
    const xml = String(req.body ?? '');
    const replyXml = await handleInbound(xml);
    res.set('Content-Type', 'application/xml');
    res.send(replyXml ?? 'success');
}));
