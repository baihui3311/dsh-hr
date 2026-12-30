/* wxbridge/exec.ts — 指令执行核心(设计稿 §3.1 触发词/§3.2 四级/§3.4 多轮状态机/§8.2 档位)
   通道无关:输入文本+fromId,输出回传文本;与 AiWorkbench send() 分流同口径。
   复用 ai-menu.ts(matchAiFunc)/report-service.ts(monthlyReport)/bill-service.ts(resolve/prepare/submit)与 chat-service.ts(chatOnce),不重复实现。 */
import { db } from '../db.js';
import { matchAiFunc } from '../ai/ai-menu.js';
import { monthlyReport } from '../ai/report-service.js';
import { resolveEmployee, prepareBill, submitBill } from '../ai/bill-service.js';
import { chatOnce } from '../ai/chat-service.js';
import { renderHelp, renderStatus, renderMenu, renderMenuCandidates, renderReport, renderError } from './render.js';
const WORKBENCH_BASE = process.env.WXBRIDGE_BASE_URL || 'http://127.0.0.1:8120';
export function getBridgeConfig() {
    const r = db.prepare(`SELECT enabled, channel, triggers, allowFrom, cmdLevel, maskSensitive FROM wx_bridge_config WHERE id = 1`).get();
    return r ?? { enabled: 0, channel: 'local', triggers: 'AIHR,AI HR,M10,M10HR,@AIHR', allowFrom: 'self', cmdLevel: 0, maskSensitive: 1 };
}
/* 触发词识别(§3.1):开头命中(去前后空白;大小写不敏感);触发词后的剩余文本为指令体 */
function stripTrigger(text, triggers) {
    const t = text.trim();
    const sorted = [...triggers].sort((a, b) => b.trim().length - a.trim().length);
    for (const trig of sorted) {
        const k = trig.trim();
        if (!k)
            continue;
        if (t.toLowerCase().startsWith(k.toLowerCase())) {
            let rest = t.slice(k.length);
            // 去掉触发词后紧随的空白与标点(冒号/冒号)
            rest = rest.replace(/^[\s:：,，]+/, '');
            return rest.trim();
        }
    }
    return null;
}
/* 白名单(§8.2):allowFrom='self'→仅绑定者(fromId='self');否则逗号分隔 wxid 列表 */
function allowFromOk(fromId, allowFrom) {
    const af = allowFrom.trim();
    /* 通道适配器(testmp)预绑定的 OpenID 已写入 state 表——视为白名单成员(§8.2 allowFrom='self' 的 C1 语义) */
    const bound = db.prepare(`SELECT fromId FROM wx_bridge_state WHERE fromId = ?`).get(fromId);
    if (bound)
        return true;
    if (af === 'self')
        return fromId === 'self' || fromId === '';
    return af.split(',').map(x => x.trim()).filter(Boolean).includes(fromId);
}
/* 报表意图(与前端 parseReportIntent 同口径):含「报表/月度人力」关键词;年月解析缺省上月 */
function parseReportIntent(text) {
    if (!text.includes('报表') && !text.includes('月度人力'))
        return null;
    const ym = text.match(/(\d{4})\s*年\s*(\d{1,2})\s*月/);
    if (ym)
        return { year: Number(ym[1]), month: Number(ym[2]) };
    const mo = text.match(/(\d{1,2})\s*月/);
    if (mo) {
        const m = Number(mo[1]);
        const y = m > new Date().getMonth() + 1 ? new Date().getFullYear() - 1 : new Date().getFullYear();
        return { year: y, month: m };
    }
    const now = new Date();
    const pm = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    return { year: pm.getFullYear(), month: pm.getMonth() + 1 };
}
/* 办单意图(与前端 BILL_INTENTS 同口径):9 类关键词;supported 四类可对话办理 */
const BILL_INTENTS = [
    { kind: 'regular', label: '转正申请单', kws: ['转正'], supported: true },
    { kind: 'contract-renew', label: '合同续签申请单', kws: ['续签'], supported: true },
    { kind: 'contract-sign', label: '合同新签申请单', kws: ['新签'], supported: false },
    { kind: 'contract-change', label: '合同变更申请单', kws: ['变更'], supported: false },
    { kind: 'contract-end', label: '合同终止申请单', kws: ['终止'], supported: false },
    { kind: 'contract-free', label: '合同解除申请单', kws: ['解除'], supported: false },
    { kind: 'resign', label: '离职申请单', kws: ['离职', '辞职', 'resign', 'resignation'], supported: true },
    { kind: 'retire', label: '退休申请单', kws: ['退休', 'retire', 'retirement'], supported: true },
    { kind: 'transfer', label: '调动申请单', kws: ['调动', '调岗', 'transfer'], supported: false },
];
function parseBillIntent(text) {
    for (const it of BILL_INTENTS)
        if (it.kws.some(k => text.includes(k)))
            return it;
    return null;
}
function extractEmpKw(text) {
    const m = text.match(/给\s*([\u4e00-\u9fa50-9A-Za-z]{2,12}?)\s*(?=(?:办理|发起|申请|续签|做))/);
    if (m)
        return m[1].trim();
    const m2 = text.match(/(?:帮|为)\s*([\u4e00-\u9fa50-9A-Za-z]{2,12})\s*(?:办理|发起|申请|续签)/);
    if (m2)
        return m2[1];
    const en = text.match(/(?:for|to)\s+([A-Za-z0-9 ]{2,30}?)(?:[,.?!]|$)/i);
    return en ? en[1].trim() : null;
}
function loadState(fromId) {
    const r = db.prepare(`SELECT sessionId, sessionState FROM wx_bridge_state WHERE fromId = ?`).get(fromId);
    return { sessionId: r?.sessionId ?? null, sessionState: r?.sessionState ? JSON.parse(r.sessionState) : null };
}
function saveState(fromId, sessionId, state) {
    db.prepare(`INSERT INTO wx_bridge_state (fromId, sessionId, sessionState, updatedAt) VALUES (?,?,?,?)
    ON CONFLICT(fromId) DO UPDATE SET sessionId = excluded.sessionId, sessionState = excluded.sessionState, updatedAt = excluded.updatedAt`)
        .run(fromId, sessionId, state ? JSON.stringify(state) : null, new Date().toISOString());
}
export async function executeWxCommand(rawText, fromId, channel) {
    const cfg = getBridgeConfig();
    /* 白名单之外任何消息忽略(§3.1/§8.2):不回复不记录 */
    if (!allowFromOk(fromId, cfg.allowFrom))
        return { handled: false, reply: '', sessionId: null, kind: 'ignored' };
    const st = loadState(fromId);
    const done = (reply, kind, clearState = false, sessionId = st.sessionId) => {
        if (clearState)
            saveState(fromId, sessionId, null);
        return { handled: true, reply, sessionId, kind };
    };
    try {
        /* ---- 多轮态:任务进行中的续聊消息不经触发词门(§3.4——回复是裸日期/序号/确认词) ---- */
        if (st.sessionState) {
            const t = st.sessionState;
            const body = rawText.trim();
            if (t.step === 'menu-pick') {
                const idx = parseInt(body, 10);
                const hit = t.hits?.[idx - 1];
                if (hit)
                    return done(renderMenu(hit), 'menu', true);
                /* 非序号 → 清选择态,按新指令继续(落触发词识别) */
                saveState(fromId, st.sessionId, null);
            }
            else if (t.step === 'bill') {
                if (t.candidates && !t.headId) {
                    const idx = parseInt(body, 10);
                    const cand = t.candidates[idx - 1];
                    if (cand) {
                        const pr = prepareBill(t.kind, cand.headId);
                        if (pr.error)
                            return done(`【错误】${pr.error}`, 'bill', true);
                        t.headId = cand.headId;
                        t.empLabel = pr.empLabel ?? cand.name;
                        t.prefilled = pr.prefilled;
                        t.missing = pr.missing;
                        t.missingKeys = pr.missingKeys;
                        t.candidates = undefined;
                        saveState(fromId, st.sessionId, t);
                        const lines = Object.entries(t.prefilled).map(([k, v]) => `· ${k}:${v}`);
                        return done(`【${t.label}】已自动带出现值:\n${lines.join('\n')}\n\n以下必填项请逐项提供(一次答一项,可用逗号一次给多项):\n${t.missing.map((m, i) => `${i + 1}. ${m}`).join('\n')}\n\n随时回复「取消」退出办理。`, 'bill');
                    }
                    const rr = resolveEmployee(body);
                    if (!rr.candidates.length)
                        return done(`未找到匹配「${body}」的员工。请提供员工编码或姓名,或回复「取消」。`, 'bill');
                    t.candidates = rr.candidates;
                    saveState(fromId, st.sessionId, t);
                    return done(`匹配到 ${rr.candidates.length} 名员工:\n${rr.candidates.map((c, i) => `${i + 1}. ${c.code} ${c.name}(${c.posName ?? '—'})`).join('\n')}\n回复序号选择,或回复「取消」。`, 'bill');
                }
                if (t.awaitConfirm) {
                    if (/^(取消|退出|不办了)/.test(body)) {
                        saveState(fromId, st.sessionId, null);
                        return done('已取消当前单据办理。', 'bill', true);
                    }
                    let mode = 'draft';
                    if (/(生效|3)/.test(body))
                        mode = 'effect';
                    else if (/(工作流|提交|2)/.test(body))
                        mode = 'submit';
                    else if (/(草稿|1)/.test(body))
                        mode = 'draft';
                    else
                        return done('请回复:生成草稿 / 提交工作流 / 提交并生效(或「取消」退出)。', 'bill');
                    /* 档位约束(§8.2 D3):L0 仅草稿;L1 +提交工作流;effect 微信侧永久禁用 */
                    if (mode === 'effect')
                        return done('「提交并生效」在微信侧永久禁用(安全档位 L2 口径)。请回复【生成草稿】或【提交工作流】,生效请在工作台单据页走审批。', 'bill');
                    if (mode === 'submit' && cfg.cmdLevel < 1)
                        return done('当前权限档位 L0 仅支持「生成草稿」;「提交工作流」需在工作台「微信联动」卡显式开启 L1。', 'bill');
                    const fields = { ...(t.fields ?? {}) };
                    delete fields['__awaitConfirm'];
                    const r = await submitBill(t.kind, t.headId, fields, mode);
                    if (!r.ok)
                        return done(`【错误】校验未通过:\n${r.errors.join('\n')}\n\n可直接回复修正值(按之前缺项顺序),或回复「取消」退出。`, 'bill');
                    const stText = r.status === 1 ? '草稿' : r.status === 2 ? '待审批' : `状态${r.status}`;
                    saveState(fromId, st.sessionId, null);
                    return done(`✔ 【${t.label}】${mode === 'draft' ? '草稿已创建' : '已提交工作流'}\n单据编号:${r.billNo} · 当前状态:${stText}\n${mode === 'draft' ? '可到对应单据页继续编辑后提交。' : '台账/档案将随单据生效自动更新;如需撤销请到单据中心执行反审批。'}`, 'bill', false, st.sessionId);
                }
                /* 补字段态(逗号/分号拆分依次填充,与前端 handleBillInput 同规则) */
                const parts = body.split(/[，,;；]/).map(x => x.trim()).filter(x => x.length > 0);
                for (const p of parts) {
                    if (!t.missingKeys?.length)
                        break;
                    const key = t.missingKeys[0];
                    (t.fields ??= {})[key] = p;
                    t.missingKeys.shift();
                    t.missing?.shift();
                }
                if ((t.missing?.length ?? 0) > 0) {
                    saveState(fromId, st.sessionId, t);
                    return done(`收到。还差 ${t.missing.length} 项:\n${t.missing.map((m, i) => `${i + 1}. ${m}`).join('\n')}`, 'bill');
                }
                (t.fields ??= {})['__awaitConfirm'] = '1';
                t.awaitConfirm = true;
                saveState(fromId, st.sessionId, t);
                const canSubmit = cfg.cmdLevel >= 1;
                return done('信息已齐全。回复:【生成草稿】/【提交工作流】/' + (canSubmit ? '(或【提交并生效】——微信侧禁用)' : '(生成草稿后到单据页走审批)'), 'bill');
            }
        }
        /* ---- 启用检查(多轮态之后:未启用时不受理新指令) ---- */
        if (!cfg.enabled)
            return { handled: true, reply: '【错误】微信联动未启用,请到工作台能力入口开启。', sessionId: null, kind: 'error' };
        /* ---- 触发词识别(§3.1):未命中一律忽略,不回复不记录 ---- */
        const body = stripTrigger(rawText, cfg.triggers.split(',').map(x => x.trim()));
        if (body === null)
            return { handled: false, reply: '', sessionId: null, kind: 'ignored' };
        /* 帮助/菜单(§3.1 帮助指令) */
        if (!body || /^(帮助|菜单|menu|功能)$/i.test(body)) {
            return done(renderHelp(`${WORKBENCH_BASE}/ai`), 'help');
        }
        /* 状态指令 */
        if (/^(状态|微信状态|联动状态)$/.test(body)) {
            const lastLog = db.prepare(`SELECT createdAt, kind, replyDigest FROM wx_bridge_log ORDER BY id DESC LIMIT 1`).get();
            return done(renderStatus(cfg, st.sessionId, lastLog ?? null), 'help');
        }
        /* 取消/退出(§3.4) */
        if (/^(取消|退出|不办了)$/.test(body)) {
            if (st.sessionState)
                return done('已取消当前单据办理。', 'bill', true);
            return done('当前没有进行中的任务。', 'help');
        }
        /* ---- 多轮:菜单序号选择态 ---- */
        if (st.sessionState?.step === 'menu-pick') {
            const idx = parseInt(body, 10);
            const hit = st.sessionState.hits?.[idx - 1];
            if (hit)
                return done(renderMenu(hit), 'menu', true);
            /* 非序号 → 退出选择态,按新指令继续四级解析(落到下方) */
            saveState(fromId, st.sessionId, null);
        }
        /* ---- 多轮:单据办理态(§3.4 状态机) ---- */
        if (st.sessionState?.step === 'bill') {
            const t = st.sessionState;
            /* 员工候选选择态 */
            if (t.step === 'bill' && t.candidates && !t.headId) {
                const idx = parseInt(body, 10);
                const cand = t.candidates[idx - 1];
                if (cand) {
                    const pr = prepareBill(t.kind, cand.headId);
                    if (pr.error)
                        return done(`【错误】${pr.error}`, 'bill', true);
                    t.headId = cand.headId;
                    t.empLabel = pr.empLabel ?? cand.name;
                    t.prefilled = pr.prefilled;
                    t.missing = pr.missing;
                    t.missingKeys = pr.missingKeys;
                    t.step = 'bill';
                    t.candidates = undefined;
                    saveState(fromId, st.sessionId, t);
                    const lines = Object.entries(t.prefilled).map(([k, v]) => `· ${k}:${v}`);
                    return done(`【${t.label}】已自动带出现值:\n${lines.join('\n')}\n\n以下必填项请逐项提供(一次答一项,可用逗号一次给多项):\n${t.missing.map((m, i) => `${i + 1}. ${m}`).join('\n')}\n\n随时回复「取消」退出办理。`, 'bill');
                }
                /* 非序号文本:当作新的员工关键词重试 resolve */
                const rr = resolveEmployee(body);
                if (!rr.candidates.length)
                    return done(`未找到匹配「${body}」的员工。请提供员工编码或姓名,或回复「取消」。`, 'bill');
                if (rr.exact) {
                    st.sessionState.candidates = undefined;
                    saveState(fromId, st.sessionId, st.sessionState);
                    return done(`请回复序号选择,或回复「取消」。`, 'bill');
                }
                st.sessionState.candidates = rr.candidates;
                saveState(fromId, st.sessionId, st.sessionState);
                return done(`匹配到 ${rr.candidates.length} 名员工:\n${rr.candidates.map((c, i) => `${i + 1}. ${c.code} ${c.name}(${c.posName ?? '—'})`).join('\n')}\n回复序号选择,或回复「取消」。`, 'bill');
            }
            /* 确认态 */
            if (t.awaitConfirm) {
                let mode = 'draft';
                if (/(生效|3)/.test(body))
                    mode = 'effect';
                else if (/(工作流|提交|2)/.test(body))
                    mode = 'submit';
                else if (/(草稿|1)/.test(body))
                    mode = 'draft';
                else
                    return done('请回复:生成草稿 / 提交工作流 / 提交并生效(或「取消」退出)。', 'bill');
                /* 档位约束(§8.2 D3):L0 仅草稿;L1 +提交工作流;effect 微信侧永久禁用 */
                if (mode === 'effect')
                    return done('「提交并生效」在微信侧永久禁用(安全档位 L2 口径)。请回复【生成草稿】或【提交工作流】,生效请在工作台单据页走审批。', 'bill');
                if (mode === 'submit' && cfg.cmdLevel < 1)
                    return done(`当前权限档位 L0 仅支持「生成草稿」;「提交工作流」需在工作台「微信联动」卡显式开启 L1。`, 'bill');
                const fields = { ...(t.fields ?? {}) };
                delete fields['__awaitConfirm'];
                return (async () => {
                    const r = await submitBill(t.kind, t.headId, fields, mode);
                    if (!r.ok)
                        return done(`【错误】校验未通过:\n${r.errors.join('\n')}\n\n可直接回复修正值(按之前缺项顺序),或回复「取消」退出。`, 'bill');
                    const stText = r.status === 1 ? '草稿' : r.status === 2 ? '待审批' : `状态${r.status}`;
                    saveState(fromId, st.sessionId, null);
                    return done(`✔ 【${t.label}】${mode === 'draft' ? '草稿已创建' : '已提交工作流'}\n单据编号:${r.billNo} · 当前状态:${stText}\n${mode === 'draft' ? '可到对应单据页继续编辑后提交。' : '台账/档案将随单据生效自动更新;如需撤销请到单据中心执行反审批。'}`, 'bill', false, st.sessionId);
                })();
            }
            /* 补字段态(逗号/分号拆分依次填充,与前端 handleBillInput 同规则) */
            const parts = body.split(/[，,;；]/).map(x => x.trim()).filter(x => x.length > 0);
            for (const p of parts) {
                if (!t.missingKeys?.length)
                    break;
                const key = t.missingKeys[0];
                (t.fields ??= {})[key] = p;
                t.missingKeys.shift();
                t.missing?.shift();
            }
            if ((t.missing?.length ?? 0) > 0) {
                saveState(fromId, st.sessionId, t);
                return done(`收到。还差 ${t.missing.length} 项:\n${t.missing.map((m, i) => `${i + 1}. ${m}`).join('\n')}`, 'bill');
            }
            (t.fields ??= {})['__awaitConfirm'] = '1';
            t.awaitConfirm = true;
            saveState(fromId, st.sessionId, t);
            const canSubmit = cfg.cmdLevel >= 1;
            return done('信息已齐全。回复:【生成草稿】/【提交工作流】/' + (canSubmit ? '(或【提交并生效】——微信侧禁用)' : '(生成草稿后到单据页走审批)'), 'bill');
        }
        /* ---- 无会话态:分流(与工作台 send() 同口径 §3.2;L2 报表意图优先于 L1——菜单名「报表中心」与报表关键词重叠,按设计稿验收「AIHR 报表→回文本摘要」口径) ---- */
        /* L2 报表意图 */
        const reportIntent = parseReportIntent(body);
        if (reportIntent) {
            const r = monthlyReport(reportIntent.year, reportIntent.month);
            return done(renderReport(r), 'report');
        }
        /* L1 菜单直达:微信快捷形态「AIHR 打开<关键词>」——剥「打开」动词后匹配(工作台无此步,桥侧菜单直达的自然延伸) */
        const menuKw = body.replace(/^打开\s*/, '').trim();
        const menuHits = matchAiFunc(menuKw);
        if (menuHits.length === 1)
            return done(renderMenu(menuHits[0]), 'menu');
        if (menuHits.length > 1) {
            saveState(fromId, st.sessionId, { step: 'menu-pick', hits: menuHits.map(h => ({ name: h.name, to: h.to })) });
            return done(renderMenuCandidates(menuHits.map(h => ({ name: h.name, to: h.to }))), 'menu');
        }
        /* L3 办单意图 */
        const intent = parseBillIntent(body);
        if (intent) {
            if (!intent.supported) {
                return done(`【${intent.label}】暂不支持对话办理,请到对应页面操作。可对我说「打开员工变动管理」或「打开劳动合同台账」直达页面。`, 'bill');
            }
            const empKw = extractEmpKw(body);
            if (!empKw) {
                saveState(fromId, st.sessionId, { step: 'bill', kind: intent.kind, label: intent.label });
                return done(`好的,为你发起【${intent.label}】。请提供员工编码或姓名(如:DP000132 或 张小柳)。`, 'bill');
            }
            const rr = resolveEmployee(empKw);
            if (!rr.candidates.length) {
                saveState(fromId, st.sessionId, { step: 'bill', kind: intent.kind, label: intent.label });
                return done(`未找到匹配「${empKw}」的员工。请提供员工编码或姓名,或回复「取消」。`, 'bill');
            }
            if (rr.exact) {
                const pr = prepareBill(intent.kind, rr.exact.headId);
                if (pr.error)
                    return done(`【错误】${pr.error}`, 'bill');
                saveState(fromId, st.sessionId, { step: 'bill', kind: intent.kind, label: intent.label, headId: rr.exact.headId, empLabel: pr.empLabel ?? rr.exact.name, prefilled: pr.prefilled, missing: pr.missing, missingKeys: pr.missingKeys, fields: {} });
                const lines = Object.entries(pr.prefilled).map(([k, v]) => `· ${k}:${v}`);
                return done(`【${intent.label}】已自动带出现值:\n${lines.join('\n')}\n\n以下必填项请逐项提供(一次答一项,可用逗号一次给多项):\n${pr.missing.map((m, i) => `${i + 1}. ${m}`).join('\n')}\n\n随时回复「取消」退出办理。`, 'bill');
            }
            saveState(fromId, st.sessionId, { step: 'bill', kind: intent.kind, label: intent.label, candidates: rr.candidates });
            return done(`匹配到 ${rr.candidates.length} 名员工:\n${rr.candidates.map((c, i) => `${i + 1}. ${c.code} ${c.name}(${c.posName ?? '—'})`).join('\n')}\n回复序号选择,或回复「取消」。`, 'bill');
        }
        /* L4 问答兜底(sessionId 与工作台共享 ai_session;未配 Key 回引导文案) */
        return (async () => {
            let sid = st.sessionId;
            const r = await chatOnce({ sessionId: sid, content: body, mountMemory: true, mountKnowledge: true, mountSkill: true });
            if (!sid) {
                sid = r.sessionId;
                db.prepare(`UPDATE ai_session SET title = ? WHERE id = ?`).run(`微信 · ${body.slice(0, 16)}`, sid);
            }
            saveState(fromId, sid, st.sessionState);
            return done(`【结果】${r.reply}`, 'chat', false, sid);
        })();
    }
    catch (e) {
        return done(renderError(`${e.code ?? 'BRIDGE_ERROR'}：${e.message}`), 'error');
    }
}
