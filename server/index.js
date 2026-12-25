/**
 * M10 AI HR — DeepSeek Harness 插件(Host half,内嵌服务形态 v0.2.0)。
 * HR 个人版服务整体内嵌:HTTP API + SPA 前端 + SQLite 数据库随包分发,装上即用、零外部依赖。
 * 数据落 ~/.dsh-hr-personal/data/hrnext.db(config.dataDir 可覆盖),卸载插件不丢数据。
 * 路由:宿主 webServer 的 /dsh-hr 前缀 → 内嵌 express app(剥前缀后 1:1):
 *   /dsh-hr/api/*  → 内嵌 API(含 /api/auth/me 单用户免登录)
 *   /dsh-hr/app/*  → 前端静态产物(文档请求经 serveIndex 注入路由垫片)
 *   /dsh-hr/*      → SPA history 路由回退
 */
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PREFIX_DEFAULT = '/dsh-hr'

/* 声明式注入:加载器据此类表把 apply 调度到 webServer 服务就绪之后(cordis 标准做法,参照 dsh-plugin-aipp)。
   若无此声明,apply 立即执行,内部 ctx.inject 回调会被丢进已完成的作用域,路由永远不会注册(v0.2.0 面板 404 的根因)。 */
export const inject = ['webServer']

export async function apply(ctx, config = {}) {
  const spaPrefix = String(config.routePrefix ?? PREFIX_DEFAULT)
  const dataDir = String(config.dataDir ?? path.join(os.homedir(), '.dsh-hr-personal', 'data'))
  /* db.js 在模块加载时读 HRNEXT_DB 并执行迁移——必须在 import 前设置(动态 import 保证时序) */
  process.env.HRNEXT_DB = path.join(dataDir, 'hrnext.db')

  const bundle = await import('./dist/bundle.mjs')
  bundle.migrate()
  const { app, close } = bundle.createHrApp({
    webDistDir: path.join(__dirname, '..', 'web-dist'),
    spaPrefix,
  })

  ctx.inject(['webServer'], (scope) => {
    scope.effect(() => scope.webServer.register({
      kind: 'prefix',
      path: spaPrefix,
      handler: async (req, res) => {
        const url = req.url || '/'
        req.url = url.startsWith(spaPrefix) ? url.slice(spaPrefix.length) || '/' : url
        res.setHeader?.('cache-control', 'no-store')
        app(req, res)
      },
    }))
  })

  ctx.effect(() => () => close())
  ctx.logger?.info?.(`[dsh-plugin-m10-hr-personal] embedded HR ready: ${spaPrefix} (data: ${dataDir})`)
  /* fix(Issue #1): cordis 要求 async apply 只能返回 dispose 函数或 undefined，返回普通对象会抛 TypeError: Invalid effect。 */
}
