/** SciBrain UI audit over CDP: open the SciBrain page, walk the tabs, screenshot each.
 *  CDP_PORT=9337 node audit-scibrain-ui.mjs
 */
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'

const require = createRequire('D:/codes/dsh_workspace/dsh-desktop/dsh-plugin-desktop/package.json')
const WebSocket = require('ws')
const port = process.env.CDP_PORT ?? '9337'
const outDir = 'D:/codes/dsh_workspace/dsh-desktop/.omc'
const targets = await (await fetch(`http://localhost:${port}/json`)).json()
const page = targets.find(target => target.type === 'page' && target.url.includes('127.0.0.1'))
if (page === undefined) {
  console.error('no page target')
  process.exit(1)
}
const ws = new WebSocket(page.webSocketDebuggerUrl)
let nextId = 1
const pending = new Map()
ws.on('message', raw => {
  const msg = JSON.parse(String(raw))
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg)
    pending.delete(msg.id)
  }
})
await new Promise(resolve => ws.once('open', resolve))
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = nextId++
  pending.set(id, msg => msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result))
  ws.send(JSON.stringify({ id, method, params }))
  setTimeout(() => { if (pending.delete(id)) reject(new Error(`timeout ${method}`)) }, 20000)
})
const ev = async expression => {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (result.exceptionDetails) throw new Error(`eval failed: ${JSON.stringify(result.exceptionDetails).slice(0, 400)}`)
  return result.result?.value
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const shot = async name => {
  const screenshot = await send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(`${outDir}/${name}.png`, Buffer.from(screenshot.data, 'base64'))
  return `${outDir}/${name}.png`
}
const clickTab = label => ev(`(() => {
  const tab = [...document.querySelectorAll('[role="tab"]')].find(el => (el.textContent ?? '').startsWith(${JSON.stringify(label)}))
  if (!tab) return false
  tab.click()
  return true
})()`)
const report = {}

report.opened = await ev(`(() => {
  const target = [...document.querySelectorAll('button, [role="button"], a')].find(el => /^SciBrain/.test((el.textContent ?? '').trim()) || /^SciBrain/.test(el.getAttribute('aria-label') ?? ''))
  if (!target) return false
  target.click()
  return true
})()`)
await sleep(1500)
report.title = await ev(`document.querySelector('.pm-mind-page .pm-mind-title')?.textContent ?? null`)
report.stats = await ev(`[...document.querySelectorAll('.pm-mind-stat')].map(el => el.innerText.replace(/\\s+/g, ' ')).join(' | ')`)
report.tabs = await ev(`[...document.querySelectorAll('[role="tab"]')].map(el => el.textContent ?? '')`)
await shot('scibrain-units')

report.traceTab = await clickTab('学习轨迹')
await sleep(1500)
report.episodes = await ev(`[...document.querySelectorAll('.pm-mind-list button.pm-mind-row')].map(el => el.innerText.replace(/\\s+/g, ' ').slice(0, 160))`)
report.signals = await ev(`[...document.querySelectorAll('.pm-mind-signal')].map(el => el.getAttribute('data-kind') + (el.hasAttribute('data-reflected') ? ' [reflected]' : ' [pending]') + ' ' + (el.querySelector('.pm-mind-rowtitle')?.textContent ?? '').slice(0, 80))`)
report.traceShot = await shot('scibrain-trace')

report.structureTab = await clickTab('思维结构')
await sleep(1500)
report.structureCards = await ev(`[...document.querySelectorAll('.pm-mind-structure .pm-mind-card h3')].map(el => el.textContent ?? '')`)
report.structureShot = await shot('scibrain-structure')

report.reviewTab = await clickTab('待审队列')
await sleep(1200)
report.reviewRows = await ev(`[...document.querySelectorAll('.pm-mind-list .pm-mind-rowtitle')].map(el => (el.textContent ?? '').slice(0, 80))`)
report.reviewShot = await shot('scibrain-review')

console.log('[scibrain-ui] REPORT ' + JSON.stringify(report))
process.exit(0)
