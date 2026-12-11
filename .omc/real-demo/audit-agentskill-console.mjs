/** Capture console errors while opening the Agent & Skill page. */
import { createRequire } from 'node:module'
const require = createRequire('D:/codes/dsh_workspace/dsh-desktop/dsh-plugin-desktop/package.json')
const WebSocket = require('ws')
const port = process.env.CDP_PORT ?? '9335'
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json()
const page = targets.find(t => t.type === 'page' && t.url.includes('127.0.0.1'))
const ws = new WebSocket(page.webSocketDebuggerUrl)
let id = 1; const pend = new Map()
const logs = []
ws.on('message', raw => {
  const m = JSON.parse(String(raw))
  if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); return }
  if (m.method === 'Runtime.consoleAPICalled' && m.params?.type !== 'log') {
    logs.push([m.params.type, (m.params.args ?? []).map(a => String(a.value ?? a.description ?? '')).join(' ').slice(0, 220)].join(': '))
  }
  if (m.method === 'Runtime.exceptionThrown') {
    logs.push('exception: ' + String(m.params?.exceptionDetails?.exception?.description ?? m.params?.exceptionDetails?.text ?? '').slice(0, 260))
  }
})
await new Promise(r => ws.once('open', r))
const send = (method, params = {}) => new Promise((res, rej) => { const i = id++; ws.send(JSON.stringify({ id: i, method, params })); pend.set(i, m => m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result)); setTimeout(() => rej(new Error('tmo')), 20000) })
await send('Runtime.enable')
await send('Log.enable')
const ev = async expr => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.value
// reopen the page to force a fresh fetch
await ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => (x.innerText ?? '').trim() === '对话'); if (b) b.click(); return 'switched' })()`)
await new Promise(r => setTimeout(r, 800))
await ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => (x.innerText ?? '').trim() === 'Agent & Skill'); if (b) b.click(); return !!b })()`)
await new Promise(r => setTimeout(r, 7000))
console.log('LOGS:')
for (const line of logs.slice(-14)) console.log(' -', line)
const state = await ev(`(() => (document.querySelector('main')?.innerText ?? '').replace(/\\s+/g,' ').slice(0, 260))()`)
console.log('PAGE:', state)
process.exit(0)
