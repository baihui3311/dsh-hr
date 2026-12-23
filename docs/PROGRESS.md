# PROGRESS

## v0.1.0（2026-12-23）首次发布
- 形态：代理插件（面板 + 反向代理）。HR 服务为独立前置部署（E:\shrgr 下 `start.bat` 启动，端口 8120），插件本身零依赖（仅 node:http/https）。
- 命名：npm 包 `dsh-plugin-m10-hr-personal`（`dsh-hr` 在 npm 已被他人占用 0.0.2）；GitHub 仓 `baihui3311/dsh-hr`（家族惯例：短仓名 + `dsh-plugin-m10-*-personal` 包名，同 dsh-gauge）。
- 本次改动：
  - package.json 转 npm 发布形态：`private:false`、`repository`/`homepage` 指回本仓、`files` 白名单、`dependencies:{}`、engines 双声明（node `>=22.13.0` + dsh `>=0.3.0-rc.1`）、exports 补 `./locale/*.json` 与 `./icon`。
  - client.js `__ModuleLoader__.load` 的 id 对齐包名（gauge 同口径）；NS / PANEL_ID / BASE 保持 `dsh-hr`（面板身份与 patch id 同值）。
  - cordis.patch.yml `name` 对齐包名（harness 据此解析包），`id: dsh-hr` 不变（面板 id = main 插槽 key = PANEL_ID）。
- 门禁：`node --check client.js`、`node --check index.js` 通过；`npm pack --dry-run` 核对 files 白名单。
- 本地安装同步：desktop profile 的依赖名与 bundles 条目同步改名并重新 link。
