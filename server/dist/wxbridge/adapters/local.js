/* wxbridge/adapters/local.ts — 方案 D 本机通道适配器(期 1 验证通道;设计稿 §2.1 通道适配层统一接口)
   本机通道无独立进程/协议:入站=POST /api/integrations/wx/command 同步 JSON(integrations.ts 直调 exec);
   出站=同步 JSON 响应。此处仅提供统一接口形态与实现占位,C1/A/E1 适配器随期 3/4 落地同一接口。 */
export const localAdapter = {
    channel: 'local',
    start() { },
    async sendText(_to, _text) { },
};
