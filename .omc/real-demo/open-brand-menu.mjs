/** Click the sidebar brand button (settings entry) and capture any new window. */
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire('D:/codes/dsh_workspace/dsh-desktop/dsh-plugin-desktop/package.json')
const WebSocket = require('ws')
const port = process.env.CDP_PORT ?? '9335'
const targets = async () => (await (await fetch(`http://127.0.0.1:${port}/json`)).json())
const before = await targets()
const page = before.find(t => t.type === 'page' && t.url.includes('127.0.0.1'))
const ws = new WebSocket(page.webSocketDebuggerUrl)
let id = 1; const pend = new Map()
ws.on('message', raw => { const m = JSON.parse(String(raw)); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id) } })
await new Promise(r => ws.once('open', r))
const send = (method, params = {}) => new Promise((res, rej) => { const i = id++; ws.send(JSON.stringify({ id: i, method, params })); pend.set(i, m => m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result)); setTimeout(() => rej(new Error('tmo')), 20000) })
const ev = async expr => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.value
const clicked = await ev(`(() => {
  const b = [...document.querySelectorAll('button')].find(x => (x.innerText ?? '').includes('PolyMechanism'))
  if (!b) return 'no-brand-button'
  b.click(); return 'clicked'
})()`)
console.log('BRAND_CLICK', clicked)
await new Promise(r => setTimeout(r, 3000))
const after = await targets()
const added = after.filter(t => !before.some(b => b.id === t.id))
console.log('NEW_TARGETS:', added.map(t => t.type + '|' + t.url.slice(0, 110)).join('\n') || 'none')
for (const t of added) {
  const w = new WebSocket(t.webSocketDebuggerUrl)
  const ok = await new Promise(resolve => { w.once('open', () => resolve(true)); setTimeout(() => resolve(false), 4000) })
  if (!ok) { w.close(); continue }
  let nid = 1; const p2 = new Map()
  w.on('message', raw => { const m = JSON.parse(String(raw)); if (m.id && p2.has(m.id)) { p2.get(m.id)(m); p2.delete(m.id) } })
  const s2 = (method, params = {}) => new Promise(res => { const i = nid++; w.send(JSON.stringify({ id: i, method, params })); p2.set(i, m => res(m.result)); setTimeout(() => res({}), 15000) })
  const shot = await s2('Page.captureScreenshot', { format: 'png' })
  if (shot?.data) {
    const name = t.url.includes('settings') ? 'settings' : 'extra'
    writeFileSync(`D:/codes/dsh_workspace/dsh-desktop/.omc/${name}-window.png`, Buffer.from(shot.data, 'base64'))
    const text = await s2('Runtime.evaluate', { expression: '(document.body.innerText || "").slice(0, 400)', returnByValue: true })
    console.log(name, 'text:', JSON.stringify(text?.result?.value ?? '').slice(0, 400))
  }
  w.close()
}
process.exit(0)
