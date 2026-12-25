/**
 * M10 AI HR — DeepSeek Harness 本地插件(Host half)。
 * 形态与 dsh-smart-workbench 一致:本插件是「面板 + 反向代理」,真正的 HR 服务
 * 独立运行在 http://127.0.0.1:8120(E:\shrgr 下 start.bat 启动 / stop-hr-8120.bat 停止)。
 *
 * 路由:宿主 webServer 的 /dsh-hr 前缀 1:1 转发到 HR 服务:
 *   /dsh-hr/api/*        → /api/*        (后端 API)
 *   /dsh-hr/app/*        → /app/*        (前端静态产物,app 前缀在转发时剥掉)
 *   /dsh-hr/*            → 其余路径       (SPA history 路由回退,由 HR 服务处理)
 * 转发策略:Content-Type 含 text/html 的响应缓冲并注入包装脚本(fetch 与 /api 链接
 * 自动加 /dsh-hr 前缀 + 路由垫片);其余(SSE/大文件/静态资源)按上游头流式透传。
 */
import http from 'node:http'
import https from 'node:https'

const DEFAULT_BASE = 'http://127.0.0.1:8120'
const PREFIX_DEFAULT = '/dsh-hr'

/* 声明式注入:cordis 据此把 apply 调度到 webServer 服务就绪之后(与内嵌形态 server/index.js 同款修复)。
   缺此行时 apply 立即执行,若恰逢 webServer 已完成,ctx.inject 回调被丢进已完成作用域
   → /dsh-hr 前缀永不注册 → 面板报「HR 服务未就绪 HTTP 502」。此前"数周稳定"只是加载顺序
   竞态恰好有利;重装打乱顺序后必现,故补声明(2026-12-25)。 */
export const inject = ['webServer']

/** 1:1 转发到 HR 服务;text/html 缓冲注入包装脚本,其余流式透传 */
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
['HTMLScriptElement','HTMLLinkElement','HTMLImageElement','HTMLSourceElement','HTMLMediaElement'].forEach(function(cn){try{var pr=window[cn]&&window[cn].prototype;if(!pr)return;['src','href'].forEach(function(at){var d=Object.getOwnPropertyDescriptor(pr,at);if(!d||!d.set)return;var k='_m10_'+at;Object.defineProperty(pr,at,{configurable:true,enumerable:d.enumerable,get:function(){return this[k]!==undefined?this[k]:d.get.call(this)},set:function(v){try{if(typeof v==='string'&&v.charAt(0)==='/'&&v.indexOf(BP)!==0&&v.indexOf('${p}')!==0&&v.indexOf('/api/')!==0){v=BP+v}}catch(e){}d.set.call(this,v);try{this[k]=v}catch(e){}}})})}catch(e){}});
document.addEventListener('click',function(ev){var a=ev.target&&ev.target.closest&&ev.target.closest('a[href^="/api/"]');if(a)a.href='${p}'+a.getAttribute('href')},true)})()</script>`

  const rewriteHtml = (html, p) => {
    let out = html.split('"/assets/').join(`"${p}/app/assets/`)
    /* 隐藏 SPA 自身侧栏(避免与插件面板手风琴导航双导航;SPA 面板内导航由插件侧栏承担) */
    out = out.replace('</head>', '<style>.side{display:none!important}.layout,.layout.collapsed{grid-template-columns:1fr!important}</style>' + '</head>')
    out = out.replace('</head>', WRAP(p) + '</head>')
    return out
  }

  return {
    /** 转发并把响应写回 res。上游连接失败且尚未写响应头时 reject(handler 据此回 502);
     *  已写响应头后的上游错误就地断流(Promise 正常收尾,响应生命周期闭合)。 */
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
            /* 缓冲 + 注入包装脚本(注入需要完整 HTML) */
            const chunks = []
            urs.on('data', (c) => chunks.push(c))
            urs.on('end', () => {
              const body = Buffer.from(rewriteHtml(Buffer.concat(chunks).toString('utf-8'), spaPrefix), 'utf-8')
              res.writeHead?.(urs.statusCode, { 'content-type': contentType || 'text/html; charset=utf-8', 'cache-control': 'no-store' })
              res.end(body)
              resolve()
            })
          } else if (spaPrefix && /javascript|ecmascript|text\/css/i.test(contentType)) {
            /* JS/CSS 体改写(2026-12-25):SPA 运行时(路由分包/动态样式)用根绝对 "/assets/..." 字符串
               引用资源,在 Harness dsh-app:// 协议源下解析为 dsh-app://dsh/assets/ → 404 → 内容区空白。
               HTML 静态引用已由 rewriteHtml 改写,JS 包内部字符串必须同样改写才能指向可用路径。 */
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
            /* 流式透传:保留上游头(去掉逐跳头,长度/类型/SSE 原样) */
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

export function apply(ctx, config = {}) {
  const baseUrl = String(config.baseUrl || process.env.HR_SERVICE_BASE_URL || DEFAULT_BASE)
  const spaPrefix = String(config.routePrefix ?? PREFIX_DEFAULT)
  const proxy = createProxy(baseUrl, spaPrefix)

  const handle = async (req, res) => {
    const url = req.url || '/'
    const path = url.startsWith(spaPrefix) ? url.slice(spaPrefix.length) || '/' : url
    /* /app/* 剥掉 app 段(HTML 内资源引用已改写为 /dsh-hr/app/*) */
    const target = path.startsWith('/app/') ? path.slice(4) : path
    res.setHeader?.('cache-control', 'no-store')
    try {
      await proxy.forward(target, req, res)
    } catch (e) {
      const message = `M10 AI HR 服务未运行(${baseUrl}):${String((e && e.message) || e)}。请先执行 E:\\shrgr\\start.bat`
      res.writeHead?.(502, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      res.end(`<html><body style="font-family:sans-serif;padding:32px"><h2>M10 AI HR 服务未启动</h2><p>${message}</p></body></html>`)
    }
  }

  ctx.inject(['webServer'], (scope) => {
    scope.effect(() => {
      /* 幂等注册(2026-12-25):hmr/补丁重放会二次 apply,二次 register 抛 duplicate prefix
         route 并炸掉插件 fiber,已注册路由随之回滚 → /dsh-hr 整体消失 → 面板空白。 */
      try {
        return scope.webServer.register({ kind: 'prefix', path: spaPrefix, handler: handle })
      } catch (error) {
        if (!/duplicate/i.test(String((error && error.message) || error))) throw error
        ctx.logger?.warn?.(`[dsh-hr] ${spaPrefix} 前缀已由其他实例注册,跳过重复注册`)
        return undefined
      }
    })
  })

  ctx.logger?.info?.(`[dsh-hr] panel proxy ready: ${spaPrefix} → ${baseUrl}`)
}
