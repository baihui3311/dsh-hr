/* 冒烟测试:组织编码 + 职位编码自动生成(方案 v3 + 不允许空号)——临时 HRNEXT_DB,不碰真实数据 */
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

function req(method, p, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body)
    const headers = { 'content-type': 'application/json' }
    if (data !== null) headers['content-length'] = Buffer.byteLength(data)
    const rq = http.request({ host: '127.0.0.1', port, path: p, method, headers }, (res) => {
      let buf = ''
      res.on('data', c => buf += c)
      res.on('end', () => { try { resolve({ status: res.statusCode, json: JSON.parse(buf) }) } catch { resolve({ status: res.statusCode, raw: buf.slice(0, 200) }) } })
    })
    rq.on('error', reject)
    if (data !== null) rq.write(data)
    rq.end()
  })
}
const post = (body) => req('POST', '/api/org/units', body)
const seal = (headId) => req('PUT', `/api/org/units/${headId}/seal`, { sealed: true })
const posPost = (body) => req('POST', '/api/org/positions', body)

const results = []
const check = (name, cond, detail) => { results.push(cond); console.log((cond ? 'PASS' : 'FAIL') + ' | ' + name + (detail ? ' | ' + JSON.stringify(detail) : '')) }

/* ===== A. 组织基础 ===== */
let r = await post({ name: '测试根' })
check('A1 建根(无父,code 空)→ code=JT', r.status === 200 && r.json.data?.code === 'JT', r.json.data)
const rootId = r.json.data?.id

r = await post({ name: '测试子1', parentHeadId: rootId })
check('A2 建子(父=JT,code 空)→ code=01(纯流水,无 JT 前缀)', r.status === 200 && r.json.data?.code === '01', r.json.data)
const c01 = r.json.data?.id

r = await post({ name: '测试子2', parentHeadId: rootId })
check('A3 再建(父=JT)→ code=02', r.status === 200 && r.json.data?.code === '02', r.json.data)
const c02 = r.json.data?.id

/* ===== B. 不允许空号:手工跳号制造空缺 → 自动编码回填最小空缺 ===== */
r = await post({ name: '手工跳号04', parentHeadId: rootId, code: '04' })
check('B1 手工编码 04(跳过 03,制造空号)', r.status === 200 && r.json.data?.code === '04', r.json.data)

r = await post({ name: '回填03', parentHeadId: rootId })
check('B2 手工空号后自动创建 → 回填 code=03(不允许空号)', r.status === 200 && r.json.data?.code === '03', r.json.data || { status: r.status, error: r.json.error })

r = await post({ name: '续建05', parentHeadId: rootId })
check('B3 回填后再建 → code=05(序列连续无空号)', r.status === 200 && r.json.data?.code === '05', r.json.data)

/* ===== C. 封存占用:封存编码仍占用,不产生新空号 ===== */
r = await seal(c02)
check('C1 封存组织 02', r.status === 200 && r.json.data?.sealed === true, r.json.data)
r = await post({ name: '封存02后续建', parentHeadId: rootId })
check('C2 封存 02 后新建同级 → code=06(封存号仍占用,无空号)', r.status === 200 && r.json.data?.code === '06', r.json.data)

/* ===== D. 多级与手工兼容 ===== */
r = await post({ name: '测试孙', parentHeadId: c01 })
check('D1 建子(父=01,code 空)→ code=01.01(父码.流水)', r.status === 200 && r.json.data?.code === '01.01', r.json.data)

r = await post({ name: '手工编码部', parentHeadId: rootId, code: 'MANUAL01' })
check('D2 手工编码 MANUAL01(原逻辑)', r.status === 200 && r.json.data?.code === 'MANUAL01', r.json.data)

r = await post({ name: '重复根' })
check('D3 已存在根再建根→409 CONFLICT', r.status === 409 && r.json.error?.code === 'CONFLICT', r.json.error?.message)

/* ===== E. 职位编码(组织 01 下:01-01/01-02/01-03;重名 409;缺组织 400) ===== */
r = await posPost({ orgUnitHeadId: c01, name: '职位1' })
check('E1 组织 01 下首建职位 → 01-01', r.status === 200 && r.json.data?.code === '01-01', r.json.data)
r = await posPost({ orgUnitHeadId: c01, name: '职位2' })
check('E2 同组织第二职位 → 01-02', r.status === 200 && r.json.data?.code === '01-02', r.json.data)
r = await posPost({ orgUnitHeadId: c01, name: '职位3' })
check('E3 同组织第三职位 → 01-03', r.status === 200 && r.json.data?.code === '01-03', r.json.data)
r = await posPost({ orgUnitHeadId: c01, name: '重复码职位', code: '01-01' })
check('E4 职位编码重复 → 409 CONFLICT', r.status === 409 && r.json.error?.code === 'CONFLICT', r.json.error?.message)
r = await posPost({ orgUnitHeadId: c01, name: '手工职位', code: 'POS-MANUAL' })
check('E5 职位手工编码兼容', r.status === 200 && r.json.data?.code === 'POS-MANUAL', r.json.data)
r = await posPost({ name: '无组织职位' })
check('E6 缺所属组织 → 400 VALIDATION_FAILED', r.status === 400 && r.json.error?.code === 'VALIDATION_FAILED', r.json.error?.message)

/* ===== F. 根组织 JT 下职位 → JT-01 ===== */
r = await posPost({ orgUnitHeadId: rootId, name: '集团直属职位' })
check('F1 根 JT 下职位 → JT-01', r.status === 200 && r.json.data?.code === 'JT-01', r.json.data)

server.close()
const pass = results.filter(Boolean).length
console.log(`TOTAL ${results.length} | PASS ${pass} | FAIL ${results.length - pass}`)
try { fs.rmSync(path.dirname(tmpDb), { recursive: true, force: true }) } catch { /* 句柄未完全释放:临时目录留宿可接受 */ }
process.exit(pass === results.length ? 0 : 1)
