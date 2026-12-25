# dsh-hr 插件发布规范与安装报错规避手册

> 版本:1.4 · 日期:2026-12-25 · 适用:dsh-plugin-m10-hr-personal v0.2.6+
> 基于:实际踩坑 404/双轨/Dynamic require 三大问题的完整复盘

---

## 一、构建流程(逐步执行,不可跳步)

### 步骤 1:个人版服务端编译

```bash
cd E:\shrgr\server
npm install --no-audit --no-fund
npm run build
```

**产物**:`E:\shrgr\server\dist\` 目录(tsc 编译输出,含 hr-app.js/db.js/routes/)
**验证**:`dist/hr-app.js` 存在且 > 50KB

### 步骤 2:内嵌 bundle 重建(⚠️ 关键参数不可漏)

```bash
cd E:\deepseekharness\dsh-hr\server

node E:\shrgr\web\node_modules\@esbuild\win32-x64\esbuild.exe ^
  bundle-entry.mjs ^
  --bundle ^
  --platform=node ^
  --format=esm ^
  --outfile=dist/bundle.mjs ^
  --banner:js="import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);"
```

**⚠️ `--banner:js` 参数不能漏**

| 缺少 banner 的后果 | 原因 |
|---|---|
| `Dynamic require of "path" is not supported` | bundle 内 CJS 依赖(path/util/fs 等)的动态 require 在 ESM 上下文中无定义 |
| 插件激活后运行时崩溃 | Node ESM 不提供全局 require |
| 其他用户安装后功能异常 | express 等依赖内部有条件 require |

**banner 原理**:esbuild `--format=esm` 输出的 ESM 模块中,CJS 依赖的动态 require 调用不会被转换。banner 通过 `createRequire(import.meta.url)` 在 ESM 上下文中注入 CommonJS 的 require 函数,使这些调用正常运行。

**验证**:
```bash
grep -c "createRequire" dist/bundle.mjs
# 结果 ≥ 1 ✓
grep -c "display:none" dist/bundle.mjs
# 结果 ≥ 1 ✓
grep -c "basicdata" dist/bundle.mjs
# 结果 ≥ 1 ✓
```

### 步骤 3:前端产物刷新

```bash
# 从最新构建复制
xcopy /E /Y E:\shrgr\web\packages\shell\dist\* E:\deepseekharness\dsh-hr\web-dist\
```

**验证**:`web-dist/index.html` 存在,`web-dist/assets/` 内 JS/CSS 哈希与最新构建一致

### 步骤 4:迁移脚本同步

```bash
xcopy /E /Y E:\shrgr\server\src\migrations\* E:\deepseekharness\dsh-hr\server\src\migrations\
```

**验证**:迁移目录含 001–016 全部 SQL 文件

---

## 二、package.json 规范(逐字段核查)

### 必须有的字段

```json
{
  "name": "dsh-plugin-m10-hr-personal",
  "version": "0.2.3",
  "type": "module",
  "engines": {
    "node": ">=22.13.0",
    "dsh": ">=0.3.0-rc.1"
  },
  "exports": {
    ".": "./server/index.js",
    "./client": "./client.js"
  },
  "dsh": {
    "bundle": {
      "patch": "./cordis.patch.yml"
    },
    "client": {
      "platform": "web",
      "inject": [
        "@deepseek-ai/dsh-client-ui-layout",
        "@deepseek-ai/dsh-client-ui-sidebar"
      ]
    }
  },
  "files": [
    "index.js",
    "client.js",
    "server/",
    "web-dist/",
    "locale/",
    "cordis.patch.yml",
    "README.md",
    "CHANGELOG.md"
  ]
}
```

### ⛔ Critical:files 白名单必须包含 exports 引用的每一个文件

| 规则 | 原因 |
|---|---|
| `index.js` 必须在 files 数组里 | exports `"." → "./index.js"`,files 白名单漏它 = **包内没有主入口**,Harness import 即 `ERR_MODULE_NOT_FOUND`,插件无法激活(0.2.0–0.2.5 全中招,0.2.6 修复,commit a7a9b7e) |
| 逐项核对:exports 每个目标路径 ⊆ files 数组 | files 是 tarball 白名单,不在名单 = 不随包发布,即使仓库里存在 |

### ⛔ 禁止出现的字段/导出

| 禁止项 | 原因 | 后果 |
|---|---|---|
| `"./icon": "./icon.png"` 在 exports 中 | Harness web boot 将 icon.png 转 data URI 后 **当作 ES 模块 import**,Chromium 禁止 data: 模块导入 → `import failed` → **整个插件不激活** | 侧栏入口消失、面板 404、所有功能不可用 |
| `"./locale": ...` 在 exports 中 | **同一失败机制**(locale 资源同样被转数据 URI 当模块 import);v0.2.3 修复时与 icon 一并移除(commit c65c9ad) | 同上 |
| `"icon": "./icon.png"` 顶层字段 | 同上(部分加载器路径) | 同上 |
| `"main"` 字段指向 .js 文件 | 与 exports 冲突 | 加载歧义 |

### ✅ 正确的 exports(仅有两项)

```json
{
  ".": "./server/index.js",
  "./client": "./client.js"
}
```

---

## 三、入口文件 inject 声明规范(两个入口都必须有)

**两个入口同样适用**:
- 代理形态根入口 `index.js`(exports "." 指向它)
- 内嵌形态 `server/index.js`

### ⚠️ 每个入口文件顶部都必须声明(缺此行 = 面板 502/404)

```js
export const inject = ['webServer']
```

**根因**:cordis 加载器按此声明将 apply 调度到 webServer 服务就绪之后执行。若无声明,apply 立即执行,内部的 `ctx.inject(['webServer'], callback)` 回调被丢进已完成的作用域,**路由永远不会注册** → 面板健康检查失败。

**⚠️ 竞态陷阱(0.2.5 事故复盘,commit 3ad4320)**:缺声明时**不是必现**——若 apply 恰好先于 webServer 完成执行,回调正常排队,一切正常。代理形态因此"数周稳定",掩盖了缺陷;**插件重装/市场更新会打乱加载顺序**,竞态翻面后必现「HR 服务未就绪:HTTP 502」。结论:不能凭"现在能用"断定声明可有可无,两个入口都要补。

### apply 函数结构

```js
export async function apply(ctx, config = {}) {
  const spaPrefix = String(config.routePrefix ?? '/dsh-hr')
  const dataDir = String(config.dataDir ?? /* 默认路径 */)

  process.env.HRNEXT_DB = path.join(dataDir, 'hrnext.db')
  const bundle = await import('./dist/bundle.mjs')
  bundle.migrate()
  const { app, close } = bundle.createHrApp({ webDistDir, spaPrefix })

  ctx.inject(['webServer'], (scope) => {
    scope.effect(() => scope.webServer.register({
      kind: 'prefix',
      path: spaPrefix,
      handler: async (req, res) => { /* 前缀剥离 + 转发 */ },
    }))
  })

  ctx.effect(() => () => close())
  ctx.logger?.info?.('embedded HR ready')
  /* ⚠️ async apply 不能 return 普通对象(cordis 只接受 dispose 函数或 undefined) */
}
```

---

## 四、垫片与注入清单(构建产物必须包含)

在 `server/dist/bundle.mjs` 中逐项 grep 验证:

| # | 标识 | 最低命中数 | 功能 | 缺失后果 |
|---|---|---|---|---|
| 1 | `createRequire` | ≥ 1 | ESM 下 require 可用 | CJS 依赖运行时崩溃 |
| 2 | `display:none` | ≥ 1 | SPA 侧栏隐藏(无双轨) | 面板内出现 SPA 自身侧栏 |
| 3 | `stripPath` | ≥ 2 | SPA 跳转不丢 /dsh-hr 前缀 | 页面刷新 404 |
| 4 | `basicdata` | ≥ 1 | 基础数据维护端点 | 系统设置 404 |
| 5 | `fielddefs` | ≥ 1 | 字段定义端点 | 字段定义 404 |
| 6 | `reconcile` | ≥ 1 | 数据对账端点 | 数据对账 404 |
| 7 | `inject` 声明 | ≥ 1 | webServer 就绪调度(内嵌 bundle) | 路由不注册 |
| 8 | `export const inject`(根 index.js) | ≥ 1 | 代理形态入口的调度声明 | 面板「HR 服务未就绪 HTTP 502」 |

其中第 8 项检查的是仓库根 `index.js` 文件(不在 bundle 内):
```bash
grep -c "export const inject" index.js   # 代理形态根入口,≥ 1
```

---

## 五、迁移文件规范

| 迁移文件 | 功能 | 首次启动自动执行 |
|---|---|---|
| 001-init.sql | 基础表(dict_item/numbering/org_type/settings/wf_role 等) | ✓ |
| 002-emp.sql | 员工域(employee_head/employee/emp 子表) | ✓ |
| 003-dicts.sql | 字典种子(dict_type/dict_item 各类别选项) | ✓ |
| 004-emp-fix.sql | 员工修复 | ✓ |
| 005-settings.sql | 系统设置 + bill_config 种子(21 现行类) | ✓ |
| 006-bills.sql | 单据域(bill/bill_line/lifecycle_event) | ✓ |
| 007-contract-scope.sql | 合同域 | ✓ |
| 008-grade-seed.sql | 职级职等(⚠️ 种子已清空,文件保留编号) | ✓ |
| 009-infosets.sql | 信息集 | ✓ |
| 010-preentry-rec.sql | 预入职 + 简历采集域 | ✓ |
| 011-ai.sql | AI 域 | ✓ |
| 012-attachments.sql | 附件域 | ✓ |
| 013-org-sealed.sql | 组织封存标记 | ✓ |
| 014-basicdata.sql | dict_item 4 个级联关联字段列 | ✓ |
| 015-fielddefs.sql | sys_fielddef 自定义字段定义表 | ✓ |
| 016-dict-csf7demo.sql | 劳动合同主体字典类别 | ✓ |

**规则**:迁移文件按文件序自动执行,PRAGMA user_version 记录进度。新增迁移必须递增编号。

---

## 六、发布前 9 项强制检查

```bash
# 在 server/dist/bundle.mjs 上逐项执行
grep -c "createRequire"  → ≥ 1
grep -c "display:none"   → ≥ 1
grep -c "stripPath"      → ≥ 2
grep -c "basicdata"      → ≥ 1
grep -c "fielddefs"      → ≥ 1
grep -c "reconcile"      → ≥ 1
grep -c "inject"         → ≥ 1

