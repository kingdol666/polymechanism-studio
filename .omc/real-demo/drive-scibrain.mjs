/** Drive one SciBrain acceptance session (A or B) in the dev app over CDP, auto-approving
 * permission prompts and watching the learning trace while the ustc model works.
 *   CDP_PORT=9337 BRIEF=.omc/real-demo/brief-scibrain-A.md OUT=.omc/real-demo/session-scibrain-A.txt node drive-scibrain.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire('D:/codes/dsh_workspace/dsh-desktop/dsh-plugin-desktop/package.json')
const WebSocket = require('ws')
const port = process.env.CDP_PORT ?? '9337'
const briefPath = process.env.BRIEF
const outPath = process.env.OUT ?? 'D:/codes/dsh_workspace/dsh-desktop/.omc/real-demo/session-scibrain.txt'
const workspaceName = process.env.WORKSPACE_NAME ?? 'ga-6curve-2026-12-03'
const maxMinutes = Number(process.env.MAX_MIN ?? 45)
const pollMs = Number(process.env.POLL_MS ?? 15000)
const stableNeeded = Number(process.env.STABLE ?? 4)
if (briefPath === undefined) throw new Error('BRIEF is required')
const brief = readFileSync(briefPath, 'utf8')
const started = Date.now()
const log = (label, value) => console.log(new Date().toISOString(), label, typeof value === 'string' ? value.slice(0, 500) : JSON.stringify(value).slice(0, 700))

let targets = []
for (let i = 0; i < 60; i += 1) {
  try {
    targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json()
    if (targets.some(t => t.type === 'page' && t.url.includes('127.0.0.1'))) break
  } catch { /* retry */ }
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
  setTimeout(() => { if (pending.delete(id)) reject(new Error(`timeout ${method}`)) }, 60000)
})
const evaluate = async expression => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (r.exceptionDetails !== undefined) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400))
  return r.result?.value
}
await send('Runtime.enable')
await new Promise(r => setTimeout(r, 2000))

// SciBrain must be present before the session starts: seeded vault, new sidebar name.
const brain = await evaluate(`(async () => {
  const label = [...document.querySelectorAll('button, [role="button"]')].map(b => (b.textContent ?? '') + '|' + (b.getAttribute('aria-label') ?? '')).find(t => /SciBrain|研究心智/.test(t)) ?? null
  const res = await fetch('/api/pm-mind/overview', { cache: 'no-store' })
  const body = res.ok ? await res.json() : null
  return { sidebar: label === null ? null : label.slice(0, 40), status: res.status, total: body?.stats?.total ?? -1, learning: body?.learning ?? null }
})()`)
log('BRAIN_BOOT', brain)
const created = await evaluate(`(() => {
  const buttons = [...document.querySelectorAll('button')]
  const target = buttons.find(b => (b.getAttribute('aria-label') ?? '').includes(${JSON.stringify(workspaceName)})
    && (b.getAttribute('aria-label') ?? '').includes('新建会话'))
  if (target) { target.click(); return 'clicked' }
  const fallback = document.querySelector('[data-pane="sidebar"] button[class$="_newSession"]')
  if (fallback) { fallback.click(); return 'fallback' }
  return 'missing:' + buttons.map(b => b.getAttribute('aria-label') ?? '').filter(Boolean).filter(x => x.includes('新建会话')).slice(0, 8).join(' || ')
})()`)
log('NEW_SESSION', created)
if (!String(created).startsWith('clicked') && !String(created).startsWith('fallback')) throw new Error(`could not create a session: ${String(created)}`)
await new Promise(r => setTimeout(r, 3500))
const composer = await evaluate(`(() => {
  const card = document.querySelector('[data-composer-card]')
  const editor = card?.querySelector('[contenteditable="true"], textarea')
  if (editor === null || editor === undefined) return 'no-editor'
  editor.focus()
  return 'ready:' + (card?.innerText ?? '').replace(/\\s+/g, ' ').slice(0, 160)
})()`)
log('COMPOSER', composer)
if (!String(composer).startsWith('ready')) throw new Error('composer did not appear')
const typed = await evaluate(`(() => {
  const card = document.querySelector('[data-composer-card]')
  const editor = card.querySelector('[contenteditable="true"], textarea')
  editor.focus()
  const ok = document.execCommand('insertText', false, ${JSON.stringify(brief)})
  return ok + ':' + String((editor.textContent ?? editor.value ?? '').length)
})()`)
log('TYPED', typed)
const sent = await evaluate(`(() => {
  const card = document.querySelector('[data-composer-card]')
  const buttons = [...card.querySelectorAll('button')]
  const btn = buttons.find(b => !b.disabled && String(b.className).includes('_primary'))
    ?? buttons.find(b => !b.disabled && /Send|send|发送/.test(b.getAttribute('aria-label') ?? ''))
  if (btn === undefined) return 'no-enabled-send'
  btn.click()
  return 'sent'
})()`)
log('SEND', sent)
if (sent !== 'sent') throw new Error('send button not found')

