# Changelog

所有对外可见的变更记录于此，格式遵循 Keep a Changelog，版本语义遵循 SemVer。

## [0.2.20] - 2026-12-31

### Added
- **候选人登记基址全自动（局域网零手填）**：新增 /api/sys/candidate-base——独立版返回自身局域网基址；插件面板由内嵌服务探测同机独立版返回其局域网基址（服务端到服务端探测，无跨域/鉴权问题）。入职登记二维码/链接每次打开实时推导，IP/端口变化自动自愈，**彻底取消局域网模式人工填写**（公网隧道基址仍为选填）。

## [0.2.19] - 2026-12-31

### Fixed
- **职级职等旧演示种子自动清理**：新增迁移 025——升级插件后自动按固定 UUID 精准删除 v0.2.0 时代遗留的职级 G1-G5/职等 L1-L9 演示种子（含挂靠其下的子职等）；用户自建的职级/职等不受影响。老库（如跨设备部署的实例）升级后即自动清掉「职层职级」页的种子残留，无需手工处理。

## [0.2.18] - 2026-12-31

### Fixed
- **面板内入职登记二维码产出 dsh-app:// 私有协议地址**：Harness 面板为私有协议源，二维码拼接产出生成手机打不开的地址——改为优先复用缓存局域网地址，无缓存清空二维码并提示手填独立版基址或改用独立版页面。
- **/api/sys/lan-ip 死端点补齐**：独立版二维码局域网地址自动换算的调用点一直存在而服务端从未实现；已实现（返回本机局域网 IPv4）。

### Added
- **初始化向导弹窗提醒闸门**：每次打开（会话）最多自动提醒 1 次；必做三项（组织/职位/员工档案）已完成即不再提醒（选做不影响）。
- **deploy/clawbot-skill 跨设备路由部署包**：SKILL.md（桥令牌占位符，不泄漏）+ 部署说明——其他设备的微信 ClawBot 经此技能把 AIHR 指令转发到 HR 主机执行（配合 HR 主机 0.0.0.0 监听；详见 deploy/clawbot-skill/部署说明.md）。

### Changed
- HR 独立版默认监听 0.0.0.0（环境变量 HRNEXT_HOST 可配回 127.0.0.1）——局域网二维码模式与跨设备转发依赖此配置；个人版 API 无登录鉴权，仅限可信局域网部署。

## [0.2.17] - 2026-12-31

### Added
- **招聘数据双向镜像**：插件内嵌侧新增/修改采集任务与简历时自动镜像回 8120 独立版库（与既有的独立版→插件方向对称）；运行时按 HRNEXT_DB 自动探测方向；插件侧简历编码改用 RSP 前缀防跨端撞号（独立版保持 RS）；删除依旧不跟随。

## [0.2.16] - 2026-12-31

### Fixed
- **简历更新端点静默失效**：PUT /api/rec/screen/:id 参数序缺陷(id 被推进 args 后又附时间戳——updated_at 被赋成 id、WHERE id=时间戳永匹配 0 行)，简历编辑返回成功但不落库；已修正参数序。
- 职级职等旧演示种子残留清理：v0.2.0 时代旧实例库中的 G1-G5/L1-L9 种子随旧库归档移除(新库 008 迁移本就为空表)。

### Added
- **招聘采集任务/简历自动镜像**(8120 独立版侧)：独立版新增/修改采集任务与简历时服务端自动镜像写入插件库(幂等按 id 整行覆盖；采集密码列不迁移；删除不跟随；插件库缺失或锁忙静默跳过)。

## [0.2.15] - 2026-12-31

### Fixed
- **跟踪/台账表头吸顶两连修**：`border-collapse: collapse` 致 th `position:sticky` 失效（四张表统一改 separate+spacing:0）；吸顶后半透明表头背景透出数据行（换不透明实底 color-mix）。
- **变动跟踪列筛选弹层被面板滚动容器裁剪**（值输入/重置确认不可见）：弹层 Teleport 到 body + fixed 定位，与合同编辑页同口径；靠近视口底部自动收进视口。
- **KSelect 下拉弹层被钉版容器裁剪**（台账状态下拉选项缺失）：全站 KSelect 弹层统一 Teleport+fixed 防裁剪。

### Added
- **列筛选九运算符**：变动跟踪/入职跟踪/合同编辑跟踪/两合同台账点表头字段筛选，运算符=包含(默认)/等于/不等于/有内容/无内容/大于/小于/大于等于/小于等于；员工档案网格漏斗同步九运算符并修复服务端 filters 解析。

