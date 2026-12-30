/* 冒烟测试 v3:组织编码最小空缺回填 + 职位编码自动生成——临时 HRNEXT_DB,不碰真实数据 */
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
const { app, db } = bundle.createHrApp({ webDistDir: 'E:/deepseekharness/dsh-hr/web-dist', spaPrefix: '/dsh-hr' })

const server = app.listen(0, '127.0.0.1')
await new Promise(r => server.on('listening', r))
const port = server.address().port

function reqJson(method, p, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body)
    const req = http.request({ host: '127.0.0.1', port, path: p, method, headers: { 'content-type': 'application/json', ...(data ? { 'content-length': Buffer.byteLength(data) } : {}) } }, (res) => {
      let buf = ''
      res.on('data', c => buf += c)
      res.on('end', () => { try { resolve({ status: res.statusCode, json: JSON.parse(buf) }) } catch { resolve({ status: res.statusCode, raw: buf.slice(0, 200) }) } })
    })
    req.on('error', reject)
    if (data) req.write(data)
    req.end()
  })
}
const postOrg = (body) => reqJson('POST', '/api/org/units', body)
const postPos = (body) => reqJson('POST', '/api/org/positions', body)
const listOrg = () => reqJson('GET', '/api/org/units?all=true')

const results = []
const check = (name, cond, detail) => { results.push(cond); console.log((cond ? 'PASS' : 'FAIL') + ' | ' + name + (detail ? ' | ' + JSON.stringify(detail) : '')) }

const OPEN = '2199-12-31'

// ---- 原 6 项 ----
let r = await postOrg({ name: '测试根' })
check('① 建根(无父,code 空)→ code=JT', r.status === 200 && r.json.data?.code === 'JT', r.json.data)
const rootId = r.json.data?.id

r = await postOrg({ name: '测试子1', parentHeadId: rootId })
check('② 建子(父=JT,code 空)→ code=01(纯流水)', r.status === 200 && r.json.data?.code === '01', r.json.data)
const c01 = r.json.data?.id

r = await postOrg({ name: '测试子2', parentHeadId: rootId })
check('③ 再建(父=JT)→ code=02', r.status === 200 && r.json.data?.code === '02', r.json.data)

r = await postOrg({ name: '测试孙', parentHeadId: c01 })
check('④ 建子(父=01,code 空)→ code=01.01', r.status === 200 && r.json.data?.code === '01.01', r.json.data)

r = await postOrg({ name: '手工编码部', parentHeadId: rootId, code: 'MANUAL01' })
check('⑤ 手工编码 MANUAL01(原逻辑)', r.status === 200 && r.json.data?.code === 'MANUAL01', r.json.data)

r = await postOrg({ name: '重复根' })
check('⑥ 已存在根再建根→409 CONFLICT', r.status === 409 && r.json.error?.code === 'CONFLICT', r.json.error?.message)

// ---- 组织最小空缺回填 ----
r = await postOrg({ name: '测试子3', parentHeadId: rootId })
check('⑦ 建 03(父=JT)→ code=03', r.status === 200 && r.json.data?.code === '03', r.json.data)

// ⑧ db 直删 02(模拟删除:按 head.code 定位,先版本行后头行)
const delOrg = bundle.db.prepare(`SELECT u.id, u.head_id FROM org_unit u JOIN org_unit_head h ON h.id = u.head_id WHERE h.code = ? AND u.effective_to = ?`).get('02', OPEN)
bundle.db.prepare(`DELETE FROM org_unit WHERE head_id = ?`).run(delOrg.head_id)
bundle.db.prepare(`DELETE FROM org_unit_head WHERE id = ?`).run(delOrg.head_id)
check('⑧ 删除组织 02(直删 2 行)', !!delOrg.head_id)

// ⑨ 同父再建(code 空)→ 回填 02
r = await postOrg({ name: '回填子', parentHeadId: rootId })
check('⑨ 删 02 后再建→ 回填 code=02', r.status === 200 && r.json.data?.code === '02', r.json.data)

// ⑩ 再建 → 04(02 已被回填占用)
r = await postOrg({ name: '测试子4', parentHeadId: rootId })
check('⑩ 再建→ code=04', r.status === 200 && r.json.data?.code === '04', r.json.data)

// ---- 职位编码自动生成 ----
// ⑪ 组织 01 下建 3 职位(code 空)→ 01-01/01-02/01-03
r = await postPos({ orgUnitHeadId: c01, name: '职位一' })
check('⑪ 组织01 职位1→ code=01-01', r.status === 200 && r.json.data?.code === '01-01', r.json.data)
r = await postPos({ orgUnitHeadId: c01, name: '职位二' })
check('⑪ 组织01 职位2→ code=01-02', r.status === 200 && r.json.data?.code === '01-02', r.json.data)
r = await postPos({ orgUnitHeadId: c01, name: '职位三' })
check('⑪ 组织01 职位3→ code=01-03', r.status === 200 && r.json.data?.code === '01-03', r.json.data)

// ⑫ db 直删职位 01-02(先版本行后头行)
const delPos = bundle.db.prepare(`SELECT id, head_id FROM position WHERE name = ? AND effective_to = ?`).get('职位二', OPEN)
bundle.db.prepare(`DELETE FROM position WHERE id = ?`).run(delPos.id)
bundle.db.prepare(`DELETE FROM position_head WHERE id = ?`).run(delPos.head_id)
check('⑫ 删除职位 01-02(直删 2 行)', !!delPos.head_id)

// ⑬ 再建(组织 01,code 空)→ 回填 01-02
r = await postPos({ orgUnitHeadId: c01, name: '回填职位' })
check('⑬ 删 01-02 后再建→ 回填 code=01-02', r.status === 200 && r.json.data?.code === '01-02', r.json.data)

// ⑭ 组织 JT(根)下建职位(code 空)→ JT-01
r = await postPos({ orgUnitHeadId: rootId, name: '根直职位' })
check('⑭ 组织JT 职位→ code=JT-01', r.status === 200 && r.json.data?.code === 'JT-01', r.json.data)

server.close()
const pass = results.filter(Boolean).length
console.log(`TOTAL ${results.length} | PASS ${pass} | FAIL ${results.length - pass}`)
try { fs.rmSync(path.dirname(tmpDb), { recursive: true, force: true }) } catch { /* 句柄未释放留宿无害 */ }
process.exit(pass === results.length ? 0 : 1)
