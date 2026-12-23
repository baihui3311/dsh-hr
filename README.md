# dsh-hr — M10 AI HR 面板插件(DeepSeek Harness 本地插件)

DeepSeek Harness 的本地插件:在宿主侧栏提供「M10 AI HR」入口,通过 `/dsh-hr` 同源反向代理把宿主面板内嵌到本机 HR 个人版应用(组织/员工/单据/合同/报表一体化,数据为本机单文件 SQLite 库)。

## 形态

- 面板 + 反向代理(`index.js`):宿主 `/dsh-hr/*` 1:1 转发到 HR 服务 `http://127.0.0.1:8120`;`text/html` 响应缓冲注入前缀包装脚本与路由垫片,其余(SSE/大文件/静态资源)流式透传。
- 客户端(`client.js`):`sidebar.panellist` 侧栏入口 + `main` 面板 iframe 内嵌 SPA;locale 经 `ctx.locale` 官方通道注册(内置中文文案兜底)。

## 前置:HR 服务(HR-Next)

HR 服务不在本包内,需独立前置部署(独立运行,端口 8120;下文以 `<HR-Next>` 指代其安装目录):

- 启动:运行 `<HR-Next>\start.bat`(或 `<HR-Next>\server` 下 `set PORT=8120 && node dist\index.js`)
- 停止:运行 `<HR-Next>\stop-hr-8120.bat`

插件面板在 HR 服务未运行时显示 502 提示页,启动后刷新即可。

## 面板入口

Harness 侧栏「M10 AI HR」→ 主面板 iframe 加载 `/dsh-hr/app/`。

## 本包内容

- `index.js` — Host half:反向代理与注入
- `client.js` — Client half:侧栏入口与面板
- `cordis.patch.yml` — bundle patch(insert 注册,`baseUrl`/`routePrefix` 可覆盖)
- `locale/zh.json`、`locale/en.json` — 插件元数据本地化(meta.title/meta.description)
- `icon.png` — 侧栏/插件管理页图标
