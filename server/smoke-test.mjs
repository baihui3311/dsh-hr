/* 冒烟测试:mock harness 调 apply → HTTP 分发验证 API/SPA/迁移;跑完删除 */
import http from 'node:http'
import path from 'node:path'
import { apply } from './index.js'

const dataDir = path.resolve('./smoke-data')
const registered = []
const ctx = {
  inject(_deps, fn) { fn({ effect(f) { f(); }, webServer: { register: (r) => registered.push(r) } }) },
  effect() { },
  logger: { info: (m) => console.log('[log]', m) },
}
const ret = await apply(ctx, { dataDir })
console.log('apply ret:', JSON.stringify(ret))

const srv = http.createServer((req, res) => {
  const r = registered.find((x) => req.url.startsWith(x.path))
  if (!r) { res.statusCode = 404; res.end('no route'); return }
  r.handler(req, res)
})
await new Promise((r) => srv.listen(8199, '127.0.0.1', r))

const get = async (p) => {
  const r = await fetch('http://127.0.0.1:8199' + p)
  const body = await r.text()
  return { status: r.status, ct: r.headers.get('content-type') || '', body }
}

const me = await get('/dsh-hr/api/auth/me')
console.log('1 auth/me:', me.status, me.body.slice(0, 80))
const grades = await get('/dsh-hr/api/org/jobgrades')
console.log('2 jobgrades:', grades.status, 'hasG1:', grades.body.includes('"code":"G1"'), 'hasG5:', grades.body.includes('"code":"G5"'))
const doc = await get('/dsh-hr/app/')
console.log('3 app doc:', doc.status, doc.ct.slice(0, 24), 'shim:', doc.body.includes("/dsh-hr/app"), 'assetsRewrite:', doc.body.includes('/dsh-hr/app/assets/'))
const asset = doc.body.match(/"\/dsh-hr\/app\/assets\/[^"]+\.js"/)
console.log('4 asset path:', asset ? asset[0].slice(0, 60) : 'NONE')
const spa = await get('/dsh-hr/org')
console.log('5 SPA route /org:', spa.status, 'shim:', spa.body.includes("/dsh-hr/app"))
const noPrefix = await get('/dsh-hr/')
console.log('6 root doc:', noPrefix.status, 'shim:', noPrefix.body.includes("/dsh-hr/app"))
srv.close()
process.exit(0)
