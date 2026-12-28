/** Background consolidation ("sleep", docs 13 §12.5 loop ③ fallback): after a turn ends
 * with unreflected scientific signals, one bounded LLM call distills them into candidate
 * units. The call uses the session's own provider/model route, must cite signal ids, and
 * produces nothing when the model does not answer with usable JSON. */

import { createUserMessage, type GenerateOptions, type LlmRuntime, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { SCIBRAIN_SOURCE } from './message-source.ts'
import { normalizeUnitDraft } from './vault.ts'
import { CONSOLIDATABLE_KINDS, type LearningSignal } from './signals.ts'
import type { MindResult } from './types.ts'

/** Actor identity for units distilled by the background reflection. */
export const REFLECT_ACTOR = 'scibrain:reflect'

/** Bounds of one consolidation call. `maxTokens` leaves room for six short units plus a model that reasons before answering. */
export const CONSOLIDATION_LIMITS = Object.freeze({ maxUnits: 6, maxTokens: 3_000, timeoutMs: 60_000, maxSignalChars: 700 })

/** The one service operation consolidation needs (bound to the reflect actor). */
export type ConsolidateLearn = (input: { readonly units: readonly unknown[]; readonly signalIds: readonly string[] }) => Promise<MindResult<{ readonly created: ReadonlyArray<{ readonly id: string }>; readonly reflected: number }>>

/** Inputs to one consolidation run. */
export interface ConsolidateDeps {
  readonly llm: Pick<LlmRuntime, 'prepareCall'>
  readonly route: { readonly provider: string; readonly model: string }
  readonly sessionId: string
  readonly task: string
  readonly signals: readonly LearningSignal[]
  readonly learn: ConsolidateLearn
  readonly signal?: AbortSignal
}

/** Outcome of one consolidation run; undefined when the model produced nothing usable. */
export interface ConsolidateOutcome {
  readonly created: readonly string[]
  readonly reflected: number
  readonly model: string
  /** Why nothing was created, when nothing was (the model declined, answered unusably, or every draft was rejected). */
  readonly note?: string
  /** Set when the answer was cut off and only its complete unit objects could be used. */
  readonly truncated?: true
}

/** The `units` array of a model answer, whole or as far as complete objects reach. */
interface ReadUnits {
  readonly units: readonly unknown[]
  readonly truncated: boolean
}

/**
 * Unit objects that are complete in a cut-off answer: the elements of the `units` array up to the
 * last closed one. The truncated tail is dropped rather than guessed at.
 * @param text - raw model output.
 * @returns complete unit objects, or undefined when no `units` array was opened.
 */
function completeUnitObjects(text: string): unknown[] | undefined {
  const key = text.indexOf('"units"')
  const arrayStart = text.indexOf('[', key)
  if (key < 0 || arrayStart < 0) return undefined
  const units: unknown[] = []
  let depth = 0
  let itemStart = -1
  let inString = false
  for (let index = arrayStart; index < text.length; index += 1) {
    const char = text.charAt(index)
    if (inString) {
      if (char === '\\') index += 1
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') inString = true
    else if (char === '{') {
      if (depth === 0) itemStart = index
      depth += 1
    } else if (char === '}') {
      depth -= 1
      if (depth === 0 && itemStart >= 0) {
        try {
          units.push(JSON.parse(text.slice(itemStart, index + 1)) as unknown)
        } catch {
          // Not a well-formed object after all; leave it out.
        }
      }
    } else if (char === ']' && depth === 0) break
  }
  return units
}

function readUnits(text: string): ReadUnits | undefined {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(text.slice(start, end + 1)) as unknown
  } catch {
    const complete = completeUnitObjects(text)
    return complete === undefined ? undefined : { units: complete, truncated: true }
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.units)) return undefined
  return { units: parsed.units, truncated: false }
}

/**
 * Explain an answer that yielded no citable unit draft.
 * @param text - raw model output.
 * @returns a short reason for the operations log.
 */
