# Changelog

所有对外可见的变更记录于此，格式遵循 Keep a Changelog，版本语义遵循 SemVer。

## [0.1.0] - 2026-12-23

### Added
- 首次发布：侧栏新增「M10 AI HR」入口，main 面板经同源 `/dsh-hr` 前缀反向代理内嵌本机 HR 个人版应用（组织 / 员工 / 变动单 / 合同 / 预入职 / 简历 / 报表）。
- 代理策略：`/dsh-hr/*` 1:1 转发到 HR 服务（默认 `http://127.0.0.1:8120`，`config.baseUrl` 可覆盖）；`text/html` 响应缓冲并注入包装脚本（资源路径改写 + `/api` 请求前缀 + history 路由垫片），其余（静态资源 / SSE / 大文件）按上游头流式透传，上游失联时回 502 提示页。
- 官方 locale 通道：注册 `zh` 命名空间词典并绑定翻译，异常时降级内建文案。
- 官方 `slots.inject` 包裹形态注册 main 面板与 `sidebar.panellist` 侧栏入口（PNG 图标），插件卸载时级联清理。
- `cordis.patch.yml`：insert 注册插件实例（`config.baseUrl` / `config.routePrefix=/dsh-hr`）。