# 第 8 项:仓库根 index.js(代理形态入口声明)
grep -c "export const inject" index.js → ≥ 1

# 第 9 项:npm pack 预检确认主入口随包(files 白名单含 index.js)
npm pack --dry-run | grep -c "index.js" → ≥ 1
```

**任何一项不过则禁止发布**。第 9 项的教训:0.2.0–0.2.5 打包预检只核了 bundle/迁移/前端,漏核 index.js,导致连续 6 个版本主入口缺失(0.2.6 修复)。

---

## 七、运行时验证清单(启动后逐项 curl)

```bash
PORT=<Harness端口>

# 1) 服务端路由(401=已注册需认证 ✓;404=未注册 ✗)
curl http://127.0.0.1:$PORT/dsh-hr/api/auth/me        → 401/200
curl http://127.0.0.1:$PORT/dsh-hr/app/               → 401/200

# 2) 垫片注入检查
curl http://127.0.0.1:$PORT/dsh-hr/app/ | grep -c "stripPath"    → ≥ 1
curl http://127.0.0.1:$PORT/dsh-hr/app/ | grep -c "display:none" → ≥ 1

# 3) 新端点
curl http://127.0.0.1:$PORT/dsh-hr/api/sys/basicdata/emp.Ethnicity/options → 200
curl http://127.0.0.1:$PORT/dsh-hr/api/sys/fielddefs?entity=emp.Employee   → 200
curl http://127.0.0.1:$PORT/dsh-hr/api/sys/reconcile                        → 200
```

---

## 八、常见报错速查表

| 报错信息 | 根因 | 修复 |
|---|---|---|
| `HR 服务未就绪:HTTP 404` | 服务端 cordis 模块未激活(缺 inject 声明/缺 banner/icon 导出) | 检查本手册 §2/§3/§4 |
| `Dynamic require of "X" is not supported` | bundle 缺 createRequire banner | 补 `--banner:js` 重建 |
| `Cannot read properties of undefined (reading 'ok')` | 端点返回缺 meta.ok 信封 | 检查 ok(res, data, meta) 调用 |
| 面板内出现 SPA 自身侧栏(双轨) | hide-side 注入缺失 | 确认 serveIndex 注入 hide-side CSS |
| SPA 跳转后刷新 404 | 缺 stripPath 路由垫片 | 确认 WRAP 脚本含 stripPath |
| 插件市场反复重装同一版本 | 版本号未变更(缓存未失效) | 升版本号(如 0.2.3 → 0.2.4)|
| `import failed: "data:image/png..."` | icon.png 被 web boot 当模块 import | 移除 exports 中的 ./icon 条目 |
| 面板显示「HR 服务未就绪:HTTP 502」(重启也时好时坏) | 代理形态根 index.js 缺 inject 声明,加载顺序竞态(重装/更新后易触发) | 补 `export const inject = ['webServer']`(§三,0.2.5 修复) |
| 激活报 `ERR_MODULE_NOT_FOUND: ./index.js` / 包内无主入口 | files 白名单漏 index.js,包里根本没有主入口 | files 数组补 index.js(§二,0.2.6 修复) |

---

## 九、数据隔离说明

| 环境 | 数据位置 | 说明 |
|---|---|---|
| 8120 个人版(独立服务) | `E:\shrgr\server\data\hrnext.db` | 独立 SQLite,与插件无关 |
| dsh-hr 插件(内嵌服务) | `~\.dsh-hr-personal\data\hrnext.db` | 独立 SQLite,装上即用 |
| 两者数据完全隔离,互不影响 |

---

## 十、历史踩坑完整记录

| 日期 | 问题 | 根因 | 修复 |
|---|---|---|---|
| 12-24 | 面板 404(内嵌形态) | server/index.js 缺 inject 声明 | 补 export const inject |
| 12-24 | Dynamic require 崩溃 | bundle 缺 createRequire banner | 补 --banner:js 重建 |
| 12-24 | 面板内双轨 | hide-side 注入缺失 | 补 hide-side CSS |
| 12-24 | SPA 跳转丢前缀 | stripPath 垫片缺失 | 补 history 垫片 |
| 12-24 | 基础数据 404 | 端点未实现 | 补 basicdata/fielddefs/reconcile |
| 12-24 | 数据对账 crash | 端点返回缺 meta.ok | 补 meta 信封 |
| 12-24 | npm 0.2.3 broken | 并行会话发布了有 bug 的内嵌形态 | 0.2.4 发布修复版替换 |
| 12-25 | 面板「HR 服务未就绪 HTTP 502」(重装后必现,重启时好时坏) | 代理形态 root index.js 缺 inject 声明,加载顺序竞态 | 0.2.5 补声明(commit 3ad4320) |
| 12-25 | npm/pnpm 安装的包内无主入口,激活即 ERR_MODULE_NOT_FOUND(0.2.0–0.2.5 全中) | files 白名单漏 index.js,连续 6 个版本主入口缺失 | 0.2.6 files 补 index.js(commit a7a9b7e) |
| 12-25 | 教训:打包预检漏核主入口 | §六 原检查单只核 bundle/迁移/前端,未核 index.js | 检查单扩为 9 项,新增 pack 主入口核验 |

---

## 十一、本机部署缓存与网络(Harness 侧排查)

仓库内容全对也可能装不上,问题常出在 Harness 本机这三处:

| 检查点 | 位置 | 症状 | 处理 |
|---|---|---|---|
| profile 补丁被重生成 | `C:\Users\Administrator\.dsh\profiles\desktop\cordis.patch.yml` | 市场/模型更新会重新生成此文件,**手动写入的 dsh-hr insert 条目被丢弃** → 插件不加载 | `grep "dsh-plugin-m10-hr-personal" <文件>` 验证存在;丢失则重新市场安装或手动补回 insert 条目 |
| 兼容性缓存过期 | `...\desktop\.dsh-market\discovery-github-compatibility-v1.json.journal` | 缓存里存着旧版本事实(如 0.1.0)→ 新版本被按旧结论拒绝 | 删除该 journal 文件,下次启动强制重新评估 |
| 安装中断重试/远端锁冲突 | `.dsh-market\state.json` + git 锁 | `cannot lock ref: is at XXX but expected YYY`(并行推送导致) | `git fetch` 核对远端,若远端已含目标提交则直接重试;state.json 的 installTimes 应包含本插件条目 |

**网络抖动**:GitHub codeload tarball 下载中断 → 安装失败;Harness 会在**下次启动自动重试**中断的安装,无需手动清理。

**多 profile**:以上路径以本机实际运行的 profile(desktop)为准;其他 profile 各有独立的 `cordis.patch.yml` 与 `.dsh-market\`,排查时先确认当前运行的是哪个 profile。

---

## 十二、engines 兼容性预检规则(写错 = 市场直接拒装)

Harness 安装前用 `evaluatePluginCompatibility()` 预检:

```
semver.satisfies(运行时版本, package.json.engines.dsh, { includePrerelease: true })
```

| 规则 | 说明 |
|---|---|
| 本机 Harness = 0.4.0-alpha.1 | `engines.dsh: ">=0.3.0-rc.1"` + includePrerelease → 通过 ✓ |
| ⛔ 不要写精确版本(如 `"0.3.0"`)或上限过紧的范围 | 预检不通过时市场**根本不进入安装流程**,报兼容性错误 |
| ⛔ 不要漏写 engines.dsh | 部分加载器按不兼容处理 |
| `engines.node: ">=22.13.0"` | `node:sqlite`(DatabaseSync)需 Node ≥ 22.5,建议 22.13+;低版本 Node 在 import bundle 时即崩 |

---

## 十三、前端产物与构建回归防护

### 前端路径约定(改错 = 面板白屏,且无报错)

| 约定 | 原因 |
|---|---|
| vite `base` 必须为 `'/'`,产物以 `"/assets/...` **绝对根相对路径**引用 | 服务端 serveIndex 用 `html.split('"/assets/')` 做前缀改写;若前端改成相对路径 `./assets/`,改写**静默失效** → DSH 面板资源 404 白屏 |
| `web-dist/index.html` 必须存在于 webDist 根 | `hasWeb` 判定依据,缺失则整个静态托管分支不注册 |
| index.html 引用的 assets 哈希必须与目录内实际文件一致 | 新旧构建混拷 → MIME/404 |