export function explainUnusable(text: string): string {
  const answer = text.trim()
  if (answer === '') return 'empty answer'
  const read = readUnits(answer)
  if (read === undefined) {
    return answer.includes('{')
      ? `unparseable JSON in a ${String(answer.length)}-character answer`
      : `no JSON object in a ${String(answer.length)}-character answer`
  }
  if (read.units.length === 0) return 'model found nothing worth keeping'
  return 'units cited no recorded signal or failed validation'
}

/** Fields of a distilled unit the model may supply. */
const UNIT_FIELDS = ['type', 'title', 'summary', 'whenToUse', 'category', 'steps', 'heuristics', 'pitfalls', 'checks', 'conditions', 'tags', 'domains', 'confidence'] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

/** System prompt of the consolidation call. */
export const CONSOLIDATION_SYSTEM = [
  '你是科研智能体的 SciBrain 复盘模块。下面是一次科研任务中自动记录的「学习信号」，请只根据这些信号提炼可迁移的科研经验。',
  '规则：',
  '1. 每条经验写成一句可执行的规则（何时适用 + 做什么/别做什么）；不写一次性数值，不复制原始数据。字段要短：title≤30 字、summary≤80 字、whenToUse≤30 字。',
  '2. type 只能是 experience（category: heuristic|pitfall|correction|rule）或 concept；最多 3 条（上限 6）；没有可迁移内容时返回 {"units":[]}。',
  '3. 每条必须引用至少一个 signalId，且只能使用给出的 id。',
  '4. 经验是方法建议不是证据：不下科学结论，只写「下次怎么做」。',
  '5. 只输出 JSON，不要解释、不要 Markdown 代码块。格式：{"units":[{"type":"experience","category":"rule","title":"...","summary":"...","whenToUse":"...","checks":["..."],"tags":["..."],"signalIds":["SG-..."]}]}',
].join('\n')

/** User prompt of the consolidation call. */
export function consolidationPrompt(task: string, signals: readonly LearningSignal[]): string {
  const items = signals.map(signal => ({
    id: signal.id,
    kind: signal.kind,
    ...(signal.tool === undefined ? {} : { tool: signal.tool }),
    title: signal.title,
    detail: clip(signal.detail, CONSOLIDATION_LIMITS.maxSignalChars),
    ...(signal.changedKeys === undefined ? {} : { changedKeys: signal.changedKeys }),
    ...(signal.fixedValues === undefined ? {} : { fixedValues: signal.fixedValues }),
    ...(signal.context === undefined ? {} : { context: signal.context }),
  }))
  return `任务：${clip(task, 400)}\n学习信号（JSON）：\n${JSON.stringify(items)}`
}

type Distilled = { readonly draft: Record<string, unknown>; readonly signalIds: string[] }

/**
 * Keep the unit objects that cite a recorded signal and validate as a unit draft.
 * @param units - unit objects read from the model answer.
 * @param allowedSignalIds - ids the model may cite.
 * @returns normalized drafts with their cited signal ids.
 */
function distilUnits(units: readonly unknown[], allowedSignalIds: ReadonlySet<string>): Distilled[] {
  const results: Distilled[] = []
  for (const raw of units.slice(0, CONSOLIDATION_LIMITS.maxUnits)) {
    if (!isRecord(raw) || !Array.isArray(raw.signalIds)) continue
    const signalIds = [...new Set(raw.signalIds.filter((id): id is string => typeof id === 'string' && allowedSignalIds.has(id)))]
    if (signalIds.length === 0) continue
    const draft: Record<string, unknown> = {}
    for (const field of UNIT_FIELDS) if (raw[field] !== undefined) draft[field] = raw[field]
    const normalized = normalizeUnitDraft(draft)
    if (!normalized.ok) continue
    results.push({ draft, signalIds })
  }
  return results
}

/**
 * Extract distilled unit drafts from the model answer.
 * @param text - raw model output (JSON, possibly fenced or cut off).
 * @param allowedSignalIds - ids the model may cite.
 * @returns normalized drafts with their cited signal ids.
 */
