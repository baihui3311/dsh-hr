# PROGRESS

## v0.2.0（2026-12-24）内嵌服务形态
- 背景：市场/GitHub 渠道把 v0.1.x 装到无 HR 服务的机器（如 HUAWEI 笔记本）上，代理形态探测 `127.0.0.1:8120` 失败 → 面板「HR 服务未就绪 HTTP 502」。代理形态天生要求每台机器先装 HR 服务，市场分发场景不成立 → 用户选定方案 A（内嵌服务形态）。
- 架构：HR 个人版服务整体打进插件包——`server/index.js`（apply 入口：设 HRNEXT_DB→动态 import→migrate→createHrApp→webServer.register 前缀路由）+ `server/dist/bundle.mjs`（esbuild 单文件：db/routes/express 全内含 1.4MB，banner createRequire 修 ESM 动态 require）+ `server/src/migrations/`（001~015）+ `web-dist/`（FE 预构建）。`dependencies` 保持空。
- 数据：`~/.dsh-hr-personal/data/hrnext.db`（config.dataDir 可覆盖），卸载插件不丢数据；首次启动迁移自动执行并种子 G1-G5/L1-L9。
- hr-app.js 两处 DSH 形态补丁：`/app` 与根 static 的 index.html 文档请求改走 serveIndex（补注入）；serveIndex 注入脚本补 history 路由垫片（stripPath/pushState/replaceState 前缀化，BP=spaPrefix+/app）。
- 移除：根目录代理形态 `index.js`、`config.baseUrl`；`status.failed` 文案补重启提示。
- 门禁：`node --check client.js/index.js/dist/bundle.mjs` 全过；mock harness 冒烟 6 项全绿（auth/me 200、jobgrades 含种子、/app 文档注入垫片+资源改写、SPA 路由、根文档）；服务 bundle 源=E:\shrgr\server 最新 dist（含职级职等行内编辑 PUT）。
- esbuild 重建方法见 README「从源码重建服务 bundle」。

## v0.1.0（2026-12-23）首次发布
- 形态：代理插件（面板 + 反向代理）。HR 服务为独立前置部署（E:\shrgr 下 `start.bat` 启动，端口 8120），插件本身零依赖（仅 node:http/https）。
- 命名：npm 包 `dsh-plugin-m10-hr-personal`（`dsh-hr` 在 npm 已被他人占用 0.0.2）；GitHub 仓 `baihui3311/dsh-hr`（家族惯例：短仓名 + `dsh-plugin-m10-*-personal` 包名，同 dsh-gauge）。
- 本次改动：
  - package.json 转 npm 发布形态：`private:false`、`repository`/`homepage` 指回本仓、`files` 白名单、`dependencies:{}`、engines 双声明（node `>=22.13.0` + dsh `>=0.3.0-rc.1`）、exports 补 `./locale/*.json` 与 `./icon`。
  - client.js `__ModuleLoader__.load` 的 id 对齐包名（gauge 同口径）；NS / PANEL_ID / BASE 保持 `dsh-hr`（面板身份与 patch id 同值）。
  - cordis.patch.yml `name` 对齐包名（harness 据此解析包），`id: dsh-hr` 不变（面板 id = main 插槽 key = PANEL_ID）。
- 门禁：`node --check client.js`、`node --check index.js` 通过；`npm pack --dry-run` 核对 files 白名单。
- 本地安装同步：desktop profile 的依赖名与 bundles 条目同步改名并重新 link。
