# dsh-hr — M10 AI HR 面板插件(DeepSeek Harness 插件,内嵌服务形态)

DeepSeek Harness 插件:在宿主侧栏提供「M10 AI HR」入口,面板经 `/dsh-hr` 同源前缀内嵌完整 HR 个人版应用(组织/员工/变动单/合同/预入职/简历/报表一体化)。**v0.2.0 起 HR 服务整体内嵌进插件包,装上即用,零外部依赖。**

## 形态(v0.2.0 内嵌服务)

- Host(`server/index.js`):向宿主 webServer 注册 `/dsh-hr` 前缀路由,剥前缀后分发给内嵌 express 应用(API + SPA 静态托管 + history 回退);数据目录缺省 `~/.dsh-hr-personal/data`(config.dataDir 可覆盖),卸载插件不丢数据。
- 服务(`server/dist/bundle.mjs`):esbuild 单文件打包(express/路由/node:sqlite 全内含,`dependencies` 为空);首次启动自动执行 `server/src/migrations/001~022` 迁移并种子基础数据(职级 G1-G5/职等 L1-L9 等)。
- 前端(`web-dist/`):预构建 SPA,文档请求经注入路由垫片在 `/dsh-hr` 前缀下正常工作。
- Client(`client.js`):`sidebar.panellist` 侧栏入口 + `main` 面板 iframe;locale 经 `ctx.locale` 官方通道注册(内置中文文案兜底)。

- Client(`client.js`):`sidebar.panellist` 侧栏入口 + `main` 面板 iframe;locale 经 `ctx.locale` 官方通道注册(内置中文文案兜底)。

## 安全口径(发布披露)

- **单用户本机形态**:内嵌服务仅监听宿主本地回环,面向单用户个人使用;HR API **无登录鉴权**,不做多租户/权限隔离。请勿将数据目录或服务端口暴露到公网/局域网。
- 敏感字段(手机/邮箱/出生日期/身份证)在「报表中心·导出申请」走审批+一次有效下载+SHA256 留痕控制;AI 对话取数为只读 SQL 并受白名单与关键字黑名单约束。

## 使用

1. Harness 插件市场安装(或本地 link 本仓库)后重启 Harness;要求 dsh 运行时 ≥0.2.1-rc.2(官方 master 版本;当前主要在 0.4 预览环境验证)
2. 侧栏「M10 AI HR」即用;数据落 `~/.dsh-hr-personal/data/hrnext.db`,随用随存

## 本包内容

- `server/index.js` — Host half:前缀注册与内嵌服务装配
- `server/dist/bundle.mjs` — 内嵌服务(esbuild 单文件)
- `server/src/migrations/` — SQLite 迁移(首次启动自动执行)
- `web-dist/` — 前端预构建产物
- `client.js` — Client half:侧栏入口与面板
- `cordis.patch.yml` — bundle patch(insert 注册,`routePrefix`/`dataDir` 可覆盖)
- `locale/zh.json`、`locale/en.json` — 插件元数据本地化
- `icon.png` — 侧栏/插件管理页图标

## 从源码重建服务 bundle

```bash
cd server
echo '{"name":"build","private":true,"type":"module","dependencies":{"express":"^4.21.2"}}' > package.json
npm install --omit=dev --no-audit --no-fund
node <esbuild>/bin/esbuild bundle-entry.mjs --bundle --platform=node --format=esm --outfile=dist/bundle.mjs \
  --banner:js="import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);"
rm -rf node_modules package.json package-lock.json
```

## 许可

[MIT](./LICENSE)
