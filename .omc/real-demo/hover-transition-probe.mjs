/** Sample inner spans (mask/label/shortcut) across hover enter/leave cycles. */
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

const c = JSON.parse(await ev(`(() => {
  const b = document.querySelector('[class*="_newSession"]')
  const r = b.getBoundingClientRect()
  return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2 })
})()`))
const snap = `(() => {
  const b = document.querySelector('[class*="_newSession"]')
  const g = sel => { const el = b?.querySelector(sel); if (!el) return null; const st = getComputedStyle(el); const r = el.getBoundingClientRect(); return { w: +r.width.toFixed(2), o: st.opacity, v: st.visibility, d: st.display } }
  return JSON.stringify({ hover: b?.matches(':hover'), mask: g('[class*="_LabelMask"]'), label: g('[class*="_newSessionLabel"]'), content: g('[class*="_Content"]'), shortcut: g('[class*="_Shortcut"]') })
})()`
const seq = []
for (let cycle = 0; cycle < 3; cycle += 1) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c.x, y: c.y })
  for (let i = 0; i < 5; i += 1) { seq.push('in:' + await ev(snap)); await new Promise(r => setTimeout(r, 90)) }
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c.x, y: c.y + 220 })
  for (let i = 0; i < 5; i += 1) { seq.push('out:' + await ev(snap)); await new Promise(r => setTimeout(r, 90)) }
}
const uniq = new Map()
for (const s of seq) uniq.set(s, (uniq.get(s) ?? 0) + 1)
console.log('DISTINCT_STATES', uniq.size)
for (const [k, n] of uniq) console.log(n + 'x', k.slice(0, 260))
process.exit(0)
