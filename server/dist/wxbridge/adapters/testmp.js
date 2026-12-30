/* wxbridge/adapters/testmp.ts — C1 公众号测试号适配器(主形态;设计稿 §2.1/§5.2 期 3)
   入站:微信回调 POST XML(XML 里 ToUserName=公众号 origid/FromUserName=订阅者 OpenID/Content=指令文本)
   出站:5 秒内被动回复 XML(text);慢任务先同步回「已收到,处理中…」由 exec 同步流自管——exec 本身同步执行,
         本地毫秒级完成即直接回结果;exec 超过 5 秒的场景(网络模型调用)被动回复有超时风险,微信侧会重试,
         桥侧用 log 去重标记,重试时若已有 sent 日志则回空 XML 停止重试。
   验签:GET echostr + POST 均校验 signature = sha1(lexsort(token, timestamp, nonce))。
   白名单:FromUserName(OpenID)对接桥 allowFrom——'self' 语义 = 配置里存绑定者 OpenID(首条消息自动绑定为
         绑定者并回提示,后续仅该 OpenID 有效;allowFrom 为显式列表则按列表)。 */
import { createHash } from 'node:crypto';
import { db } from '../../db.js';
import { executeWxCommand } from '../exec.js';
import { finalize } from '../render.js';
export const testmpAdapter = {
    channel: 'testmp',
};
/* C1 通道令牌:存 wx_bridge_config.secretEnc(通道级 token,负责人在测试号后台填同名 Token) */
export function testmpToken() {
    const r = db.prepare(`SELECT secretEnc FROM wx_bridge_config WHERE id = 1`).get();
    return r?.secretEnc ?? '';
}
export function verifySignature(query) {
    const token = testmpToken();
    const sig = query.signature ?? '';
    const ts = query.timestamp ?? '';
    const nonce = query.nonce ?? '';
    const echostr = query.echostr ?? '';
    if (!token)
        return { ok: false, reason: 'C1 通道令牌未配置(工作台微信联动卡填入测试号 Token)' };
    if (!sig || !ts || !nonce)
        return { ok: false, reason: 'missing params' };
    const expect = createHash('sha1').update([token, ts, nonce].sort().join('')).digest('hex');
    return sig === expect ? { ok: true, echostr } : { ok: false, reason: 'signature mismatch' };
}
/* 简易 XML 值提取(测试号入站结构固定,不做通用解析——零外部依赖口径) */
function xmlVal(xml, tag) {
    const m = new RegExp(`<${tag}><!\\[CDATA\\[([\\s\\S]*?)\\]\\]></${tag}>|<${tag}>([^<]*)</${tag}>`).exec(xml);
    return m ? (m[1] ?? m[2] ?? '') : '';
}
function escapeXml(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function textReply(to, from, content) {
    return `<xml><ToUserName><![CDATA[${to}]]></ToUserName><FromUserName><![CDATA[${from}]]></FromUserName><CreateTime>${Math.floor(Date.now() / 1000)}</CreateTime><MsgType><![CDATA[text]]></MsgType><Content><![CDATA[${content}]]></Content></xml>`;
}
/* allowFrom 白名单判定(OpenID 语义):'self' = 首条消息自动绑定为该 OpenID 并持久化;显式列表按包含判定 */
function allowOpenId(openId) {
    const cfg = db.prepare(`SELECT allowFrom, enabled FROM wx_bridge_config WHERE id = 1`).get();
    if (!cfg)
        return { ok: false };
    const af = cfg.allowFrom.trim();
    if (af === 'self') {
        if (!cfg.enabled)
            return { ok: false };
        /* 自动绑定:state 表已有该 OpenID 记录 = 已绑定;否则写入 */
        const has = db.prepare(`SELECT fromId FROM wx_bridge_state WHERE fromId = ?`).get(openId);
        if (!has)
            db.prepare(`INSERT INTO wx_bridge_state (fromId, sessionId, sessionState, updatedAt) VALUES (?,NULL,NULL,?)`)
                .run(openId, new Date().toISOString());
        return { ok: true };
    }
    const list = af.split(',').map(x => x.trim()).filter(Boolean);
    if (list.includes(openId))
        return { ok: true };
    return { ok: false };
}
/* 入站处理:XML → exec → 被动回复 XML;返回 null = 回空串(不回复,微信停止重试) */
export async function handleInbound(xml) {
    const toUser = xmlVal(xml, 'ToUserName'); // 公众号原始 ID(开发者微信号)
    const fromUser = xmlVal(xml, 'FromUserName'); // 订阅者 OpenID
    const msgType = xmlVal(xml, 'MsgType');
    const content = xmlVal(xml, 'Content');
    if (!fromUser)
        return null;
    if (msgType === 'event') {
        /* subscribe 事件:回欢迎提示(仅当启用);其余 event 忽略 */
        const ev = xmlVal(xml, 'Event');
        if (ev === 'subscribe') {
            const gate = allowOpenId(fromUser);
            if (!gate.ok)
                return textReply(fromUser, toUser, 'M10 AI HR 未对当前账号开放。');
            return textReply(fromUser, toUser, 'M10 AI HR 微信联动已就绪。发送「AIHR 帮助」查看可执行范围。');
        }
        return null;
    }
    if (msgType !== 'text')
        return textReply(fromUser, toUser, '仅支持文本指令。发送「AIHR 帮助」查看可执行范围。');
    if (!content.trim())
        return null;
    /* 启用检查(先于白名单:已绑定用户在未启用时也看到启用提示) */
    const cfg = db.prepare(`SELECT enabled FROM wx_bridge_config WHERE id = 1`).get();
    if (!cfg?.enabled)
        return textReply(fromUser, toUser, 'M10 AI HR 微信联动未启用,请到工作台能力入口开启。');
    /* 白名单(OpenID 对接 allowFrom) */
    const gate = allowOpenId(fromUser);
    if (!gate.ok)
        return textReply(fromUser, toUser, 'M10 AI HR 未对当前账号开放。');
    /* 重试去重:同一 OpenID 同内容 10 秒内已有 sent 记录 → 回空串(微信停止重试) */
    const recent = db.prepare(`SELECT id FROM wx_bridge_log WHERE fromId = ? AND rawText = ? AND deliverStatus = 'sent' AND createdAt >= ?`)
        .get(fromUser, content.slice(0, 500), new Date(Date.now() - 10000).toISOString());
    if (recent)
        return null;
    /* 指令执行(exec:触发词→四级→多轮;OpenID 即 fromId) */
    const maskSensitive = !!db.prepare(`SELECT maskSensitive FROM wx_bridge_config WHERE id = 1`).get()?.maskSensitive;
    let reply;
    let kind;
    try {
        const r = await executeWxCommand(content, fromUser, 'testmp');
        reply = r.reply;
        kind = r.kind;
    }
    catch (e) {
        reply = `【错误】${e.message}`;
        kind = 'error';
    }
    const out = finalize(reply, { mask: maskSensitive });
    db.prepare(`INSERT INTO wx_bridge_log (createdAt, channel, fromId, rawText, kind, replyDigest, deliverStatus, sessionId)
    VALUES (?,?,?,?,?,?,?,?)`)
        .run(new Date().toISOString(), 'testmp', fromUser, content.slice(0, 500), kind, out.slice(0, 200), 'sent', '');
    return textReply(fromUser, toUser, out);
}