### 构建回归防护(hr-app.ts 两处易回退点)

| 防护点 | 位置 | 回退后果 |
|---|---|---|
| `express.json({ limit: '50mb', strict: false })` | hr-app.ts | `strict:false` 允许顶层字面量(封存接口裸 boolean),丢了则封存接口 400;50mb 支撑附件上传 |
| `/app` 与 `/app/index.html` 走 serveIndex 注入 | hr-app.ts(仅 spaPrefix 形态) | 缺失则静态直出裸 HTML(无垫片/hide-side)→ 面板内双轨 + 跳转丢前缀 |

---

## 十四、npm 发布专项

> **2026-12-25 起 npm 渠道停用(§十九):发布只推 GitHub。本章保留——`npm pack --dry-run` 仍用作 tarball 内容预检;publish/deprecate 等操作不再执行。**

```bash
# 发布前预检:查看 tarball 实际内容(files 数组即 tarball 内容)
cd E:\deepseekharness\dsh-hr
npm pack --dry-run
```

**tarball 必含**:`index.js`(**主入口,0.2.6 起强制核验**)、`server/index.js` + `server/dist/bundle.mjs`、`server/src/migrations/`(16 个 SQL)、`web-dist/index.html` + assets、`client.js`、`locale/`、`cordis.patch.yml`
**tarball 必不含**:`./icon`、`./locale/*.json` 的 **exports 引用**(icon.png/locale 文件本身可存在于包内,只要 exports 无引用——v0.2.4 实测验证:文件在包内 + exports 干净 = 正常激活);`node_modules`、个人版构建中间产物不入库

