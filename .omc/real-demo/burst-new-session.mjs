/** Click 新会话 from a restored session and burst-capture the transition. */
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire('D:/codes/dsh_workspace/dsh-desktop/dsh-plugin-desktop/package.json')
const WebSocket = require('ws')
const port = process.env.CDP_PORT ?? '9335'
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json()
const page = targets.find(t => t.type === 'page' && t.url.includes('127.0.0.1'))
if (!page) { console.log('NO_PAGE'); process.exit(1) }
const ws = new WebSocket(page.webSocketDebuggerUrl)
let id = 1; const pend = new Map()
ws.on('message', raw => { const m = JSON.parse(String(raw)); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id) } })
await new Promise(r => ws.once('open', r))
const send = (method, params = {}) => new Promise((res, rej) => { const i = id++; ws.send(JSON.stringify({ id: i, method, params })); pend.set(i, m => m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result)); setTimeout(() => rej(new Error('tmo')), 20000) })
const ev = async expr => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.value

const clicked = await ev(`(() => {
  const b = [...document.querySelectorAll('button')].find(x => (x.innerText ?? '').trim().startsWith('新会话'))
  if (!b) return 'no-button'
  b.click(); return 'clicked'
})()`)
console.log('CLICK', clicked)
const t0 = Date.now()
for (let i = 0; i < 12; i += 1) {
  const shot = await send('Page.captureScreenshot', { format: 'png' })
  const ms = Date.now() - t0
  writeFileSync(`D:/codes/dsh_workspace/dsh-desktop/.omc/new-${String(i).padStart(2, '0')}-${ms}.png`, Buffer.from(shot.data, 'base64'))
  const state = await ev(`(() => {
    const region = document.querySelector('[data-conversation-region]')
    const text = (region?.innerText ?? '').replace(/\\s+/g, ' ').slice(0, 80)
    const comp = document.querySelector('[data-composer-card]')
    const comps = document.querySelectorAll('[data-composer-card]').length
    const heroes = document.querySelectorAll('.pm-hero-title').length
    return JSON.stringify({ comps, heroes, text })
  })()`)
  console.log(i, ms + 'ms', state)
  await new Promise(r => setTimeout(r, 200))
}
console.log('BURST_DONE')
process.exit(0)
