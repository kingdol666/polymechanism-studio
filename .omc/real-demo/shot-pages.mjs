/** Click sidebar page entries and screenshot each rendered page. */
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire('D:/codes/dsh_workspace/dsh-desktop/dsh-plugin-desktop/package.json')
const WebSocket = require('ws')
const port = process.env.CDP_PORT ?? '9335'
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json()
const page = targets.find(t => t.type === 'page' && t.url.includes('127.0.0.1'))
const ws = new WebSocket(page.webSocketDebuggerUrl)
let id = 1; const pend = new Map()
ws.on('message', raw => { const m = JSON.parse(String(raw)); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id) } })
await new Promise(r => ws.once('open', r))
const send = (method, params = {}) => new Promise((res, rej) => { const i = id++; ws.send(JSON.stringify({ id: i, method, params })); pend.set(i, m => m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result)); setTimeout(() => rej(new Error('tmo')), 20000) })
const ev = async expr => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.value
const names = (process.env.PAGES ?? '插件,Agent & Skill,研究工作台,文献,认知引擎').split(',')
for (const name of names) {
  const r = await ev(`(() => {
    const b = [...document.querySelectorAll('button')].find(x => (x.innerText ?? '').trim() === ${JSON.stringify(name)})
    if (!b) return 'missing'
    b.click(); return 'clicked'
  })()`)
  await new Promise(r2 => setTimeout(r2, 2000))
  const shot = await send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(`D:/codes/dsh_workspace/dsh-desktop/.omc/page-${name.replace(/[^A-Za-z\u4e00-\u9fff]+/g, '_')}.png`, Buffer.from(shot.data, 'base64'))
  const text = await ev(`(() => (document.querySelector('main')?.innerText ?? document.body.innerText).replace(/\\s+/g, ' ').slice(0, 160))()`)
  console.log(name, r, '|', String(text).slice(0, 150))
}
process.exit(0)
