/** Inject the 2.6.3 pill rules live, verify transitions freeze + no hover flips. */
import { createHash } from 'node:crypto'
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

const css = `
body[data-pm-studio] .dshDesktopSidebarSurface [class$="_newSession"],
body[data-pm-studio] [class$="_root"]:has(> [class$="_logoRow"]) [class$="_newSession"] { transition: none !important; animation: none !important; }
body[data-pm-studio] .dshDesktopSidebarSurface [class*="_newSession"] *,
body[data-pm-studio] [class$="_root"]:has(> [class$="_logoRow"]) [class*="_newSession"] * { transition: none !important; animation: none !important; }
body[data-pm-studio] .dshDesktopSidebarSurface [class*="_newSessionShortcut"],
body[data-pm-studio] [class$="_root"]:has(> [class$="_logoRow"]) [class*="_newSessionShortcut"] { display: none !important; }`

const injected = await ev(`(() => {
  let t = document.getElementById('pm-hotfix-verify')
  if (!t) { t = document.createElement('style'); t.id = 'pm-hotfix-verify'; document.head.appendChild(t) }
  t.textContent = ${JSON.stringify(css)}
  const parts = ['[class$="_newSession"]', '[class*="_LabelMask"]', '[class*="_Content"]', '[class*="_Shortcut"]']
  const out = parts.map(sel => { const el = document.querySelector(sel); return sel + ' -> ' + (el ? getComputedStyle(el).transitionProperty : 'missing') })
  return out.join(' | ')
})()`)
console.log('TRANSITIONS', injected)

const c = JSON.parse(await ev(`(() => { const b = document.querySelector('[class*="_newSession"]'); const r = b.getBoundingClientRect(); return JSON.stringify({ x: r.x + r.width/2, y: r.y + r.height/2 }) })()`))
const hashes = []
const hovers = []
for (let i = 0; i < 8; i += 1) {
  if (i % 2 === 0) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c.x, y: c.y })
  else await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c.x, y: c.y + 260 })
  await new Promise(r => setTimeout(r, 250))
  hovers.push(await ev(`(() => { const b = document.querySelector('[class*="_newSession"]'); return b ? b.matches(':hover') : 'missing' })()`))
  const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 340, height: 220, scale: 1 } })
  hashes.push(createHash('sha1').update(Buffer.from(shot.data, 'base64')).digest('hex').slice(0, 12))
}
console.log('HOVERS', JSON.stringify(hovers))
console.log('HOVER_FRAMES_DISTINCT', new Set(hashes).size, 'of', hashes.length)
const inner = await ev(`(() => {
  const b = document.querySelector('[class*="_newSession"]')
  if (!b) return 'missing'
  const rows = [...b.querySelectorAll('*')].slice(0, 8).map(el => ({ cls: String(el.className).slice(0, 44), transition: getComputedStyle(el).transitionProperty, display: getComputedStyle(el).display }))
  return JSON.stringify(rows)
})()`)
console.log('INNER', String(inner).slice(0, 1200))
const removed = await ev(`(() => { const t = document.getElementById('pm-hotfix-verify'); if (t) t.remove(); return 'removed' })()`)
console.log('CLEANUP', removed)
process.exit(0)
