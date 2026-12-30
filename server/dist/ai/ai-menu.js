/* ai-menu.ts — AI 工作台功能直达清单服务端单一事实源(设计稿 §9.1)
   与 web/packages/shell/src/aiMenu.ts 同源同口径(2026-12-28 复制同步;前端后续如改此清单须双向同步)。 */
export const AI_FUNCS = [
    { icon: '🏢', name: '组织架构', en: 'Org Structure', enk: 'org structure company department tree', group: '组织管理', to: '/org', kw: '组织 公司 部门 树 架构' },
    { icon: '💼', name: '职位', en: 'Positions', enk: 'position establishment post', group: '组织管理', to: '/org/positions', kw: '职位 编制 岗位' },
    { icon: '📊', name: '职级职等方案', en: 'Grade & Level Plan', enk: 'grade level plan scheme', group: '组织管理', to: '/org/gradeplan', kw: '职级 职等 方案' },
    { icon: '📥', name: '简历采集', en: 'Resume Collect', enk: 'resume collect fetch boss channel recruiting', group: '招聘简历', to: '/rec/collect', kw: '简历 抓取 boss 渠道 招聘' },
    { icon: '🔍', name: '简历筛选', en: 'Resume Screening', enk: 'resume screening filter', group: '招聘简历', to: '/rec/screen', kw: '简历 筛选 招聘' },
    { icon: '👤', name: '员工档案', en: 'Employee Profiles', enk: 'employee profile staff info query', group: '员工管理', to: '/emp', kw: '员工 档案 查询 信息' },
    { icon: '📝', name: '预入职管理', en: 'Pre-entry', enk: 'pre-entry prehire onboard pool pending', group: '员工管理', to: '/preentry', kw: '预入职 入职池 待入职' },
    { icon: '📋', name: '入职管理', en: 'Onboarding', enk: 'onboarding hire onboard bill', group: '员工管理', to: '/bills/hires', kw: '入职 单据 报到' },
    { icon: '📅', name: '员工变动管理', en: 'Employee Changes', enk: 'employee change transfer promotion resign retire', group: '员工管理', to: '/changes', kw: '变动 转正 调动 离职 退休 单据' },
    { icon: '🚫', name: '黑名单', en: 'Blacklist', enk: 'blacklist ban', group: '员工管理', to: '/blacklist', kw: '黑名单 禁用' },
    { icon: '📄', name: '劳动合同台账', en: 'Labor Contracts', enk: 'labor contract ledger', group: '合同管理', to: '/bills/contracts', kw: '劳动合同 台账 合同' },
    { icon: '📁', name: '其他合同台账', en: 'Other Contracts', enk: 'other contracts non-compete confidentiality ledger', group: '合同管理', to: '/bills/contracts/other', kw: '其他合同 竞业 保密 台账' },
    { icon: '✏️', name: '合同新签单', en: 'New Contract Sign', enk: 'contract sign new', group: '合同管理', to: '/bills/editor/contract-sign', kw: '新签 合同 签订' },
    { icon: '📆', name: '合同续签单', en: 'Contract Renew', enk: 'contract renew renewal', group: '合同管理', to: '/bills/editor/contract-renew', kw: '续签 合同' },
    { icon: '🔄', name: '合同变更单', en: 'Contract Change', enk: 'contract change modify', group: '合同管理', to: '/bills/editor/contract-change', kw: '变更 合同' },
    { icon: '⛔', name: '合同终止单', en: 'Contract End', enk: 'contract end terminate', group: '合同管理', to: '/bills/editor/contract-end', kw: '终止 合同' },
    { icon: '✂️', name: '合同解除单', en: 'Contract Release', enk: 'contract release rescind', group: '合同管理', to: '/bills/editor/contract-free', kw: '解除 合同' },
    { icon: '⭐', name: '转正单', en: 'Regularization', enk: 'regularization probation confirm', group: '员工管理', to: '/bills/editor/regular', kw: '转正 试用' },
    { icon: '↔️', name: '调动单', en: 'Transfer', enk: 'transfer move job change', group: '员工管理', to: '/bills/editor/transfer', kw: '调动 调岗 转岗' },
    { icon: '🚪', name: '离职单', en: 'Resignation', enk: 'resignation leave quit', group: '员工管理', to: '/bills/editor/resign', kw: '离职 辞职' },
    { icon: '🌅', name: '退休单', en: 'Retirement', enk: 'retirement retire', group: '员工管理', to: '/bills/editor/retire', kw: '退休' },
    { icon: '📈', name: '报表中心', en: 'Reports', enk: 'reports statistics analytics monthly report', group: '报表分析', to: '/reports', kw: '报表 统计 分析 月度' },
    { icon: '⚙️', name: '系统设置', en: 'Settings', enk: 'settings configuration system numbering', group: '系统管理', to: '/settings', kw: '设置 编号 配置 系统' },
];
/** 关键词→菜单匹配:中文/英文关键词均支持(名称/kw/英文名/enk);命中唯一直接返回;多命中返回列表(调用方出选择) */
export function matchAiFunc(kw) {
    const k = kw.trim().toLowerCase();
    if (!k)
        return [];
    const hits = AI_FUNCS.filter(f => f.name.toLowerCase().includes(k) || f.kw.includes(k)
        || f.en.toLowerCase().includes(k) || f.enk.includes(k));
    return hits;
}