| 项 | 要求 |
|---|---|
| `private` | 必须 `false`,否则 npm 拒绝 publish |
| version | 与 CHANGELOG.md 最新条目一致;npm 上不可重复(发过 0.2.3 就不能再发 0.2.3) |
| 发布后验证 | `npm view dsh-plugin-m10-hr-personal version` 返回新版本号 |
| 坏版本补救 | ①(推荐)发修复版替换;② `npm deprecate dsh-plugin-m10-hr-personal@0.2.3 "原因"` 标记;③ 72h 内可 unpublish(不推荐) |

---

## 十五、代理形态 vs 内嵌形态(不可混发!)

| | 代理形态(master, v0.2.1) | 内嵌形态(v0.2.3+) |
|---|---|---|
| 依赖 | 需 8120 个人版服务运行;停止时面板显示友好 502 | 自带 bundle + SQLite,**装上即用,零外部依赖** |
| 数据 | 用 8120 的 `E:\shrgr\server\data\hrnext.db` | 独立 `~\.dsh-hr-personal\data\hrnext.db` |
| 适用 | 本机开发联调 | **市场分发(当前发布主线)** |
| 血泪教训 | — | 0.2.3 npm 坏版本 = 并行会话把**无 banner 的内嵌形态**发上去了;两个形态混着改、混着发是本次最大事故源 |