### Changed
- **刷新留本页**：工具栏刷新与浏览器 F5 均留在当前页/编辑态（编辑态写入 URL query 恢复，退出回列表）。
- **跟踪面板钉底 250px**：工具栏+表头恒可见、表体内滚；工具栏左簇贴标题、分页右簇。
- **其他合同台账状态下拉改为三项到期核算**（到期未签/一月到期/三月到期），筛选标签「状态」→「过滤条件」。

## [0.2.14] - 2026-12-30

### Added
- **员工档案**：左树组织架构（点组织=该组织及全部下级，long_code 前缀任意层级）；表头全选框；冻结列；方案三内置定稿（列设置「在职员工（系统）」17 字段+冻结 2 列、高级查询「在职人员/离职人员」，补缺播种可随发布到插件）；列设置方案点选即应用并真正控制列表字段；列宽按表头字数自适应；信息导入下拉收编。
- **组织架构/职位**：页面零滚动布局（标题/过滤/左树冻结，主区内部滚动）；左树 300px+树缝 4px 统一；页标题一字距缩进+16px。
- **合同台账（劳动/其他）**：工具栏收敛——选中导出/全部导出/初始导入/导入日志收进「更多▾」；表头全选框。
- **后端**：DELETE /api/org/units/:headId、DELETE /api/emp 不涉及；DELETE /api/org/positions/:headId（删除职位强校验：无在任人员+无下级职位）；/api/emp/employees orgHeadId 及全部下级过滤（long_code 前缀）。
- **修复**：简历详情页整页空白（详情接口缺三明细数组兜底）；组织列表 longCode 排序=左树展开序；职位所属公司/组织编码映射；KSelect 外点关闭；colResize 双表同步目标须为 table。

### Changed
- engines.node 对齐官方 "^22.19.0 || >=24.0.0"。
- 迁移说明 001~024。

## [0.2.13] - 2026-12-30

### Added
- **AI 工作台·对话式自定义报表引擎**：对话提供报表格式+取数规则自动取数成表（ai-report.ts 三端点：gen/csv/presets），LLM 生成只读 SQL（12 表白名单+单语句+关键字黑名单+强制 LIMIT 护栏），未配置 Key 时 7 类预置场景兜底（各组织人数/编制/花名册/入离职/单据/合同/状态分布），卡片含口径/SQL 折叠/导出 CSV，多轮对话调整。
- **GET /api/init/status**：初始化向导状态端点补齐（按 org/position/employee/grade/workflow/contract 库态判定,历史死端点）。

### Changed
- 变动单流程跟踪状态下拉加宽 140px+flex:none（选项不再两字一换行）。
- engines.dsh 收敛为单区间 ">=0.2.1-rc.2"（覆盖官方 master 0.2.1-rc.2 与 0.4 预览;includePrerelease 语义下等价并加宽兼容面,替代 0.3/0.4 双分支）。

## [0.2.12] - 2026-12-30

### Changed
- **正式部署形态落地**：npm pack 0.2.12.tgz 整体装入 desktop profile（替代历轮手工文件级同步），profile 内 client.js/server bundle/web-dist 与开发目录完全一致。
- **侧栏图标**：Harness 应用壳条目图标 = client.js SidebarIcon 组件（users 双人几何，随壳传参 size 16/18），icon.png/icon.svg 同步归档（不参与侧栏渲染）。
- **内嵌服务端同步 2026-12-30 全部后端能力**：迁移 017~022（候选自助/池定薪/组织画像五列/导出申请表/任务名修复）、导出申请五端点、花名册 CSV（共享 roster.ts）、组织 versions/duty/profile 端点——内嵌 bundle.mjs 以 esbuild 按发布手册参数重建（1.4MB）。
- **web-dist 同步 2026-12-30 前端**（index-jrRO-YIQ）：筛选区横排、分页经典格式三页、列宽拖动全量覆盖、组织抽屉、报表 404 自报路径仪表等当日全部 UI 变更。

## [0.2.11] - 2026-12-25

### Changed
- **面板默认落点 = AI 工作台**：SPA 默认路由由 `/org` 改为 `/ai`（打开面板/登录后/默认路径一律先落工作台；E:\shrgr 前端同步修改：main.ts 默认重定向与守卫弹回、Login.vue 登录落点）；前端重建并同步 web-dist（index-D0cImaHO/M5yauCJh，含 vue-router base 动态感知插件前缀——dsh-app:// 协议源下 history API 静默无效的正确解法）。
- **折叠图标栏保留**（2026-12-28 用户确认）：0.2.9 曾误移除插件折叠栏（对"删除哪一列"理解反转），本版恢复折叠栏渲染；面板 = 折叠栏 + iframe，导航仍由折叠栏承担。

## [0.2.10] - 2026-12-25

