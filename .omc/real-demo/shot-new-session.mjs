/** Screenshot the app + inspect new-session DOM to reproduce the dual-style bug. */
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
const send = (method, params = {}) => new Promise((res, rej) => { const i = id++; ws.send(JSON.stringify({ id: i, method, params })); pend.set(i, m => m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result)); setTimeout(() => rej(new Error('tmo')), 30000) })
const ev = async expr => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.value

const shot = await send('Page.captureScreenshot', { format: 'png' })
writeFileSync(process.env.SHOT_OUT ?? 'D:/codes/dsh_workspace/dsh-desktop/.omc/new-session-before.png', Buffer.from(shot.data, 'base64'))
console.log('SHOT_SAVED')

const dom = await ev(`(() => {
  const q = sel => [...document.querySelectorAll(sel)]
  const describe = el => ({
    tag: el.tagName.toLowerCase(),
    cls: String(el.className).slice(0, 130),
    text: (el.innerText ?? '').trim().slice(0, 40),
    rect: (r => [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)])(el.getBoundingClientRect()),
  })
  const newSession = q('[class*="_newSession"]').map(describe)
  const heroes = q('[class*="hero"], [class*="welcome"], [class*="emptyState"], [class*="splash"]').map(describe)
  const pmHome = q('.pm-home, [class*="_pmHome"], .pm-quick').map(describe)
  const brandRows = q('[class*="_logoRow"]').map(describe)
  return JSON.stringify({ newSession, heroes: heroes.slice(0, 8), pmHome: pmHome.slice(0, 8), brandRows, bodyHasPm: document.body.hasAttribute('data-pm-studio'), view: location.hash }, null, 1)
})()`)
console.log(dom?.slice(0, 4000))
process.exit(0)
