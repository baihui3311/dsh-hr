# HR-Next 个人版（Node.js + SQLite 单用户）

单文件数据库、免登录、本机运行的 HR 个人管理系统。组织/职位/职级职等/员工档案（14 信息集）/任职记录/九类变动单/合同六类与台账/预入职池/简历筛选/报表/AI 工作台。

## 快速开始（绿色部署包）

环境要求：**Windows + Node.js 22.5+**（无其他依赖——数据库为 Node 内置 SQLite）。

```
start.bat        # 启动并打开 http://127.0.0.1:8100
backup.bat       # 备份数据库到 backups\ 目录
```

- 数据文件：`server\data\hrnext.db`（首次启动自动建表）
- 首次使用：登录系统走「部署初始化向导」完成 组织→职位→员工档案 初始化
- AI 问答：AI 工作台 → 模型配置 填 OpenAI 兼容 BaseURL/Key/模型名（不配置不影响其他功能）

## 安装包（从源码构建）

环境要求：Node.js 22.5+（构建前端需要）。

```
install.cmd      # npm install + 构建前后端 + 生成 web-dist
start.bat        # 启动
```

## 目录结构

```
├── start.bat / backup.bat        启动与备份
├── install.cmd                   源码构建安装
├── server\                       Node 后端（Express + node:sqlite）
│   ├── dist\                     编译产物
│   ├── src\migrations\           建表脚本（首次启动自动执行）
│   ├── data\hrnext.db            SQLite 数据库（WAL）
│   └── node_modules\             运行时依赖（纯 JS,无原生模块）
├── web-dist\                     前端静态产物（后端同端口托管）
├── web\                          前端源码（Vue3,可改后重新构建）
├── docs\                         文档
└── backups\                      数据库备份
```

## 配置

| 项 | 方式 |
| --- | --- |
| 端口 | start.bat 内 `set PORT=8100` |
| 数据库文件 | 环境变量 `HRNEXT_DB=路径` |
| AI 模型 | AI 工作台 → 模型配置（OpenAI 兼容 /chat/completions 协议） |

## 数据安全

- SQLite 为单文件库：备份 = `backup.bat`（复制 .db）
- 迁移幂等：升级版本替换程序后重启即自动补迁移（PRAGMA user_version）
- 免登录口径：服务仅绑定 127.0.0.1 本机访问；如需局域网访问请自行加反代与鉴权

## 与标准版差异

标准版（SQL Server 多用户）砍掉了：登录/角色/权限/字段权限/SOD/审批流（单据=草稿→提交→生效，反审批保留）/EAS 双轨。其余功能（含 AI 工作台、简历采集骨架）全部保留。
— 本 DSH 插件形态说明(代理形态,同 dsh-smart-workbench) —

**前置:HR 服务必须在运行**(E:\shrgr\start.bat,服务地址 http://127.0.0.1:8120)。
插件本体只是「面板 + 反向代理」:Harness 的 /dsh-hr/* 请求 1:1 转发到 HR 服务,
text/html 响应自动注入前缀包装(fetch 与 /api 链接改写为 /dsh-hr/api/*)。
HR 服务未启动时面板显示友好提示,启动后刷新面板即恢复。


- cordis.patch.yml:插件注册补丁(insert)——在 Harness 设置中导入本文件即可挂载
- index.js:宿主半(apply)——/dsh-hr/* 反向代理到 HR 服务(baseUrl 可配,默认 127.0.0.1:8120)
- client.js:面板半——侧栏入口 + iframe 面板(内嵌个人版 SPA)
