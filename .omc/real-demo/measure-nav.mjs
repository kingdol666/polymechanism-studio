/** Measure sidebar nav rows' computed typography to find mixed styling. */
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
const out = await ev(`(() => {
  const names = ['插件', 'Agent & Skill', '研究工作台', '自动化任务', '文献', '认知引擎', '更多']
  const rows = []
  for (const name of names) {
    const btn = [...document.querySelectorAll('button, [role="button"], a')].find(x => (x.innerText ?? '').trim() === name)
    if (!btn) { rows.push({ name, missing: true }); continue }
    const st = getComputedStyle(btn)
    const span = [...btn.querySelectorAll('span')].find(s => (s.innerText ?? '').trim() === name)
    const sst = span ? getComputedStyle(span) : null
    const r = btn.getBoundingClientRect()
    rows.push({
      name,
      cls: String(btn.className).slice(0, 80),
      rect: [Math.round(r.width), Math.round(r.height)],
      font: st.fontSize + '/' + st.lineHeight,
      pad: st.paddingLeft + ' ' + st.paddingRight,
      gap: st.gap,
      spanFont: sst ? sst.fontSize + '/' + sst.fontWeight : null,
      color: st.color,
    })
  }
  const brand = document.querySelector('[class*="_logoRow"]')
  const nb = document.querySelector('[class*="_newSession"]')
  return JSON.stringify({
    rows,
    brandRect: brand ? (r => [Math.round(r.width), Math.round(r.height)])(brand.getBoundingClientRect()) : null,
    newSession: nb ? (st => ({ font: st.fontSize, rect: [Math.round(nb.offsetWidth), Math.round(nb.offsetHeight)] }))(getComputedStyle(nb)) : null,
    pmBody: document.body.hasAttribute('data-pm-studio'),
  }, null, 1)
})()`)
console.log(out)
process.exit(0)
