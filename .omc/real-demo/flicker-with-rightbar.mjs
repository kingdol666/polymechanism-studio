/** Open the right rail, then diff repeated shots of the new-session button area. */
import { writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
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

const opened = await ev(`(() => {
  const b = [...document.querySelectorAll('button')].find(x => /研究证据/.test(x.innerText ?? ''))
  if (b) { b.click(); return 'clicked-evidence' }
  const rail = [...document.querySelectorAll('button')].find(x => /右栏|侧栏|sidebar/i.test(x.getAttribute('aria-label') ?? ''))
  if (rail) { rail.click(); return 'clicked-rail-toggle' }
  return 'no-entry'
})()`)
console.log('RIGHTBAR', opened)
await new Promise(r => setTimeout(r, 2000))
const rect = JSON.parse(await ev(`(() => {
  const b = document.querySelector('[class*="_newSession"]')
  const r = b.getBoundingClientRect()
  return JSON.stringify({ x: Math.max(0, r.x - 4), y: Math.max(0, r.y - 4), width: Math.min(520, r.width + 8), height: Math.min(120, r.height + 8) })
})()`))
const hashes = []
for (let i = 0; i < 14; i += 1) {
  const shot = await send('Page.captureScreenshot', { format: 'png', clip: { ...rect, scale: 1 } })
  const buf = Buffer.from(shot.data, 'base64')
  const h = createHash('sha1').update(buf).digest('hex').slice(0, 12)
  hashes.push(h)
  writeFileSync(`D:/codes/dsh_workspace/dsh-desktop/.omc/btn-frame-${String(i).padStart(2, '0')}.png`, buf)
  await new Promise(r => setTimeout(r, 350))
}
console.log('HASHES', hashes.join(' '))
const uniq = new Set(hashes)
console.log('DISTINCT_FRAMES', uniq.size, 'of', hashes.length)
process.exit(0)
