/** Open the settings/plugin dialog window and screenshot it. */
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire('D:/codes/dsh_workspace/dsh-desktop/dsh-plugin-desktop/package.json')
const WebSocket = require('ws')
const port = process.env.CDP_PORT ?? '9335'

async function targets() {
  return (await (await fetch(`http://127.0.0.1:${port}/json`)).json())
}
let list = await targets()
const page = list.find(t => t.type === 'page' && t.url.includes('127.0.0.1'))
if (!page) { console.log('NO_MAIN_PAGE'); process.exit(1) }
const ws = new WebSocket(page.webSocketDebuggerUrl)
let id = 1; const pend = new Map()
ws.on('message', raw => { const m = JSON.parse(String(raw)); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id) } })
await new Promise(r => ws.once('open', r))
const send = (method, params = {}) => new Promise((res, rej) => { const i = id++; ws.send(JSON.stringify({ id: i, method, params })); pend.set(i, m => m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result)); setTimeout(() => rej(new Error('tmo')), 20000) })
const ev = async expr => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.value

const buttons = await ev(`JSON.stringify([...document.querySelectorAll('button')].map(b => (b.innerText ?? '').trim().slice(0, 20)).filter(Boolean).slice(0, 40))`)
console.log('BUTTONS', String(buttons).slice(0, 1500))
const clicked = await ev(`(() => {
  const b = [...document.querySelectorAll('button')].find(x => /设置|偏好|Settings/.test(x.innerText ?? ''))
  if (!b) return 'no-settings-button'
  b.click(); return 'clicked'
})()`)
console.log('SETTINGS_CLICK', clicked)
await new Promise(r => setTimeout(r, 3500))
list = await targets()
console.log('TARGETS:', list.map(t => t.type + '|' + t.url.slice(0, 90)).join('\n'))
for (const t of list.filter(x => x.type === 'page' && !x.url.includes('127.0.0.1'))) {
  const w = new WebSocket(t.webSocketDebuggerUrl)
  const got = await new Promise(resolve => { w.once('open', () => resolve(true)); setTimeout(() => resolve(false), 4000) })
  if (!got) { w.close(); continue }
  let nid = 1
  const p2 = new Map()
  w.on('message', raw => { const m = JSON.parse(String(raw)); if (m.id && p2.has(m.id)) { p2.get(m.id)(m); p2.delete(m.id) } })
  const s2 = (method, params = {}) => new Promise(res => { const i = nid++; w.send(JSON.stringify({ id: i, method, params })); p2.set(i, m => res(m.result)); setTimeout(() => res({}), 15000) })
  const shot = await s2('Page.captureScreenshot', { format: 'png' })
  if (shot?.data) {
    writeFileSync(`D:/codes/dsh_workspace/dsh-desktop/.omc/settings-window.png`, Buffer.from(shot.data, 'base64'))
    console.log('SETTINGS_SHOT_SAVED from', t.url.slice(0, 80))
  }
  w.close()
}
process.exit(0)
