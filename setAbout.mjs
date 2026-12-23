/**
 * setAbout.mjs — 给 baihui3311/dsh-hr 补 GitHub About（description + homepage）
 * 结构与 dsh-tooling 仓统一：英文定位句 + 「中文：」功能卖点；homepage=#readme。
 * 凭据：git credential fill（GCM），token 仅驻内存，不打印不落盘。
 */
import { execFileSync } from 'node:child_process'

const out = execFileSync('git', ['credential', 'fill'], {
  input: 'protocol=https\nhost=github.com\n\n',
  encoding: 'utf8',
})
const m = out.match(/^password=(.+)$/m)
if (!m) {
  console.log('NO_CRED')
  process.exit(1)
}
const tok = m[1]
console.log(`CRED_OK prefix=${tok.slice(0, 4)} len=${tok.length}`)

const desc =
  'DSH AI HR (personal edition) plugin for DeepSeek Harness — zero-dependency proxy panel embedding a local HR service (127.0.0.1:8120), offline-ready. 中文：M10 AI HR 个人版面板，经同源 /dsh-hr 反向代理内嵌本机 HR 个人版应用（组织/员工/变动单/合同/预入职/简历/报表），数据为本机单文件库。'
const homepage = 'https://github.com/baihui3311/dsh-hr#readme'

const res = await fetch('https://api.github.com/repos/baihui3311/dsh-hr', {
  method: 'PATCH',
  headers: {
    Authorization: `Bearer ${tok}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json; charset=utf-8',
  },
  body: JSON.stringify({ description: desc, homepage }),
})
if (!res.ok) {
  console.log(`PATCH_FAIL ${res.status} ${(await res.text()).slice(0, 300)}`)
  process.exit(1)
}
const j = await res.json()
console.log(`PATCH_OK desc=${j.description}`)
console.log(`PATCH_OK homepage=${j.homepage}`)
