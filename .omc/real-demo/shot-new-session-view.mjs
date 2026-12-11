/** Click 新会话, screenshot the empty-session view, dump style-relevant DOM. */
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

const clicked = await ev(`(() => {
  const b = [...document.querySelectorAll('button')].find(x => (x.innerText ?? '').trim().startsWith('新会话'))
  if (!b) return 'no-button'
  b.click()
  return 'clicked'
})()`)
console.log('CLICK', clicked)
await new Promise(r => setTimeout(r, 2500))
const shot = await send('Page.captureScreenshot', { format: 'png' })
writeFileSync('D:/codes/dsh_workspace/dsh-desktop/.omc/new-session-view.png', Buffer.from(shot.data, 'base64'))
console.log('SHOT_SAVED')
const dom = await ev(`(() => {
  const walk = el => ({ cls: String(el.className).slice(0, 110), text: (el.innerText ?? '').trim().slice(0, 36), rect: (r => [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)])(el.getBoundingClientRect()) })
  const region = document.querySelector('[data-conversation-region]')
  const main = document.querySelector('main') ?? document.body
  const big = [...main.querySelectorAll('*')].filter(el => {
    const t = (el.innerText ?? '').trim()
    return t === '新会话' && el.getBoundingClientRect().width > 150
  }).map(walk)
  const composer = [...document.querySelectorAll('[data-composer-card], [contenteditable="true"], textarea')].map(walk)
  const mainText = (region?.innerText ?? main.innerText ?? '').slice(0, 500)
  return JSON.stringify({ bigNewSession: big.slice(0, 6), composer: composer.slice(0, 4), mainText, url: location.href.slice(0, 80) }, null, 1)
})()`)
console.log(dom?.slice(0, 3000))
process.exit(0)
