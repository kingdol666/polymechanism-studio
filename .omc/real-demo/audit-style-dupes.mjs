/** Audit duplicate style injection and the new-session button's live styling. */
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

const audit = await ev(`(() => {
  const styles = [...document.querySelectorAll('style')]
  const pmStyles = styles.filter(s => (s.textContent ?? '').includes('--pm-brand'))
  const newSessionRules = pmStyles.map(s => ({
    len: (s.textContent ?? '').length,
    nNew: ((s.textContent ?? '').match(/_newSession/g) ?? []).length,
    head: (s.textContent ?? '').slice(0, 80).replace(/\\s+/g, ' '),
    parent: s.parentElement ? String(s.parentElement.className).slice(0, 40) : null,
    attr: [...s.attributes].map(a => a.name + '=' + String(a.value).slice(0, 24)).join(' '),
  }))
  const btn = document.querySelector('[class*="_newSession"]')
  const btnStyles = btn ? (() => {
    const st = getComputedStyle(btn)
    const keep = ['background-color','color','border','border-color','border-radius','min-height','margin','padding','transition','outline','box-shadow','opacity','visibility','display']
    const map = {}
    for (const k of keep) map[k] = st.getPropertyValue(k)
    return map
  })() : null
  const sheets = [...document.styleSheets].map((ss, i) => {
    let n = 0
    try { n = ss.cssRules.length } catch { n = -1 }
    return { i, n, href: ss.href ? String(ss.href).slice(0, 70) : null, owner: ss.ownerNode ? String(ss.ownerNode.className || ss.ownerNode.nodeName).slice(0, 40) : null }
  }).filter(s => s.n > 500 || s.n === -1)
  return JSON.stringify({
    totalStyles: styles.length,
    pmStyleTags: pmStyles.length,
    pmTagDetails: newSessionRules.slice(0, 8),
    newSessionCount: document.querySelectorAll('[class$="_newSession"]').length,
    btnStyles,
    bigSheets: sheets.slice(0, 12),
  }, null, 1)
})()`)
console.log(audit)
process.exit(0)
