/** Hover the new-session button and sample bg every 100ms to catch style flips. */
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

const rect = JSON.parse(await ev(`(() => {
  const btn = document.querySelector('[class*="_newSession"]')
  const r = btn.getBoundingClientRect()
  return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2 })
})()`))
console.log('CENTER', JSON.stringify(rect))
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x, y: rect.y })
await ev(`(() => {
  window.__hv = []
  window.__hvTimer = setInterval(() => {
    const btn = document.querySelector('[class*="_newSession"]')
    if (!btn) { window.__hv.push('missing'); return }
    const st = getComputedStyle(btn)
    const node = btn
    const same = window.__hvNode === node
    window.__hvNode = node
    window.__hv.push({ bg: st.backgroundColor, hover: btn.matches(':hover'), same, t: Date.now() })
  }, 100)
  return 'ok'
})()`)
await new Promise(r => setTimeout(r, 8000))
const raw = await ev(`(() => { clearInterval(window.__hvTimer); return JSON.stringify(window.__hv) })()`)
const s = JSON.parse(raw)
const uniq = new Map()
for (const x of s) { const k = JSON.stringify(x.bg) + ' hover=' + x.hover + ' same=' + x.same; uniq.set(k, (uniq.get(k) ?? 0) + 1) }
console.log('SAMPLES', s.length)
for (const [k, n] of uniq) console.log(n + 'x', k)
let flips = 0
for (let i = 1; i < s.length; i += 1) if (s[i].bg !== s[i - 1].bg) flips += 1
console.log('BG_FLIPS', flips)
const nodeChanges = s.filter(x => x.same === false).length
console.log('NODE_REMOUNTS_IN_WINDOW', nodeChanges)
process.exit(0)
