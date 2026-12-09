/** Answer the KB-scope question card if present: pick option 1 (closed KB). */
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
const out = await ev(`(() => {
  const region = document.querySelector('[data-conversation-region]')
  if (!region) return 'no-region'
  const buttons = [...region.querySelectorAll('button')]
  const pick = buttons.find(b => /仅封闭知识库/.test(b.textContent ?? ''))
  if (pick) { pick.click(); return 'clicked-closed-kb' }
  return 'no-question; buttons=' + buttons.slice(0, 12).map(b => (b.textContent ?? '').trim().slice(0, 18)).join('|')
})()`)
console.log(out)
process.exit(0)
