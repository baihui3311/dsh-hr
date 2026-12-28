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
import http from 'node:http'
import https from 'node:https'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PREFIX_DEFAULT = '/dsh-hr'

/* 声明式注入:加载器据此类表把 apply 调度到 webServer 服务就绪之后(cordis 标准做法,参照 dsh-plugin-aipp)。
   若无此声明,apply 立即执行,内部 ctx.inject 回调会被丢进已完成的作用域,路由永远不会注册(v0.2.0 面板 404 的根因)。 */
export const inject = ['webServer']

/* 代理形态(0.2.12 B 方案):config.proxyTo 配置后,面板转发到指定 HR 服务(数据连续,与 8120 共库);
   未配置 → 内嵌形态(自带库,开箱即用)。转发逻辑与代理形态 index.js 同源:
   html 缓冲改写(assets+hide-side+WRAP+DOM 归一垫片)、js/css 体改写、SSE 直通。 */
function createProxy(baseUrl, spaPrefix) {
  const base = new URL(baseUrl)
  const mod = base.protocol === 'https:' ? https : http

  const WRAP = (p) =>
    `<script>(function(){var BP='${p}/app';
function stripPath(){var pn=location.pathname;if(pn.indexOf(BP)!==0)return;var rest=pn.slice(BP.length);if(rest===''||rest==='/index.html')rest='/';var n=rest+location.search+location.hash;if(n!==pn)history.replaceState(null,'',n)}
try{stripPath()}catch(e){}
var ps=history.pushState,rs=history.replaceState;
history.pushState=function(s,t,u){if(typeof u==='string'&&u.charAt(0)==='/'&&u.indexOf(BP)!==0)u=BP+u;return ps.call(history,s,t,u)};
history.replaceState=function(s,t,u){if(typeof u==='string'&&u.charAt(0)==='/'&&u.indexOf(BP)!==0)u=BP+u;return rs.call(history,s,t,u)};
window.addEventListener('popstate',function(){stripPath()},true);
var of=window.fetch;window.fetch=function(u,o){if(typeof u==='string'&&u.startsWith('/api/'))u='${p}'+u;if(typeof u==='string'&&u.indexOf('/assets/')===0&&u.indexOf(BP)!==0)u=BP+u;return of.call(window,u,o)};
var _sa=Element.prototype.setAttribute;Element.prototype.setAttribute=function(n,v){try{if((n==='src'||n==='href')&&typeof v==='string'&&v.charAt(0)==='/'&&v.indexOf(BP)!==0&&v.indexOf('${p}')!==0&&v.indexOf('/api/')!==0){v=BP+v}}catch(e){}return _sa.call(this,n,v)};
['HTMLScriptElement','HTMLLinkElement','HTMLImageElement','HTMLSourceElement','HTMLMediaElement'].forEach(function(cn){try{var pr=window[cn]&&window[cn].prototype;if(!pr)return;['src','href'].forEach(function(at){var d=Object.getOwnPropertyDescriptor(pr,at);if(!d||!d.set)return;var k='_m10_'+at;Object.defineProperty(pr,at,{configurable:true,enumerable:d.enumerable,get:function(){return this[k]!==undefined?this[k]:d.get.call(this)},set:function(v){try{if(typeof v==='string'&&v.charAt(0)==='/'&&v.indexOf(BP)!==0&&v.indexOf('${p}')!==0&&v.indexOf('/api/')!==0){v=BP+v}}catch(e){}d.set.call(this,v);try{this[k]=v}catch(e){}}})})}catch(e){}});})()</script>`

  const rewriteHtml = (html, p) => {
    let out = html.split('"/assets/').join(`"${p}/app/assets/`)
    out = out.split("'/assets/").join(`'${p}/app/assets/`)
    out = out.split('url(/assets/').join(`url(${p}/app/assets/`)
    /* hide-side + WRAP(v2 含 DOM 归一) */
    out = out.replace('</head>', '<style>.side{display:none!important}.layout,.layout.collapsed{grid-template-columns:1fr!important}</style>' + '</head>')
    out = out.replace('</head>', WRAP(p) + '</head>')
    return out
  }

  return {
    /** 转发:text/html 与 js/css 缓冲改写,其余流式透传;上游失败且未写头时 reject */
    forward(pathname, req, res) {
      return new Promise((resolve, reject) => {
        const headers = { ...(req.headers || {}) }
        delete headers.host
        const opts = {
          method: req.method || 'GET',
          hostname: base.hostname,
          port: base.port || (base.protocol === 'https:' ? 443 : 80),
          path: pathname,
          headers,
        }
        const settle = (err) => {
          if (err && !res.headersSent) reject(err)
          else { res.destroy(); resolve() }
        }
        const up = mod.request(opts, (urs) => {
          const contentType = String(urs.headers['content-type'] || '')
          if (contentType.includes('text/html')) {
            const chunks = []
            urs.on('data', (c) => chunks.push(c))
            urs.on('end', () => {
              let body = Buffer.concat(chunks).toString('utf-8')
              /* 体改写(html):assets 三段 + hide-side + WRAP(v2) */
              body = body.split('"/assets/').join(`"${spaPrefix}/app/assets/`)
              body = body.split("'/assets/").join(`'${spaPrefix}/app/assets/`)
              body = body.split('url(/assets/').join(`url(${spaPrefix}/app/assets/`)
              body = body.replace('</head>', '<style>.side{display:none!important}.layout,.layout.collapsed{grid-template-columns:1fr!important}</style></head>')
              body = body.replace('</head>', WRAP(spaPrefix) + '</head>')
              res.writeHead?.(urs.statusCode, { 'content-type': contentType || 'text/html; charset=utf-8', 'cache-control': 'no-store' })
              res.end(Buffer.from(body, 'utf-8'))
              resolve()
            })
            urs.on('error', (e) => settle(e))
          } else if (/javascript|text\/css/i.test(contentType)) {
            const chunks = []
            urs.on('data', (c) => chunks.push(c))
            urs.on('end', () => {
              let body = Buffer.concat(chunks).toString('utf-8')
              body = body.split('"/assets/').join(`"${spaPrefix}/app/assets/`)
              body = body.split("'/assets/").join(`'${spaPrefix}/app/assets/`)
              body = body.split('url(/assets/').join(`url(${spaPrefix}/app/assets/`)
              res.writeHead?.(urs.statusCode, { 'content-type': contentType, 'cache-control': 'no-store' })
              res.end(Buffer.from(body, 'utf-8'))
              resolve()
            })
            urs.on('error', (e) => settle(e))
          } else {
            const out = { ...urs.headers }
            delete out.connection
            delete out['transfer-encoding']
            res.writeHead?.(urs.statusCode, out)
            urs.pipe(res)
            urs.on('end', () => resolve())
          }
          urs.on('error', (e) => settle(e))
        })
        up.on('error', (e) => settle(e))
        req.pipe(up)
        req.on('error', () => up.destroy())
      })
    },
  }
}

