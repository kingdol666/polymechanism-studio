/** List running CSS/Web animations, focusing on the new-session subtree. */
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
const out = await ev(`(() => {
  const anims = (document.getAnimations ? document.getAnimations() : []).map(a => {
    const t = a.effect && a.effect.target
    return {
      name: a.animationName ?? a.constructor.name,
      playState: a.playState,
      iterations: a.effect ? a.effect.getTiming().iterations : null,
      duration: a.effect ? a.effect.getTiming().duration : null,
      target: t ? String(t.className).slice(0, 70) : null,
      inNewSession: t ? !!t.closest('[class*="_newSession"]') : false,
    }
  })
  const btn = document.querySelector('[class*="_newSession"]')
  const probe = el => {
    if (!el) return null
    const st = getComputedStyle(el)
    return { cls: String(el.className).slice(0, 80), animation: st.animationName, transition: st.transitionProperty, opacity: st.opacity, filter: st.filter, backgroundImage: String(st.backgroundImage).slice(0, 60) }
  }
  const parts = btn ? [probe(btn), ...[...btn.querySelectorAll('*')].slice(0, 6).map(probe)] : []
  const pseudo = btn ? ['::before', '::after'].map(p => { const st = getComputedStyle(btn, p); return { p, content: st.content, animation: st.animationName, bg: st.backgroundImage.slice(0, 50) } }) : []
  return JSON.stringify({ running: anims.filter(a => a.playState === 'running').length, anims: anims.slice(0, 20), parts, pseudo }, null, 1)
})()`)
console.log(String(out).slice(0, 4000))
process.exit(0)
