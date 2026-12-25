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

  const handle = async (req, res) => {
    const url = req.url || '/'
    req.url = url.startsWith(spaPrefix) ? url.slice(spaPrefix.length) || '/' : url
    res.setHeader?.('cache-control', 'no-store')
    /* 体级后处理(2026-12-25):SPA 运行时以根绝对 "/assets/..." 注入资源(createElement('link')),
       在 Harness dsh-app:// 协议源下被前端静态规则截走 → 404 → 内容区空白。
       对 html 注入 DOM 归一垫片、对 js/css 改写字符串;SSE(text/event-stream)自动直通。 */
    if (spaPrefix && req.method === 'GET') {
      const chunks = []
      let ct = ''
      let passthrough = false
      let done = false
      const sh = res.setHeader.bind(res)
      res.setHeader = (n, v) => { if (String(n).toLowerCase() === 'content-type') ct = String(v); return sh(n, v) }
      const w = res.write.bind(res)
      const e = res.end.bind(res)
      res.write = (c) => {
        if (done || passthrough) return w(c)
        if (/text\/event-stream/i.test(ct)) { passthrough = true; for (const x of chunks) w(x); chunks.length = 0; return w(c) }
        chunks.push(c)
        return true
      }
      res.end = (c) => {
        if (done) return res
        done = true
        if (passthrough) return e(c)
        if (c) chunks.push(c)
        let body = Buffer.concat(chunks.map(x => Buffer.isBuffer(x) ? x : Buffer.from(String(x)))).toString('utf-8')
        const patch = `<script>(function(){var BP='${spaPrefix}/app';var P='${spaPrefix}';var _sa=Element.prototype.setAttribute;Element.prototype.setAttribute=function(n,v){try{if((n==='src'||n==='href')&&typeof v==='string'&&v.charAt(0)==='/'&&v.indexOf(BP)!==0&&v.indexOf(P)!==0&&v.indexOf('/api/')!==0){v=BP+v}}catch(e){}return _sa.call(this,n,v)};['HTMLScriptElement','HTMLLinkElement','HTMLImageElement','HTMLSourceElement','HTMLMediaElement'].forEach(function(cn){try{var pr=window[cn]&&window[cn].prototype;if(!pr)return;['src','href'].forEach(function(at){var d=Object.getOwnPropertyDescriptor(pr,at);if(!d||!d.set)return;var k='_m10_'+at;Object.defineProperty(pr,at,{configurable:true,enumerable:d.enumerable,get:function(){return this[k]!==undefined?this[k]:d.get.call(this)},set:function(v){try{if(typeof v==='string'&&v.charAt(0)==='/'&&v.indexOf(BP)!==0&&v.indexOf(P)!==0&&v.indexOf('/api/')!==0){v=BP+v}}catch(e){}d.set.call(this,v);try{this[k]=v}catch(e){}}})})}catch(e){}});var of=window.fetch;window.fetch=function(u,o){try{if(typeof u==='string'&&u.charAt(0)==='/'&&u.indexOf(BP)!==0&&u.indexOf(P)!==0&&(u.indexOf('/api/')===0||u.indexOf('/assets/')===0)){u=(u.indexOf('/api/')===0?P:BP)+u}}catch(e){}return of.call(window,u,o)}})()</script>`
        if (/text\/html/i.test(ct)) {
          /* html 静态引用(express.static 直出的 '/' 默认页)同样需要改写——双重应用幂等:
             改写后的 "/dsh-hr/app/assets/" 不再命中 '"/assets/' 模式 */
          body = body.split('"/assets/').join(`"${spaPrefix}/app/assets/`)
          body = body.split("'/assets/").join(`'${spaPrefix}/app/assets/`)
          body = body.split('url(/assets/').join(`url(${spaPrefix}/app/assets/`)
          body = body.includes('</head>') ? body.replace('</head>', patch + '</head>') : body + patch
        } else if (/\.(m?js|css)(\?|$)/i.test(req.url || '') || /javascript|text\/css/i.test(ct)) {
          body = body.split('"/assets/').join(`"${spaPrefix}/app/assets/`)
          body = body.split("'/assets/").join(`'${spaPrefix}/app/assets/`)
          body = body.split('url(/assets/').join(`url(${spaPrefix}/app/assets/`)
        }
        const buf = Buffer.from(body, 'utf-8')
        if (!res.headersSent) sh('Content-Length', String(buf.length))
        w(buf)
        e()
        return res
      }
    }
    app(req, res)
  }

  ctx.inject(['webServer'], (scope) => {
    scope.effect(() => {
      /* 幂等注册(2026-12-25):二次 register 抛 duplicate prefix route 会炸掉插件 fiber,
         已注册路由随之回滚 → /dsh-hr 整体消失。重复注册静默忽略。 */
      try {
        return scope.webServer.register({ kind: 'prefix', path: spaPrefix, handler: handle })
      } catch (error) {
        if (!/duplicate/i.test(String((error && error.message) || error))) throw error
        ctx.logger?.warn?.(`[dsh-hr] ${spaPrefix} 前缀已由其他实例注册,跳过重复注册`)
        return undefined
      }
    })
  })

  ctx.effect(() => () => close())
  ctx.logger?.info?.(`[dsh-plugin-m10-hr-personal] embedded HR ready: ${spaPrefix} (data: ${dataDir})`)
  /* fix(Issue #1): cordis 要求 async apply 只能返回 dispose 函数或 undefined，返回普通对象会抛 TypeError: Invalid effect。 */
}
