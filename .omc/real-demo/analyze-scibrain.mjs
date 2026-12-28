/** Summarize SciBrain evidence from PolyMechanism session logs (session.v4.jsonl[.zstd]).
 *  node analyze-scibrain.mjs <sessionsRoot> [sinceEpochMs]
 * Prints, per session touched since `sinceEpochMs`: header, event counts, tool calls by name,
 * failed calls, SciBrain context injections, and every mind_* call with its arguments/outcome.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

const root = process.argv[2] ?? 'C:/Users/87287/.pmstudio/sessions/--D-pm-acceptance-ga-6curve-2026-12-03--'
const since = Number(process.argv[3] ?? 0)
const ZSTD = 'D:/anaconda3/Library/bin/zstd.exe'

function decode(dir) {
  const file = readdirSync(dir).find(name => name.startsWith('session.v4.jsonl'))
  if (file === undefined) return ''
  const path = join(dir, file)
  if (!file.endsWith('.zstd')) return readFileSync(path, 'utf8')
  return spawnSync(ZSTD, ['-dc', path], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).stdout ?? ''
}

function textOf(message) {
  return (message?.content ?? []).map(block => (block.type === 'text' ? block.text : '')).join('\n')
}

const sessions = []
for (const name of readdirSync(root)) {
  const dir = join(root, name)
  try {
    if (statSync(dir).mtimeMs < since) continue
    const events = decode(dir).split('\n').filter(line => line.trim() !== '').map(line => JSON.parse(line))
    sessions.push({ name, events })
  } catch (cause) {
    console.log(`skip ${name}: ${String(cause).slice(0, 120)}`)
  }
}

const report = []
for (const { name, events } of sessions) {
  const header = events.find(event => event.type === 'session') ?? {}
  const counts = {}
  for (const event of events) counts[event.type] = (counts[event.type] ?? 0) + 1
  const calls = events.filter(event => event.type === 'tool/call')
  const results = events.filter(event => event.type === 'tool/result')
  const byName = {}
  const timeline = []
  const resultByCall = new Map(results.map(event => [event.data?.message?.toolCallId, event.data]))
  for (const call of calls) {
    const tool = String(call.data?.name ?? '')
    byName[tool] = (byName[tool] ?? 0) + 1
    const result = resultByCall.get(call.data?.callId)
    const text = textOf(result?.message)
    const failed = result?.message?.isError === true || /"ok":false/i.test(text)
    let args = call.data?.arguments
    try { args = typeof args === 'string' ? JSON.parse(args) : args } catch { /* keep raw */ }
    timeline.push({
      seq: call.seq, tool, failed,
      code: text.match(/"(?:code|error)":"([A-Z_]+)"/)?.[1] ?? (result?.error?.code ?? ''),
      args: tool.startsWith('mind_') ? args : undefined,
      ok: /"ok":true/.test(text),
    })
  }
  const userMessages = events.filter(event => event.type === 'user/message').map(event => event.data?.message ?? event.data)
  const injections = {
    association: 0,
    digest: 0,
    reminder: 0,
    associatedIds: [],
  }
  for (const message of userMessages) {
    const text = textOf(message)
    if (text.includes('[SciBrain 自动联想]')) {
      injections.association += 1
      injections.associatedIds.push(...[...text.matchAll(/\b((?:PD|EX|CN|SK|SR)-\d+-[a-z0-9]{4,8})/g)].map(match => match[1]))
    }
    if (text.includes('SciBrain 思维结构')) injections.digest += 1
    if (text.includes('SciBrain 复盘提醒')) injections.reminder += 1
  }
  const systemText = textOf(events.find(event => event.type === 'system/message')?.data?.message ?? events.find(event => event.type === 'system/message')?.data)
  const mindCalls = timeline.filter(entry => entry.tool.startsWith('mind_'))
  report.push({
    session: header.id ?? name,
    preset: header.agentPreset ?? '(none)',
    parent: header.parentSession ?? null,
    origin: header.origin ?? null,
    toolCalls: calls.length,
    failedCalls: timeline.filter(entry => entry.failed).map(entry => `${entry.tool}:${entry.code || 'ERR'}`),
    byName,
    systemPromptHasSciBrain: /SciBrain protocol/.test(systemText),
    injections,
    mindCalls: mindCalls.map(entry => ({ seq: entry.seq, tool: entry.tool, ok: entry.ok, args: entry.args })),
  })
}
console.log(JSON.stringify(report, null, 1))
