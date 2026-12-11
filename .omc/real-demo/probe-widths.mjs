/** Resize the real window to several widths, screenshot sidebar+view each time. */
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

const probe = async (width, height) => {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await new Promise(r => setTimeout(r, 1200))
  const info = await ev(`(() => {
    const walk = el => ({ cls: String(el.className).slice(0, 90), text: (el.innerText ?? '').trim().slice(0, 28), rect: (r => [Math.round(r.width), Math.round(r.height)])(el.getBoundingClientRect()) })
    const btn = document.querySelector('[class*="_newSession"]')
    const rail = document.querySelector('[class*="_collapsed"]')
    const nav = [...document.querySelectorAll('[class*="_sidebarCol"] [class*="_navRow"], [class*="_navRow"]')].slice(0, 8).map(walk)
    const shop = [...document.querySelectorAll('button, a')].filter(el => /插件|Agent & Skill/.test((el.innerText ?? ''))).map(walk)
    return JSON.stringify({ innerWidth, btn: btn && walk(btn), rail: !!rail, nav, shop })
  })()`)
  console.log(`W=${width}`, String(info).slice(0, 700))
  const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: Math.min(width, 520), height: Math.min(height, 720), scale: 1 } })
  writeFileSync(`D:/codes/dsh_workspace/dsh-desktop/.omc/width-${width}.png`, Buffer.from(shot.data, 'base64'))
}
for (const w of [1000, 860, 720, 1280, 1600]) await probe(w, 800)
await send('Emulation.clearDeviceMetricsOverride', {})
console.log('DONE')
process.exit(0)
