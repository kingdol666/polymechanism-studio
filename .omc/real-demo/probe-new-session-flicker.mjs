/** Detect double-mounted empty states around the 新会话 click. */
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

const STRUCTURE = `(() => {
  const region = document.querySelector('[data-conversation-region]') ?? document.body
  const main = region.closest('main') ?? region
  const tops = [...main.children].map(el => {
    const r = el.getBoundingClientRect()
    const st = getComputedStyle(el)
    return {
      cls: String(el.className).slice(0, 90),
      rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
      pos: st.position, z: st.zIndex, display: st.display,
      text: (el.innerText ?? '').trim().slice(0, 46).replace(/\\s+/g, ' '),
    }
  })
  const pmHome = [...document.querySelectorAll('.pm-home-hero, [data-pm-home], .pm-hero')].map(el => {
    const r = el.getBoundingClientRect()
    const st = getComputedStyle(el)
    return { cls: String(el.className).slice(0, 80), rect: [Math.round(r.width), Math.round(r.height)], display: st.display, pos: st.position, z: st.zIndex }
  })
  const empties = [...document.querySelectorAll('[class*="_empty"],[class*="_welcome"],[class*="_placeholder"]')].slice(0, 12).map(el => {
    const r = el.getBoundingClientRect()
    return { cls: String(el.className).slice(0, 90), rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], text: (el.innerText ?? '').trim().slice(0, 30).replace(/\\s+/g, ' ') }
  })
  return JSON.stringify({ tops, pmHome, empties }, null, 1)
})()`

const before = await ev(STRUCTURE)
console.log('BEFORE_CLICK:', String(before).slice(0, 1800))
const clicked = await ev(`(() => {
  const b = [...document.querySelectorAll('button')].find(x => (x.innerText ?? '').trim().startsWith('新会话'))
  if (!b) return 'no-button'
  b.click(); return 'clicked'
})()`)
console.log('CLICK', clicked)
for (const delay of [80, 300, 900, 2500]) {
  await new Promise(r => setTimeout(r, delay))
  const shot = await send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(`D:/codes/dsh_workspace/dsh-desktop/.omc/flicker-${delay}.png`, Buffer.from(shot.data, 'base64'))
}
const after = await ev(STRUCTURE)
console.log('AFTER_CLICK:', String(after).slice(0, 2200))
process.exit(0)