### Added
- **组织编码自动生成（方案 v3）**：根 = 固定 `JT`（唯一，重复 409）；二级起 = 父码 + `.` + 两位流水、**不带 JT**（父=JT → 纯流水 01/02）；流水 = **最小空缺回填**（不允许空号，手工跳号自动回填；封存编码仍占用）；code 留空触发自动，非空兼容手工。
- **职位编码自动生成**：所属组织码 + `-` + 同组织最小空缺两位流水（`01-01`、`JT-01`）；组织缺码 409；重名 409；缺所属组织 400。
- 冒烟全量 18/18 PASS（`scripts/smoke-autocode.mjs`）。

### Known Limit
- 新建组织/职位对话框仍有编码必填前端校验，UI 路径暂需手工填码；放开待授权改 E:\shrgr 前端（自动生成后端已可用，API 直调可触发）。

## [0.2.9] - 2026-12-25

### Changed
- **移除面板折叠图标栏**：0.2.8 修复后 SPA 新构建自带图标导航可正常渲染（hide-side 不再命中其侧栏结构），与插件折叠栏双栏并存冗余。面板现仅保留 iframe 满宽，导航完全由 SPA 自带侧栏承担（用户指定）。

## [0.2.8] - 2026-12-25

### Fixed
- **路由注册幂等化(最终根因修复)**：`webServer.register` 二次调用会抛 `duplicate prefix route` 并炸掉插件 cordis fiber，**已注册的 `/dsh-hr` 路由随 fiber 失败回滚** → 所有 `/dsh-hr/*` 请求回落到 Harness 组合 dist → 面板被吐出未改写的旧 web-dist HTML（根路径资源在 dsh-app:// 协议源下 404）→ 内容区空白、API 全失败。触发源包括 hmr 重放与插件重装时补丁重放（bundle 补丁与 profile 补丁各含一条同 ID `dsh-hr` insert，双重实例化加剧冲突）。现注册幂等化（duplicate 静默忽略），代理与内嵌双入口同步。
- **面板内容区空白辅助修复：JS/CSS 响应体改写 + DOM 归一垫片**。Harness 面板运行在 `dsh-app://` 私有协议源上，协议层把根路径 `/assets/*` 截走直接查自带前端 dist（不转发插件）。SPA 运行时（路由分包/动态样式 `createElement('link')`）以根绝对路径引用资源 → 404 → 样式/分包丢失。现对 JS/CSS 响应体做字符串改写、html 注入 DOM 归一垫片（setAttribute + 属性描述符包装 + fetch 钩子扩展），代理与内嵌双入口同步。
- 定位链：DevTools 文档体抓取（改写正确但旧构建引用）→ 协议层源码（main.ts `/assets/` 截断规则）→ host webServer 源码（match/fallback/fiber 语义）→ 插件管理器日志（startup denial 机制）。

## [0.2.7] - 2026-12-25

### Changed
- **主入口切内嵌形态**：`exports "." → "./server/index.js"`。内嵌服务自带 HTTP API + SPA 前端 + SQLite（数据落 `~/.dsh-hr-personal`），**任何设备装上即用**，不再依赖本机 8120 HR 服务——解决"其他设备装了代理形态必然 502"的形态边界问题。
- 代理形态（需本机 8120）保留在包内根 `index.js`，未删除。

### 适用边界（重要）
- **本机（跑 8120 的机器）**：想继续用 8120 现有数据的，把工作区依赖锁定钉在 **0.2.6**（commit a7a9b7e）——内嵌形态用的是自己的独立数据库 `~/.dsh-hr-personal/data/hrnext.db`，与 8120 的 `E:\shrgr\server\data\hrnext.db` 相互隔离。
- **其他设备/全新安装**：装最新 0.2.7 即得独立完整 HR 服务，开箱即用。

## [0.2.6] - 2026-12-25

### Fixed
- **files 数组补 `index.js`（主入口缺失， Critical）**：exports `"." → "./index.js"` 但 files 白名单从未包含 index.js，导致 npm/pnpm 安装的包里**没有主入口文件**，Harness import 即 `ERR_MODULE_NOT_FOUND`，插件无法激活。此前市场安装反复失败/激活不稳定的隐藏根因之一；手工拷贝完整目录（含 index.js）的实例因此能用。0.2.5 的 inject 声明修复也依赖本条才能真正随包生效。

## [0.2.5] - 2026-12-25

### Fixed
- **代理形态补 `export const inject = ['webServer']` 声明（面板「HR 服务未就绪：HTTP 502」根因修复）**：缺声明时 cordis 立即执行 apply，若恰逢 webServer 已就绪，`ctx.inject(['webServer'], …)` 回调被丢进已完成的作用域 → `/dsh-hr` 前缀路由永不注册 → 面板健康检查失败报 502。此前数周稳定只是插件加载顺序竞态恰好有利；插件重装打乱顺序后必现。与内嵌形态 server/index.js v0.2.0 面板 404 修复同根因同方案。