export function parseConsolidation(text: string, allowedSignalIds: ReadonlySet<string>): Distilled[] {
  const read = readUnits(text)
  return read === undefined ? [] : distilUnits(read.units, allowedSignalIds)
}

/** The model's answer with how the stream ended. */
interface Answer {
  readonly text: string
  /** Provider finish kind (`max-tokens`, `stop`, …) when the stream reported one. */
  readonly finish?: string
  readonly outputTokens?: number
  readonly reasoningTokens?: number
}

/** Join streamed text deltas into the model's answer, remembering how the stream ended. */
async function streamAnswer(stream: AsyncIterable<StreamChunk>): Promise<Answer> {
  let text = ''
  let finish: string | undefined
  let outputTokens: number | undefined
  let reasoningTokens: number | undefined
  for await (const chunk of stream) {
    if (chunk.type === 'text-delta') text += chunk.text
    else if (chunk.type === 'finish') finish = chunk.reason.kind
    else if (chunk.type === 'usage') {
      outputTokens = chunk.usage.outputTokens
      reasoningTokens = chunk.usage.reasoningTokens
    }
  }
  return {
    text,
    ...(finish === undefined ? {} : { finish }),
    ...(outputTokens === undefined ? {} : { outputTokens }),
    ...(reasoningTokens === undefined ? {} : { reasoningTokens }),
  }
}

/**
 * Distill unreflected scientific signals of one session into candidate units.
 * @param deps - LLM runtime, route, signals and the learn operation.
 * @returns created unit ids and how many signals were marked reflected, or undefined when the model produced nothing usable.
 */
export async function consolidate(deps: ConsolidateDeps): Promise<ConsolidateOutcome | undefined> {
  const signals = deps.signals.filter(signal => CONSOLIDATABLE_KINDS.includes(signal.kind) && !signal.reflected).slice(-24)
  if (signals.length === 0) return undefined
  const allowed = new Set(signals.map(signal => signal.id))
  const deadline = AbortSignal.timeout(CONSOLIDATION_LIMITS.timeoutMs)
  const signal = deps.signal === undefined ? deadline : AbortSignal.any([deps.signal, deadline])
  const call = await deps.llm.prepareCall({ ...deps.route, maxTokens: CONSOLIDATION_LIMITS.maxTokens }, signal)
  const options: GenerateOptions = {
    ...call.config,
    messages: [createUserMessage({
      content: [{ type: 'text', text: consolidationPrompt(deps.task, signals) }],
      source: { kind: SCIBRAIN_SOURCE },
    })],
    system: CONSOLIDATION_SYSTEM,
    sessionId: deps.sessionId as NonNullable<GenerateOptions['sessionId']>,
    signal,
  }
  const answer = await streamAnswer(call.stream(options))
  const read = readUnits(answer.text)
  const distilled = distilUnits(read?.units ?? [], allowed)
  const created: string[] = []
  const rejected: string[] = []
  let reflected = 0
  for (const item of distilled) {
    const learned = await deps.learn({ units: [item.draft], signalIds: item.signalIds })
    if (!learned.ok) {
      rejected.push(learned.error.code)
      continue
    }
    for (const unit of learned.created) created.push(unit.id)
    reflected += learned.reflected
  }
  const cut = read?.truncated === true || answer.finish === 'max-tokens'
  const usage = `output ${answer.outputTokens === undefined ? '?' : String(answer.outputTokens)} tokens, reasoning ${answer.reasoningTokens === undefined ? '?' : String(answer.reasoningTokens)} tokens`
  const note = distilled.length === 0
    ? `${explainUnusable(answer.text)}${cut ? `; answer cut off at the token limit (${usage})` : ''}`
    : created.length === 0 ? `every draft rejected by the vault: ${rejected.join('、')}` : undefined
  return {
    created,
    reflected,
    model: deps.route.model,
    ...(note === undefined ? {} : { note }),
    ...(cut ? { truncated: true as const } : {}),
  }
}
