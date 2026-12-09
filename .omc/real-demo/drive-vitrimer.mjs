/** Drive the ethylene-vitrimer research session over CDP. */
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire('D:/codes/dsh_workspace/dsh-desktop/dsh-plugin-desktop/package.json')
const WebSocket = require('ws')
const port = process.env.CDP_PORT ?? '9335'
const outDir = 'D:/pm-acceptance/ga-6curve-2026-12-03/polymer-research-2026-12-05'
const brief = readFileSync(`${outDir}/agent-brief.txt`, 'utf8')
const started = Date.now()

let targets = []
for (let i = 0; i < 60; i += 1) {
  try {
    targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json()
    if (targets.some(t => t.type === 'page' && t.url.includes('127.0.0.1'))) break
  } catch {}
  await new Promise(r => setTimeout(r, 2000))
}
const page = targets.find(t => t.type === 'page' && t.url.includes('127.0.0.1'))
if (page === undefined) throw new Error('no main shell target')
const socket = new WebSocket(page.webSocketDebuggerUrl)
let nextId = 1
const pending = new Map()
socket.on('message', raw => {
  const m = JSON.parse(String(raw))
  if (m.id !== undefined && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) }
})
await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject) })
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = nextId++
  socket.send(JSON.stringify({ id, method, params }))
  pending.set(id, m => m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result))
  setTimeout(() => reject(new Error(`timeout ${method}`)), 60000)
})
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (r.exceptionDetails !== undefined) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400))
  return r.result?.value
}

await send('Runtime.enable')
await send('Page.enable')
await new Promise(r => setTimeout(r, 2500))
await evaluate(`(() => {
  const b = [...document.querySelectorAll('button')].find(x => /返回研究对话/.test(x.textContent ?? ''))
  if (b) { b.click(); return 'clicked' }
  return 'not-open'
})()`)
await new Promise(r => setTimeout(r, 1500))
const newSession = await evaluate(`(() => {
  const b = document.querySelector('[data-pane="sidebar"] button[class$="_newSession"]')
  if (b) { b.click(); return 'clicked' }
  return 'missing'
})()`)
console.log('NEW_SESSION', newSession)
await new Promise(r => setTimeout(r, 2500))
const composerReady = await evaluate(`(() => {
  const card = document.querySelector('[data-composer-card]')
  const editor = card?.querySelector('[contenteditable="true"], textarea')
  if (editor === null || editor === undefined) return 'no-editor'
  editor.focus()
  return 'ready'
})()`)
console.log('COMPOSER', composerReady)
if (composerReady !== 'ready') throw new Error('composer did not appear')
const typed = await evaluate(`(() => {
  const card = document.querySelector('[data-composer-card]')
  const editor = card.querySelector('[contenteditable="true"], textarea')
  editor.focus()
  const ok = document.execCommand('insertText', false, ${JSON.stringify(brief)})
  return ok + ':' + ((editor.textContent ?? editor.value ?? '').length)
})()`)
console.log('TYPED', typed)
const sent = await evaluate(`(() => {
  const card = document.querySelector('[data-composer-card]')
  const btn = [...card.querySelectorAll('button')].find(b => !b.disabled && (b.className.includes('_primary') || /发送|Send/.test(b.getAttribute('aria-label') ?? '')))
  if (btn === undefined) return 'no-enabled-send'
  btn.click()
  return 'sent'
})()`)
console.log('SEND', sent)
if (sent !== 'sent') throw new Error('send button not found')

const deadline = Date.now() + 45 * 60 * 1000
let stable = 0
let lastEvidence = -1
let projectId = ''
while (Date.now() < deadline) {
  await new Promise(r => setTimeout(r, 12000))
  const state = await evaluate(`(async () => {
    try {
      const res = await fetch('/pm/projects', { cache: 'no-store' })
      const payload = await res.json()
      const projects = payload?.data?.projects ?? []
      const target = projects.find(p => /乙烯\\s*vitrimer|vitrimer 结晶|结晶机理复现/i.test(p.title))
      if (!target) return JSON.stringify({ projects: projects.length, noTarget: true })
      const st = await fetch('/pm/projects/' + encodeURIComponent(target.id) + '/state', { cache: 'no-store' })
      const sp = await st.json()
      const region = document.querySelector('[data-conversation-region]')
      const text = region?.innerText ?? ''
      const streaming = text.includes('深度求索中') || !!document.querySelector('[data-composer-card] button[aria-label*="停止"]')
      return JSON.stringify({
        projects: projects.length, id: target.id, title: target.title,
        evidence: sp?.data?.evidence?.length ?? 0, streaming,
        done: /完成|MATCH|PARTIAL|GAP|报告路径|结论|vitrimer-vs-paper-agent/.test(text.slice(-9000)),
        tail: text.slice(-220),
      })
    } catch (e) { return JSON.stringify({ error: String(e).slice(0, 160) }) }
  })()`)
  const s = JSON.parse(state)
  console.log(new Date().toISOString(), 'POLL', JSON.stringify(s).slice(0, 520))
  if (s.id !== undefined && s.evidence >= 2 && s.streaming === false && s.done === true
      && s.evidence === lastEvidence) {
    stable += 1
    if (stable >= 2) { projectId = s.id; break }
  } else stable = 0
  lastEvidence = s.evidence ?? -1
}

if (projectId === '') { console.log('TIMEOUT_NO_SETTLE'); process.exit(2) }
await new Promise(r => setTimeout(r, 5000))
const tail = await evaluate(`(() => (document.querySelector('[data-conversation-region]')?.innerText ?? '').slice(-18000))()`)
writeFileSync(`${outDir}/session-vitrimer.txt`, tail, 'utf8')
console.log('TAIL_START')
console.log(tail)
console.log('TAIL_END')
console.log(`DRIVE_DONE project=${projectId} minutes=${((Date.now() - started) / 60000).toFixed(1)}`)
process.exit(0)