## [0.2.4] - 2026-12-25

### Fixed
- **替换 npm 0.2.3 坏版本**：该包 exports 仍含 `./icon` 与 `./locale/*.json`，Harness web boot 将其转 data URI 当 ES 模块 import，Chromium 拒绝 data: 模块导入 → 插件整体不激活。本版 exports 仅保留 `.` 与 `./client`，激活正常。
- `server/dist/bundle.mjs` 重建：esbuild `--banner:js` 注入 createRequire（修复 ESM 上下文 `Dynamic require of "path" is not supported` 运行时崩溃）；内含基础数据/字段定义/数据对账端点、history 路由垫片（stripPath）与 hide-side 注入（面板无双轨）。

### Changed
- 根 `index.js` 代理形态恢复为主入口：`/dsh-hr/*` 1:1 反向代理本机 HR 个人版 8120（数周验证稳定），上游失联回友好 502 提示页；内嵌形态保留在 `server/`（`export const inject = ['webServer']` 声明在位）供后续启用。
- 新增 `docs/RELEASE-CHECKLIST.md` 发布规范手册（22 章节，随 GitHub 仓库分发，不进 npm 包）。
- 发布渠道调整：自本版起插件**仅发布 GitHub**（github.com/baihui3311/dsh-hr），npm 不再更新（npm 上 0.2.3 及更早为遗留包，不再维护）。

## [0.2.2] - 2026-12-25

### Added
- 基础数据「劳动合同主体」类别：后端补 `GET /api/sys/basicdata/categories`（单据编辑器按 label='劳动合同主体' 找类别，联动带出甲方单位代表人/甲方地址）；迁移 016 补 dict_type 行并为 CSF7DEMO 两主体条目（环球集团/环球旅游公司）写入联动字段值。

## [0.2.1] - 2026-12-25

### Fixed
- 侧栏样式细节补丁（平行会话发布）。

## [0.2.0] - 2026-12-24

### Changed
- **架构升级：代理形态 → 内嵌服务形态**。HR 个人版服务（HTTP API + 前端 + SQLite）整体打进插件包，任何机器装上即用，不再要求预先安装/启动外部 HR 服务（v0.1.x 在无服务机器上面板报「HR 服务未就绪 HTTP 502」即此原因）。
- 服务实现为 esbuild 单文件 bundle（`server/dist/bundle.mjs`，express 全内含），`dependencies` 保持空；数据落 `~/.dsh-hr-personal/data/hrnext.db`（`config.dataDir` 可覆盖），卸载插件不丢数据。
- 首次启动自动执行 SQLite 迁移（001~015）并种子基础数据（职级 G1-G5/职等 L1-L9 等）。
- 前端静态托管的文档请求统一经 serveIndex 注入（补齐 `/app` 路径与 history 路由垫片），SPA 在前缀下路由不再跳出。
- 服务端功能与 HR 个人版同步至最新：职级/职等行内编辑（`PUT /api/org/gradeplan/:kind/:id`）、批量导入对话框、导入日志等。

### Removed
- 代理形态入口 `index.js`（根目录）与 `config.baseUrl` 配置项。

## [0.1.0] - 2026-12-23

### Added
- 首次发布：侧栏新增「M10 AI HR」入口，main 面板经同源 `/dsh-hr` 前缀反向代理内嵌本机 HR 个人版应用（组织 / 员工 / 变动单 / 合同 / 预入职 / 简历 / 报表）。
- 代理策略：`/dsh-hr/*` 1:1 转发到 HR 服务（默认 `http://127.0.0.1:8120`，`config.baseUrl` 可覆盖）；`text/html` 响应缓冲并注入包装脚本（资源路径改写 + `/api` 请求前缀 + history 路由垫片），其余（静态资源 / SSE / 大文件）按上游头流式透传，上游失联时回 502 提示页。
- 官方 locale 通道：注册 `zh` 命名空间词典并绑定翻译，异常时降级内建文案。
- 官方 `slots.inject` 包裹形态注册 main 面板与 `sidebar.panellist` 侧栏入口（PNG 图标），插件卸载时级联清理。
- `cordis.patch.yml`：insert 注册插件实例（`config.baseUrl` / `config.routePrefix=/dsh-hr`）。

## 0.2.1 (2026-12-25)

- 修复：async apply() 返回普通对象导致 cordis 报 `TypeError: Invalid effect`，插件无法激活（Issue #1）。现在激活即用。
- 说明：npm 上 0.0.0-stage 的 tar 包为残缺文件，请勿使用；直接安装 0.2.1。