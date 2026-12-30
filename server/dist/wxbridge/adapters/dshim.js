/* wxbridge/adapters/dshim.ts — E1 dsh-im 出站通知适配器(仅出站;入站不可达 D9/F11①)
   投递契约(D10):POST /api/dsh-im/delivery/messages exactKeys ['botId','targetId','text'] + format:'plain'|'markdown',
   ≤1MiB,1800 字符分段;主动发送依赖 context_token(用户近期互动)——失败回退「AIHR 状态」查询提示。
   宿主 web 端口每次启动随机轮换(F9):由 bundle-entry/环境变量 WX_DSHIM_PORT+WX_DSHIM_BOT_ID+WX_DSHIM_TARGET_ID 传入,不写死。
   期 1 已确认零外部依赖口径:原生 fetch,无 SDK。 */
import { finalize } from '../render.js';
const DSHIM_PORT = process.env.WX_DSHIM_PORT ?? '';
const DSHIM_BOT_ID = process.env.WX_DSHIM_BOT_ID ?? '';
const DSHIM_TARGET_ID = process.env.WX_DSHIM_TARGET_ID ?? '';
const DSHIM_MAX = 1800;
export function dshimAvailable() {
    return !!(DSHIM_PORT && DSHIM_BOT_ID && DSHIM_TARGET_ID);
}
/* 分段(1800 字符;与 dsh-im splitWeixinText 同口径) */
function splitText(text) {
    if (text.length <= DSHIM_MAX)
        return [text];
    const out = [];
    let cur = '';
    for (const line of text.split('\n')) {
        if ((cur + line + '\n').length > DSHIM_MAX) {
            if (cur)
                out.push(cur);
            cur = line + '\n';
        }
        else
            cur += line + '\n';
    }
    if (cur.trim())
        out.push(cur);
    return out.length ? out : [text.slice(0, DSHIM_MAX)];
}
/* 出站投递:返回 { ok, reason? };失败调用方回退「AIHR 状态」查询提示(D10) */
export async function dshimSend(text) {
    if (!dshimAvailable())
        return { ok: false, reason: 'dsh-im 出站未配置(需宿主环境变量 WX_DSHIM_PORT/BOT_ID/TARGET_ID)' };
    const segments = splitText(text);
    let lastErr = '';
    for (const seg of segments) {
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                const res = await fetch(`http://127.0.0.1:${DSHIM_PORT}/api/dsh-im/delivery/messages`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ botId: DSHIM_BOT_ID, targetId: DSHIM_TARGET_ID, text: seg, format: 'plain' }),
                });
                if (res.ok)
                    break;
                lastErr = `HTTP ${res.status}`;
            }
            catch (e) {
                lastErr = e.message;
            }
            if (attempt === 0)
                await new Promise(r => setTimeout(r, 500)); /* 重试退避 */
        }
        /* 段间失败即中止(后续段同样会失败) */
    }
    return { ok: !lastErr, reason: lastErr || undefined };
}
/* 慢任务/报表完成通知封装(自动脱敏+时间戳,与被动回复同 finalize 口径) */
export async function notifyResult(text) {
    return dshimSend(finalize(text, { mask: true }));
}
