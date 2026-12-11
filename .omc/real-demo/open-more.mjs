/** Open the sidebar 更多 menu and dump its items + screenshot. */
import { writeFileSync } from 'node:fs'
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
  const btn = [...document.querySelectorAll('button')].find(x => (x.innerText ?? '').trim() === '更多' || (x.getAttribute('aria-label') ?? '').includes('更多'))
  if (btn) btn.click()
  return !!btn
})()`)
await new Promise(r => setTimeout(r, 1500))
const menu = await ev(`(() => {
  const items = [...document.querySelectorAll('[role="menu"] *, [class*="_menu"] button, [class*="_menuItem"], [class*="_popover"] button')].map(el => ({ tag: el.tagName.toLowerCase(), cls: String(el.className).slice(0, 70), text: (el.innerText ?? '').trim().slice(0, 24) })).filter(x => x.text)
  return JSON.stringify(items.slice(0, 30))
})()`)
console.log('MENU', String(menu).slice(0, 1800))
const shot = await send('Page.captureScreenshot', { format: 'png' })
writeFileSync('D:/codes/dsh_workspace/dsh-desktop/.omc/more-menu.png', Buffer.from(shot.data, 'base64'))
console.log('SHOT_SAVED')
process.exit(0)
