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
const out = await ev(`(async () => {
  const res = await fetch('/pm/health', { cache: 'no-store' });
  const h = await res.json();
  const projects = await (await fetch('/pm/projects', { cache: 'no-store' })).json();
  let state = null;
  const p = projects?.data?.projects?.[projects.data.projects.length - 1];
  if (p) state = await (await fetch('/pm/projects/' + encodeURIComponent(p.id) + '/state', { cache: 'no-store' })).json();
  const tools = (h.tools ?? h.data?.tools ?? []).map(t => ({ name: t.name ?? t, description: (t.description ?? '').slice(0, 120) }));
  return JSON.stringify({ health: { status: h.status, count: tools.length, tools }, projects: (projects?.data?.projects ?? []).map(x => ({ id: x.id, title: x.title })), state: state?.data ? { workspace: state.data.workspace, evidence: state.data.evidence?.length } : null, url: location.href, body: document.body.innerText.slice(0, 400) });
})()`)
console.log(out)
process.exit(0)
