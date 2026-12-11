/** Deep audit of Agent&Skill / workbench / literature pages after settling. */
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
async function openAndRead(name) {
  await ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => (x.innerText ?? '').trim() === ${JSON.stringify(name)}); if (b) b.click(); return !!b })()`)
  await new Promise(r => setTimeout(r, 6000))
  const text = await ev(`(() => (document.querySelector('main')?.innerText ?? document.body.innerText).replace(/\\s+/g, ' ').slice(0, 900))()`)
  console.log('==', name, '==')
  console.log(String(text).slice(0, 900))
}
for (const name of ['Agent & Skill', '研究工作台', '文献']) await openAndRead(name)
process.exit(0)
