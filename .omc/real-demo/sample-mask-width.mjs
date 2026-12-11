/** Track inner label mask width/transform + mutation rate for 8s. */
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

const out = await ev(`(async () => {
  const btn = document.querySelector('[class*="_newSession"]')
  const mask = btn?.querySelector('[class*="_newSessionLabelMask"], [class*="_newSessionLabel"]')
  const content = btn?.querySelector('[class*="_newSessionContent"]')
  const samples = []
  let mutations = 0
  const mo = new MutationObserver(list => { mutations += list.length })
  if (btn) mo.observe(btn, { attributes: true, subtree: true, attributeFilter: ['style', 'class'] })
  const t0 = performance.now()
  while (performance.now() - t0 < 8000) {
    await new Promise(r => setTimeout(r, 120))
    const m = mask ? mask.getBoundingClientRect() : null
    const c = content ? content.getBoundingClientRect() : null
    const mst = mask ? getComputedStyle(mask) : null
    samples.push({
      mw: m ? m.width.toFixed(3) : null, mh: m ? m.height.toFixed(2) : null,
      cw: c ? c.width.toFixed(3) : null,
      mt: mst ? mst.transform : null,
      maskStyle: mask?.getAttribute('style') ?? null,
    })
  }
  mo.disconnect()
  const uniq = new Map()
  for (const s of samples) { const k = JSON.stringify(s); uniq.set(k, (uniq.get(k) ?? 0) + 1) }
  return JSON.stringify({ samples: samples.length, distinct: uniq.size, mutations, variants: [...uniq.entries()].slice(0, 8) })
})()`)
console.log(String(out).slice(0, 2500))
process.exit(0)
