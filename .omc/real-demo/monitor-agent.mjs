import { createRequire } from 'node:module'
import { appendFileSync } from 'node:fs'
const require = createRequire('D:/codes/dsh_workspace/dsh-desktop/dsh-plugin-desktop/package.json')
const WebSocket = require('ws')
const port = process.env.CDP_PORT ?? '9335'
const projectId = process.env.PROJECT_ID ?? 'PR-23-365a'
const logPath = 'D:/pm-acceptance/ga-6curve-2026-12-03/paper-repro-2026-12-04/monitor.log'
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json()
const page = targets.find(t => t.type === 'page' && t.url.includes('127.0.0.1'))
if (!page) { console.log('NO_PAGE'); process.exit(1) }
const ws = new WebSocket(page.webSocketDebuggerUrl)
let id = 1; const pend = new Map()
ws.on('message', raw => { const m = JSON.parse(String(raw)); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id) } })
await new Promise(r => ws.once('open', r))
const send = (method, params = {}) => new Promise((res, rej) => { const i = id++; ws.send(JSON.stringify({ id: i, method, params })); pend.set(i, m => m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result)); setTimeout(() => rej(new Error('tmo')), 30000) })
const ev = async expr => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.value
for (let i = 0; i < 200; i += 1) {
  const state = await ev(`(async () => {
    const st = await (await fetch('/pm/projects/${projectId}/state', { cache: 'no-store' })).json();
    const text = document.querySelector('[data-conversation-region]')?.innerText ?? '';
    return JSON.stringify({ evidence: st?.data?.evidence?.length ?? 0, status: st?.data?.status ?? null, streaming: text.includes('深度求索中'), tail: text.slice(-260) });
  })()`)
  appendFileSync(logPath, `${new Date().toISOString()} ${state}\n`, 'utf8')
  const s = JSON.parse(state)
  if (!s.streaming && /完成|结论|报告|MATCH|GAP/.test(s.tail)) {
    appendFileSync(logPath, 'SETTLED\n', 'utf8')
    break
  }
  await new Promise(r => setTimeout(r, 15000))
}
process.exit(0)