**纪律**:每次发布前先确认当前分支/形态,再按 §一→§六 走完整流程;不同形态不共用检查结论。

---

## 十六、发布后端到端预测试(最终门禁,全过才算合格)

1. 记录 `~\.dsh-hr-personal\data\` 存在(数据不删)→ 本机卸载旧版插件
2. 从市场/npm/GitHub tarball **干净重装**目标版本
3. 重启 Harness → 侧栏出现 Ⓜ + M10 AI HR 入口(不激活 = 查 §二/§十一)
4. 打开面板 → `/dsh-hr/app/` 返回 200 且 HTML 含 `stripPath` + `display:none`
5. 抽查 3 端点 → `basicdata/options`、`fielddefs`、`reconcile` 全 200
6. SPA 内跳转 3 个页面后各刷新一次 → 不丢前缀、不 404、无双轨
7. 全过 → 该版本可对外;任何一步挂 → 按报错速查表(§八)定位,**不推 GitHub**

> 范围界定:本手册只管"装得上、跑得通";UI 样式验收(字体/图标/间距,按设计稿比对)不属于本手册范围,另行执行。

---

## 十七、激活时机与已知不稳定项

| 项 | 说明 |
|---|---|
| 激活时机 | 插件在 **Harness 启动时**激活;安装/重装/升版后必须重启 Harness 才生效 |
| 已知不稳定 | 内嵌形态在 Harness 0.4.0-alpha.1 上存在**非确定性激活**(同一版本有时激活有时不激活,与加载器 inject 调度时序相关);遇面板 404 先重启一次,再按 §四 检查单排查 |
| 稳定基线 | 代理形态(master 0.2.1)在本机为已验证稳定形态,可作对照排查基准 |
| 卸载不丢数据 | 卸载插件不删 `~\.dsh-hr-personal`;重装后数据原样恢复 |

---

## 十八、迁移文件不可变规则(已发布版本,⚠️ 高危)

| 规则 | 原因 |
|---|---|
| ⛔ 已随任意版本发布过的迁移文件(001–016)发布后**绝不修改内容** | 用户库按 PRAGMA user_version 记进度:改了旧文件,已装用户**不会重跑**,新装用户跑新版 → 两类库 schema 永久分叉 |
| 新增迁移只能**追加**(017、018…递增) | 编号必须大于所有已发布版本的最大编号,否则已装用户漏跑 |
| 修正已发布迁移的错误 = 追加新迁移修正 | 例:015 种子错了 → 追加 017-fix.sql 用 DELETE/INSERT 修正,而不是改 015 |
| 首次安装用户跑全部;老用户只跑新增 | user_version 机制自动处理,无需人工干预 |

**发布前自查**:`git log --oneline -- server/src/migrations/` 确认本次只**新增**文件、未改动旧文件内容。

---

## 十九、发布渠道:仅 GitHub(npm 已停用,2026-12-25 用户决策)

**规则:插件发布 = 推送 GitHub,不做 npm publish。** npm 凭证状态与发布流程解耦。
**分工(2026-12-25 用户指定)**:发布方职责**到推送 GitHub 为止**;本机安装/升级/重启由用户在插件市场自行操作,发布方不代做本机安装。

| 规则 | 说明 |
|---|---|
| 发布动作 | 版本号递增 → 门禁(§六)→ git push → 服务器端 SHA 校验(`api.github.com/repos/baihui3311/dsh-hr/commits/master` 与本地 HEAD 一致) |
| npm 历史包 | 0.0.0-stage 与 0.2.3(坏,exports 含 `./icon`)为遗留包,**不再维护**;若市场从 npm 源拉包会取到旧版,以 GitHub(codeload)为准 |
| npm pack --dry-run | 仍保留,仅作 files 数组/tarball 内容预检手段,不代表发布动作 |
| 历史教训存档 | 双源错位曾致"npm 坏版/GitHub 好版"同号并存(0.2.3 事故);单源化后此风险归零 |

---

## 二十、插件内 cordis.patch.yml 与 client.js 注册契约

### cordis.patch.yml(插件根目录)

| 项 | 要求 |
|---|---|
| 必须存在且为**合法 YAML** | package.json `dsh.bundle.patch: "./cordis.patch.yml"` 按此路径加载;缺失/语法错误 → 服务端注册补丁不生效 → 面板 404 |
| 验证命令 | `npx js-yaml cordis.patch.yml`(能解析输出即合法) |
| files 数组必须含 `cordis.patch.yml` | 否则 npm tarball 里没有,市场安装即坏 |

### client.js 注册契约

| 项 | 要求 |
|---|---|
| `dsh.client.inject` 列表(layout/sidebar)必须与 client.js 实际消费的 UI 能力一致 | 声明未消费 → 冗余;消费未声明 → 面板渲染失败 |
| icon 资源只允许**内嵌 base64 字符串**(如 ICON_DATA_URI)在 client.js 内部使用 | 绝不通过 exports/模块导出提供 icon/locale(§二 data URI 禁令) |
| ⛔ exports 同样禁止 `"./locale"` 条目 | 与 icon 同一 data URI import 失败机制 |

---

## 二十一、仓库卫生(.gitignore)

```bash
# 仓库不跟踪构建产物 tarball(曾致 0.2.2.tgz 每次误报 modified)
cd E:\deepseekharness\dsh-hr
git rm --cached dsh-plugin-m10-hr-personal-0.2.2.tgz dsh-plugin-m10-hr-personal-0.2.3.tgz
echo "*.tgz" >> .gitignore
git add .gitignore
git commit -m "chore: 移除 tarball 跟踪,加 .gitignore"
```

| 规则 | 原因 |
|---|---|
| 仓库不带 `*.tgz` | npm pack/GitHub 打包都会重新生成;入库只造成误报与仓库膨胀 |
| 个人版构建中间产物(E:\shrgr 的 dist)不入本仓库 | 两仓各管各的产物 |
| `docs/` 允许入库 | 不在 files 数组 → 不进 npm tarball;文档随 GitHub 分发,npm 包保持精简 |

---

## 二十二、快速发布 SOP(浓缩卡,日常只走这 12 步)

```
 1. 确认形态/分支(§十五)            7. 9 项门禁:7 grep+入口声明+pack 主入口(§六)
 2. 改代码 → 版本号递增(§二)         8. npm pack --dry-run 预检(§十四)
 3. tsc 构建(§一 步骤1)             9. git push GitHub(§十九,不发 npm)
 4. esbuild 重建+banner(§一 步骤2)  10. 用户在市场安装/升级(§十九分工)
 5. web-dist/迁移同步(§一 步骤3/4)  11. 重启 Harness → 7 步端到端(§十六)
 6. 迁移只增不改(§十八)             12. 全过 → 完成;任一步挂 → §八速查表
```

**铁律**:第 7/11 步任何一项不过,**禁止推送/发布**(检查完全没问题再上传)。