export async function apply(ctx, config = {}) {
  const spaPrefix = String(config.routePrefix ?? PREFIX_DEFAULT)
  const proxyTo = String(config.proxyTo ?? process.env.HR_SERVICE_PROXY_TO ?? '').trim()
  const dataDir = String(config.dataDir ?? path.join(os.homedir(), '.dsh-hr-personal', 'data'))
  /* db.js 在模块加载时读 HRNEXT_DB 并执行迁移——必须在 import 前设置(动态 import 保证时序) */
  process.env.HRNEXT_DB = path.join(dataDir, 'hrnext.db')

  const bundle = await import('./dist/bundle.mjs')
  bundle.migrate()
  const { app, close } = bundle.createHrApp({
    webDistDir: path.join(__dirname, '..', 'web-dist'),
    spaPrefix,
  })

  const proxy = proxyTo ? createProxy(proxyTo, spaPrefix) : null

  const handle = async (req, res) => {
    const url = req.url || '/'
    req.url = url.startsWith(spaPrefix) ? url.slice(spaPrefix.length) || '/' : url
    res.setHeader?.('cache-control', 'no-store')
    if (proxy) {
      /* 代理形态(0.2.12 B 方案):转发到 proxyTo(如本机 8120),数据连续 */
      const target = req.url.startsWith('/app/') ? req.url.slice(4) : req.url
      try {
        await proxy.forward(target, req, res)
        return
      } catch (e) {
        const message = `HR 服务未运行(${proxyTo}):${String((e && e.message) || e)}`
        res.writeHead?.(502, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
        res.end(`<html><body style="font-family:sans-serif;padding:32px"><h2>HR 服务未启动</h2><p>${message}</p></body></html>`)
        return
      }
    }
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
