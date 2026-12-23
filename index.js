/**
 * HR-Next 个人版 — DeepSeek Harness 本地插件(Host half)。
 * 形态与 dsh-smart-workbench 一致:本插件是「面板 + 反向代理」,真正的 HR 服务
 * 独立运行在 http://127.0.0.1:8120(start.bat 启动)。
 *
 * 路由:宿主 webServer 的 /dsh-hr 前缀 1:1 转发到 HR 服务:
 *   /dsh-hr/api/*        → /api/*        (后端 API)
 *   /dsh-hr/app/*        → /app/*        (前端静态产物,app 前缀在转发时剥掉)
 *   /dsh-hr/*            → 其余路径       (SPA history 路由回退,由 HR 服务处理)
 * text/html 响应会注入包装脚本:fetch 与 /api 链接自动加 /dsh-hr 前缀。
 */
import http from 'node:http'
import https from 'node:https'

const DEFAULT_BASE = 'http://127.0.0.1:8120'
const PREFIX_DEFAULT = '/dsh-hr'

/** 1:1 转发请求到 HR 服务;text/html 注入前缀包装脚本 */
function createProxy(baseUrl, spaPrefix) {
  const base = new URL(baseUrl)
  const request = (pathname, { method = 'GET', headers = {}, body } = {}) =>
    new Promise((resolve, reject) => {
      const mod = base.protocol === 'https:' ? https : http
      const opts = {
        method,
        hostname: base.hostname,
        port: base.port || (base.protocol === 'https:' ? 443 : 80),
        path: pathname,
        headers,
      }
      const req = mod.request(opts, (up) => {
        const chunks = []
        up.on('data', (c) => chunks.push(c))
        up.on('end', () => resolve({
          status: up.statusCode,
          contentType: up.headers['content-type'] || null,
          body: Buffer.concat(chunks),
        }))
        up.on('error', reject)
      })
      req.on('error', reject)
      if (body != null) req.write(body)
      req.end()
    })

  const WRAP = (p) =>
    `<script>(function(){var BP='${p}/app';
function stripPath(){var pn=location.pathname;if(pn.indexOf(BP)!==0)return;var rest=pn.slice(BP.length);if(rest===''||rest==='/index.html')rest='/';var n=rest+location.search+location.hash;if(n!==pn)history.replaceState(null,'',n)}
try{stripPath()}catch(e){}
var ps=history.pushState,rs=history.replaceState;
history.pushState=function(s,t,u){if(typeof u==='string'&&u.charAt(0)==='/'&&u.indexOf(BP)!==0)u=BP+u;return ps.call(history,s,t,u)};
history.replaceState=function(s,t,u){if(typeof u==='string'&&u.charAt(0)==='/'&&u.indexOf(BP)!==0)u=BP+u;return rs.call(history,s,t,u)};
window.addEventListener('popstate',function(){stripPath()},true);
var of=window.fetch;window.fetch=function(u,o){if(typeof u==='string'&&u.startsWith('/api/'))u='${p}'+u;return of.call(window,u,o)};
document.addEventListener('click',function(ev){var a=ev.target&&ev.target.closest&&ev.target.closest('a[href^="/api/"]');if(a)a.href='${p}'+a.getAttribute('href')},true)})()</script>`

  const rewriteHtml = (html, p) => {
    let out = html.split('"/assets/').join(`"${p}/app/assets/`)
    out = out.replace('</head>', WRAP(p) + '</head>')
    return out
  }

  return {
    async forward(pathname, req) {
      const headers = { ...(req.headers || {}) }
      delete headers.host
      delete headers['content-length']
      const chunks = []
      for await (const c of req) chunks.push(c)
      const body = chunks.length ? Buffer.concat(chunks) : null
      if (body != null) headers['content-length'] = String(body.length)
      return request(pathname, { method: req.method || 'GET', headers, body })
    },
    injectHtml(buffer, p) {
      const html = buffer.toString('utf-8')
      return Buffer.from(rewriteHtml(html, p), 'utf-8')
    },
  }
}

export function apply(ctx, config = {}) {
  const baseUrl = String(config.baseUrl || process.env.HR_SERVICE_BASE_URL || DEFAULT_BASE)
  const spaPrefix = String(config.routePrefix ?? PREFIX_DEFAULT)
  const proxy = createProxy(baseUrl, spaPrefix)

  ctx.inject(['webServer'], (scope) => {
    scope.effect(() => scope.webServer.register({
      kind: 'prefix',
      path: spaPrefix,
      handler: async (req, res) => {
        const url = req.url || '/'
        const path = url.startsWith(spaPrefix) ? url.slice(spaPrefix.length) || '/' : url
        /* /app/* 剥掉 app 段(HTML 内资源引用已改写为 /dsh-hr/app/*) */
        const target = path.startsWith('/app/') ? path.slice(4) : path
        res.setHeader?.('cache-control', 'no-store')
        try {
          const up = await proxy.forward(target, req)
          const isHtml = (up.contentType || '').includes('text/html')
          const body = isHtml ? proxy.injectHtml(up.body, spaPrefix) : up.body
          res.writeHead?.(up.status, { 'content-type': up.contentType || 'application/octet-stream', 'cache-control': 'no-store' })
          res.end(body)
        } catch (e) {
          const message = `M10 AI HR 服务未运行(${baseUrl}):${String((e && e.message) || e)}。请先执行 E:\\shrgr\\start.bat`
          res.writeHead?.(502, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
          res.end(`<html><body style="font-family:sans-serif;padding:32px"><h2>M10 AI HR 服务未启动</h2><p>${message}</p></body></html>`)
        }
      },
    }))
  })

  ctx.logger?.info?.(`[dsh-hr] panel proxy ready: ${spaPrefix} → ${baseUrl}`)
}
