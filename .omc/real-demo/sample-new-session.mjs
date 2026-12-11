/** Sample the new-session button for 12s to catch periodic style oscillation. */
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

await ev(`(() => {
  window.__pmSample = []
  window.__pmTimer = setInterval(() => {
    const btn = document.querySelector('[class*="_newSession"]')
    if (!btn) { window.__pmSample.push({ missing: true }); return }
    const st = getComputedStyle(btn)
    const r = btn.getBoundingClientRect()
    const root = btn.closest('[class*="_root"]')
    window.__pmSample.push({
      t: Date.now(),
      w: Math.round(r.width), h: Math.round(r.height),
      x: Math.round(r.x),
      bg: st.backgroundColor, radius: st.borderRadius,
      text: (btn.innerText ?? '').trim().slice(0, 8),
      rootCls: root ? String(root.className).slice(0, 80) : null,
      bodyTheme: document.body.dataset.pmTheme,
      styleTags: document.querySelectorAll('style[id="pm-studio-design-styles"]').length,
    })
  }, 250)
  return 'sampling'
})()`)
await new Promise(r => setTimeout(r, 12000))
const raw = await ev(`(() => { clearInterval(window.__pmTimer); return JSON.stringify(window.__pmSample) })()`)
const samples = JSON.parse(raw)
const norm = s => JSON.stringify({ w: s.w, h: s.h, x: s.x, bg: s.bg, radius: s.radius, text: s.text, root: s.rootCls, theme: s.bodyTheme, tags: s.styleTags })
const uniq = new Map()
for (const s of samples) {
  const k = norm(s)
  uniq.set(k, (uniq.get(k) ?? 0) + 1)
}
console.log('SAMPLES', samples.length, 'DISTINCT', uniq.size)
for (const [k, n] of uniq) console.log(n + 'x', k.slice(0, 220))
// Detect alternation
const seq = samples.map(s => norm(s)).map(k => k.slice(0, 60))
let flips = 0
for (let i = 1; i < seq.length; i += 1) if (seq[i] !== seq[i - 1]) flips += 1
console.log('FLIPS', flips)
process.exit(0)
