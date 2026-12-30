/* wxbridge/render.ts — 回传格式化(通道无关,设计稿 §5.1)+脱敏钩子(§8.3)
   主格式:纯文本+emoji 分节;超 1800 字符截断+工作台链接;结尾附来源时间戳。 */
const TRUNCATE_LIMIT = 1800;
/* 脱敏钩子:身份证/手机号/银行卡正则打码(工作台内不打码,微信通道打码,配置可关 §8.3) */
export function maskSensitive(text) {
    return text
        .replace(/(\d{3})\d{11}(\d{3}[Xx\d])?/g, (m, a, b) => (b ? `${a}*************${b}` : `${a}**********`))
        .replace(/(?<!\d)(1[3-9]\d)\d{4}(\d{4})(?!\d)/g, '$1****$2')
        .replace(/(?<!\d)(\d{4})\d{8,12}(\d{4})(?!\d)/g, '$1**********$2');
}
/* 截断:超 1800 字符 + 工作台链接 */
export function truncateForChannel(text, workbenchUrl) {
    if (text.length <= TRUNCATE_LIMIT)
        return text;
    const cut = text.slice(0, TRUNCATE_LIMIT);
    return workbenchUrl ? `${cut}\n…(完整结果见工作台:${workbenchUrl})` : `${cut}\n…(完整结果见工作台)`;
}
/* 来源时间戳尾缀 */
export function stampTail(source = 'M10 AI HR') {
    const d = new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `— ${source} · ${hh}:${mm}`;
}
export function finalize(text, opts = {}) {
    let t = opts.mask ? maskSensitive(text) : text;
    t = truncateForChannel(t, opts.workbenchUrl);
    return `${t}\n${stampTail()}`;
}
export function renderError(errText) {
    return `【错误】${errText}`;
}
export function renderHelp(workbenchUrl, replayUrl) {
    const lines = [
        '【菜单】M10 AI HR 微信联动 · 当前可执行范围:',
        '· 功能直达:「AIHR 打开<功能名>」(如:AIHR 打开员工档案 / AIHR 报表中心)',
        '· 月度报表:「AIHR 报表」(缺省上月;可带年月,如:AIHR 报表 2025年12月)',
        '· 单据办理(草稿):「AIHR 给<员工编码或姓名>办理离职/退休/转正」「AIHR 给<姓名>续签合同」——逐项追问补齐后回复【生成草稿】',
        '· 自由问答:「AIHR <问题>」(需配置大模型 Key;菜单/报表/办单不依赖)',
        '· 帮助/状态:AIHR 帮助 · AIHR 状态 · AIHR 取消(终止办理)',
        '说明:本助手不执行「开发/修改系统功能」类诉求;招聘执行类请用简历采集/筛选页面。',
    ];
    if (replayUrl)
        lines.push(`指令重放(浏览器打开直达工作台):${replayUrl}`);
    else if (workbenchUrl)
        lines.push(`工作台:${workbenchUrl}/ai`);
    return lines.join('\n');
}
export function renderStatus(cfg, sessionId, lastLog) {
    const lv = cfg.cmdLevel === 0 ? 'L0 查询+导航(办单仅到草稿)' : cfg.cmdLevel === 1 ? 'L1 +提交工作流' : 'L1(生效档微信侧永久禁用)';
    const lines = [
        '【状态】微信联动',
        `· 开关:${cfg.enabled ? '已启用' : '未启用'} · 通道:${cfg.channel}`,
        `· 权限档位:${lv}`,
        `· 会话:${sessionId ?? '(暂无,首轮问答后创建)'}`,
    ];
    if (lastLog)
        lines.push(`· 最近指令:${lastLog.createdAt.slice(0, 16)} · ${lastLog.kind} · ${lastLog.replyDigest.slice(0, 40)}`);
    else
        lines.push('· 最近指令:(暂无)');
    return lines.join('\n');
}
export function renderMenu(item) {
    return `【结果】已定位功能:${item.name}\n浏览器打开直达:${item.to}\n(或回复序号选择候选)`;
}
export function renderMenuCandidates(hits) {
    const lines = hits.map((h, i) => `${i + 1}. ${h.name}(${h.to})`);
    return `【菜单】匹配到 ${hits.length} 个功能:\n${lines.join('\n')}\n回复序号选择,或细化关键词。`;
}
export function renderReport(r) {
    const lines = [
        `【报表】月度人力 · ${r.year}-${String(r.month).padStart(2, '0')}`,
        ...r.rows.map(row => `· ${row.metric}:${row.value}`),
        '用工状态分布:' + r.dist.slice(0, 6).map(d => `${d.state} ${d.count}`).join(' / '),
        '说明:完整 xlsx 请在工作台报表中心导出。',
    ];
    return lines.join('\n');
}