const deadline = Date.now() + maxMinutes * 60 * 1000
let stable = 0
let lastLen = -1
let sawBusy = false
let approvals = 0
const timeline = []
while (Date.now() < deadline) {
  await new Promise(r => setTimeout(r, pollMs))
  let state
  try {
    state = JSON.parse(await evaluate(`(async () => {
      const approve = [...document.querySelectorAll('button')].find(b => /^(允许一次|Allow once)$/.test(b.innerText.trim()))
      let approved = false
      if (approve) { approve.click(); approved = true }
      const region = document.querySelector('[data-conversation-region]')
      const text = region?.innerText ?? ''
      const busy = /深度求索中|深度思考中|思考中|正在执行|运行中/.test(text.slice(-4000))
      const res = await fetch('/api/pm-mind/episodes', { cache: 'no-store' })
      const body = res.ok ? await res.json() : null
      return JSON.stringify({
        len: text.length, busy, approved,
        episodes: body?.episodes?.length ?? -1,
        signals: body?.learning?.signals ?? -1,
        unreflected: body?.learning?.unreflected ?? -1,
        autoLearned: body?.learning?.autoLearned ?? -1,
        tail: text.slice(-200).replace(/\\s+/g, ' '),
      })
    })()`))
  } catch (cause) {
    log('ERR', String(cause).slice(0, 200))
    await new Promise(r => setTimeout(r, 5000))
    continue
  }
  if (state.busy) sawBusy = true
  if (state.approved) approvals += 1
  timeline.push({ at: new Date().toISOString(), ...state })
  log('POLL', state)
  if (sawBusy && !state.busy && state.len === lastLen) stable += 1
  else stable = 0
  lastLen = state.len
  if (sawBusy && !state.busy && stable >= stableNeeded) break
}
// Let the turn-end consolidation (4 s debounce + one bounded model call) finish before reading the trace.
await new Promise(r => setTimeout(r, Number(process.env.SETTLE_MS ?? 45000)))
const final = await evaluate(`(async () => {
  const region = document.querySelector('[data-conversation-region]')
  const text = region?.innerText ?? ''
  const res = await fetch('/api/pm-mind/episodes', { cache: 'no-store' })
  const body = res.ok ? await res.json() : null
  return { text, learning: body?.learning ?? null, episodes: body?.episodes ?? [] }
})()`)
writeFileSync(outPath, final.text ?? '', 'utf8')
const shot = await send('Page.captureScreenshot', { format: 'png' })
writeFileSync(outPath.replace(/\.txt$/u, '') + '-end.png', Buffer.from(shot.data, 'base64'))
console.log('[scibrain-drive] REPORT ' + JSON.stringify({
  brief: briefPath, out: outPath, elapsedMin: Math.round((Date.now() - started) / 60000), approvals,
  sawBusy, finished: stable >= stableNeeded, learning: final.learning, episodes: final.episodes,
}))
process.exit(0)
