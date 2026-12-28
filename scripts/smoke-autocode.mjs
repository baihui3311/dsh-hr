/* 冒烟测试:组织编码自动生成(方案 v3)——临时 HRNEXT_DB,不碰真实数据 */
import http from 'node:http'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'

const tmpDb = path.join(os.tmpdir(), 'm10-autocode-smoke-' + Date.now(), 'hrnext.db')
fs.mkdirSync(path.dirname(tmpDb), { recursive: true })
process.env.HRNEXT_DB = tmpDb

const bundle = await import(pathToFileURL('E:/deepseekharness/dsh-hr/server/dist/bundle.mjs').href)
bundle.migrate()
const { app } = bundle.createHrApp({ webDistDir: 'E:/deepseekharness/dsh-hr/web-dist', spaPrefix: '/dsh-hr' })

const server = app.listen(0, '127.0.0.1')
await new Promise(r => server.on('listening', r))
const port = server.address().port

function post(body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body)
    const req = http.request({ host: '127.0.0.1', port, path: '/api/org/units', method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } }, (res) => {
      let buf = ''
      res.on('data', c => buf += c)
      res.on('end', () => { try { resolve({ status: res.statusCode, json: JSON.parse(buf) }) } catch { resolve({ status: res.statusCode, raw: buf.slice(0, 200) }) } })
    })
    req.on('error', reject)
    req.write(data)
    req.end()
  })
}

const results = []
const check = (name, cond, detail) => { results.push(cond); console.log((cond ? 'PASS' : 'FAIL') + ' | ' + name + (detail ? ' | ' + JSON.stringify(detail) : '')) }

// ① 建根(无父,code 空)→ 定稿规则:根编码固定 JT
let r = await post({ name: '测试根' })
check('① 建根(无父,code 空)→ code=JT', r.status === 200 && r.json.data?.code === 'JT', r.json.data)
const rootId = r.json.data?.id

// ② 建子(父=JT,code 空)→ 定稿规则:父=JT → 子码纯流水 01(不带 JT 前缀)
r = await post({ name: '测试子1', parentHeadId: rootId })
check('② 建子(父=JT,code 空)→ code=01', r.status === 200 && r.json.data?.code === '01', r.json.data)
const c01 = r.json.data?.id

// ③ 再建(父=JT)→ 02
r = await post({ name: '测试子2', parentHeadId: rootId })
check('③ 再建(父=JT)→ code=02', r.status === 200 && r.json.data?.code === '02', r.json.data)

// ④ 给 01 建子(code 空)→ 01.01(父码.流水)
r = await post({ name: '测试孙', parentHeadId: c01 })
check('④ 建子(父=01,code 空)→ code=01.01', r.status === 200 && r.json.data?.code === '01.01', r.json.data)

// ⑤ 带非空 code 创建 → 原逻辑(手工编码兼容)
r = await post({ name: '手工编码部', parentHeadId: rootId, code: 'MANUAL01' })
check('⑤ 手工编码 MANUAL01(原逻辑)', r.status === 200 && r.json.data?.code === 'MANUAL01', r.json.data)

// 附加:已存在根再建根(code 空)→ CONFLICT
r = await post({ name: '重复根' })
check('附加 已存在根再建根→409 CONFLICT', r.status === 409 && r.json.error?.code === 'CONFLICT', r.json.error?.message)

server.close()
const pass = results.filter(Boolean).length
console.log(`TOTAL ${results.length} | PASS ${pass} | FAIL ${results.length - pass}`)
try { fs.rmSync(path.dirname(tmpDb), { recursive: true, force: true }) } catch { /* 句柄未完全释放:临时目录留宿可接受 */ }
process.exit(pass === results.length ? 0 : 1)
