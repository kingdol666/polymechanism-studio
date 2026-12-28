/** Learning-signal vocabulary and pure extractors for the SciBrain capture loop (docs 13 §12.3).
 *
 * A signal is one thing worth remembering from a research session: a tool call that
 * failed (and how it was fixed), a gate that blocked a conclusion, a hypothesis that
 * was settled, data that failed QC, an experience that proved harmful, a user
 * correction. Extractors are pure: they map one finished tool call to zero or more
 * drafts; pairing failures with later successes is done by `CorrectionPairing`.
 * Nothing here touches the filesystem or the Host runtime. */

export const SIGNAL_KINDS = Object.freeze([
  'task',
  'tool-error',
  'tool-correction',
  'permission-denied',
  'gate-blocked',
  'hypothesis-settled',
  'gate-verdict',
  'qc-flag',
  'experience-harmful',
  'user-correction-cue',
] as const)

/** One learning-signal kind. */
export type SignalKind = (typeof SIGNAL_KINDS)[number]

/** Kinds the brain files into the vault by itself (observed, not interpreted). */
export const AUTO_LEARNED_KINDS: readonly SignalKind[] = Object.freeze(['tool-correction', 'permission-denied'])

/** Scientific outcome kinds the background consolidation may distill. */
export const CONSOLIDATABLE_KINDS: readonly SignalKind[] = Object.freeze([
  'gate-blocked', 'hypothesis-settled', 'gate-verdict', 'qc-flag', 'experience-harmful', 'user-correction-cue',
])

/** Scalar view of a tool call's arguments (arrays/objects collapse to placeholders). */
export type SignalArgs = Readonly<Record<string, string | number | boolean>>

/** Structured pointers carried by a signal (project, hypothesis, units, failed rules). */
export interface SignalContext {
  readonly projectId?: string
  readonly hypothesisId?: string
  readonly hypothesisStatus?: string
  readonly unitIds?: readonly string[]
  readonly rules?: readonly string[]
  readonly verdict?: string
  readonly excerpt?: string
  /** Who the signal is about when it is not the whole session (the preset or subagent a denial applies to). */
  readonly scope?: string
}

/** One captured learning signal as stored in the episode log. */
export interface LearningSignal {
  readonly id: string
  readonly at: string
  readonly sessionId: string
  readonly kind: SignalKind
  readonly tool?: string
  readonly title: string
  readonly detail: string
  readonly errorCode?: string
  readonly args?: SignalArgs
  readonly fixArgs?: SignalArgs
  /** Argument paths that had to change before the retry succeeded (`factors[0]`); empty means the retry was identical. */
  readonly changedKeys?: readonly string[]
  /** Short description of the value each changed path took in the successful call (absent when the path was removed). */
  readonly fixedValues?: Readonly<Record<string, string>>
  readonly preset?: string
  readonly callId?: string
  readonly context?: SignalContext
  readonly resolvedBy?: string
  readonly reflected: boolean
  readonly unitIds?: readonly string[]
}

/** A signal before the episode store assigns identity. */
export type SignalDraft = Omit<LearningSignal, 'id' | 'at' | 'sessionId' | 'reflected'>

/** Successful tool call: the envelope's payload (`data` when present). */
export interface ToolSuccess {
  readonly ok: true
  readonly data?: unknown
}

/** Failed tool call: normalized error envelope. */
export interface ToolFailureOutcome {
  readonly ok: false
  readonly errorCode?: string
  readonly message: string
  readonly hint?: string
  readonly detail?: unknown
}

/** Normalized outcome of one finished tool call. */
export type ToolOutcome = ToolSuccess | ToolFailureOutcome

const MAX_TITLE = 200
const MAX_DETAIL = 600
const MAX_ARGS = 14
const MAX_VALUE = 160
const SECRET_KEY = /key|token|secret|passw|authoriz|credential|cookie/iu

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function clip(text: string, max: number): string {
  const trimmed = text.trim()
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`
}

function firstString(record: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  return undefined
}

/** Thrown argument-validation failure naming the property the model left out. */
const MISSING_PROPERTY = /missing required property "([^"]+)"/iu
/** Thrown argument-validation failure naming the offending path and its constraint (first line only). */
const INVALID_PROPERTY = /^invalid arguments:\s*"([^"]+)"\s+(\S[^\n]*)/iu
const INVALID_ARGUMENTS = /^invalid arguments:/iu
/** Tool-guard rejection of a delegated subagent whose allowlist lacks the tool (vendor/dsh-agent-skill). */
const SUBAGENT_ALLOWLIST = /不在子智能体「(.+?)」的允许清单/u

/** Error key for a rejection by a subagent's tool allowlist. */
export const TOOL_NOT_ALLOWED = 'TOOL_NOT_ALLOWED'

/** Error key prefix of a schema rejection that names the offending argument path. */
const INVALID_PREFIX = 'INVALID_'

function codeToken(text: string): string {
  return text.toUpperCase().replace(/[^A-Z0-9]+/gu, '_').replace(/^_+|_+$/gu, '')
}

/**
 * Classify a thrown failure without a structured code. Schema rejections name the missing
 * or invalid property, which is the lesson itself (`MISSING_PROJECTID`, `INVALID_FACTORS_0`),
 * so it becomes the error key; an allowlist rejection is a permission matter, not a tool bug.
 */
function thrownCode(message: string): string {
  if (SUBAGENT_ALLOWLIST.test(message)) return TOOL_NOT_ALLOWED
  const missing = message.match(MISSING_PROPERTY)?.[1]
  if (missing !== undefined) return `MISSING_${missing.toUpperCase()}`
  const path = message.match(INVALID_PROPERTY)?.[1]
  if (path !== undefined) return `${INVALID_PREFIX}${codeToken(path)}`
  return INVALID_ARGUMENTS.test(message) ? 'INVALID_ARGS' : 'TOOL_ERROR'
}

/**
 * The required property a schema rejection names, with the message's own casing.
 * @param detail - the failure message.
 * @returns e.g. `projectId` or `to`, or undefined when the message names none.
 */
export function missingProperty(detail: string): string | undefined {
  return detail.match(MISSING_PROPERTY)?.[1]
}

/**
 * The argument path and constraint named by a schema rejection, when it says so.
 * @param detail - the failure message.
 * @returns e.g. `{ path: 'factors[0]', constraint: 'must be an object' }`.
 */
export function invalidArgument(detail: string): { readonly path: string; readonly constraint: string } | undefined {
  const match = detail.match(INVALID_PROPERTY)
  const path = match?.[1]
  const constraint = match?.[2]
  return path === undefined || constraint === undefined ? undefined : { path, constraint: clip(constraint, 80) }
}

/**
 * Normalize a tool result into an outcome. pm_* and mind_* tools report failure as an
 * `ok:false` envelope inside a successful value; thrown failures arrive as `isError`.
 * @param result - the frozen `tools/result` payload.
 * @returns the normalized outcome.
 */
export function outcomeOf(result: { readonly isError?: boolean; readonly error?: { readonly message?: string; readonly info?: { readonly code?: string } }; readonly value?: unknown }): ToolOutcome {
  if (result.isError === true) {
    const info = result.error?.info
    const message = result.error?.message ?? 'tool call failed'
    return {
      ok: false,
      errorCode: typeof info?.code === 'string' && info.code !== '' ? info.code : thrownCode(message),
      message: clip(message, MAX_DETAIL),
    }
  }
  const value = result.value
  if (isRecord(value) && value.ok === false && isRecord(value.error)) {
    const code = firstString(value.error, ['code'])
    const hint = firstString(value.error, ['hint'])
    return {
      ok: false,
      ...(code === undefined ? {} : { errorCode: code }),
      message: clip(firstString(value.error, ['message']) ?? 'tool call failed', MAX_DETAIL),
      ...(hint === undefined ? {} : { hint: clip(hint, MAX_DETAIL) }),
      ...(value.error.detail === undefined ? {} : { detail: value.error.detail }),
    }
  }
  const data = isRecord(value) && 'data' in value && value.data !== undefined ? value.data : value
  return { ok: true, ...(data === undefined ? {} : { data }) }
}

/**
 * Reduce tool arguments to short scalars. Secret-looking keys are dropped; arrays and
 * objects become placeholders so no raw data or long payloads reach the episode log.
 * @param args - parsed tool arguments.
 * @returns at most 14 scalar entries, or undefined when nothing survives.
 */
export function trimArgs(args: unknown): SignalArgs | undefined {
  if (!isRecord(args)) return undefined
  const trimmed: Record<string, string | number | boolean> = {}
  let count = 0
  for (const [key, value] of Object.entries(args)) {
    if (count >= MAX_ARGS) break
    if (key === 'preset' || key === 'actor' || SECRET_KEY.test(key)) continue
    if (typeof value === 'string') {
      if (value.trim() === '') continue
      trimmed[key] = clip(value, MAX_VALUE)
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      trimmed[key] = value
    } else if (Array.isArray(value)) {
      trimmed[key] = `<array:${String(value.length)}>`
    } else if (isRecord(value)) {
      trimmed[key] = `<object:${String(Object.keys(value).length)}>`
    } else {
      continue
    }
    count += 1
  }
  return count === 0 ? undefined : Object.freeze(trimmed)
}

/** One argument path that had to change before a retry succeeded. */
export interface ArgumentChange {
  readonly path: string
  /** Short description of the value in the successful call; absent when the path was removed. */
  readonly value?: string
}

const MAX_CHANGES = 6
const MAX_DEPTH = 4
const MAX_CHANGE_VALUE = 40

function isSkippedKey(key: string): boolean {
  return key === 'preset' || key === 'actor' || SECRET_KEY.test(key)
}

function describeValue(value: unknown): string {
  if (Array.isArray(value)) return `<array:${String(value.length)}>`
  if (isRecord(value)) return '<object>'
  const text = String(value)
  return text.length > MAX_CHANGE_VALUE ? '<long value>' : text
}

function collectChanges(failed: unknown, fixed: unknown, path: string, depth: number, out: ArgumentChange[]): void {
  if (Array.isArray(failed) && Array.isArray(fixed)) {
    if (depth >= MAX_DEPTH) {
      if (failed.length !== fixed.length) out.push({ path, value: `<array:${String(fixed.length)}>` })
      return
    }
    for (let index = 0; index < Math.max(failed.length, fixed.length) && out.length < MAX_CHANGES; index += 1) {
      collectChanges(failed[index], fixed[index], `${path}[${String(index)}]`, depth + 1, out)
    }
    return
  }
  if (isRecord(failed) && isRecord(fixed)) {
    if (depth >= MAX_DEPTH) {
      if (Object.keys(failed).length !== Object.keys(fixed).length) out.push({ path, value: '<object>' })
      return
    }
    for (const key of new Set([...Object.keys(failed), ...Object.keys(fixed)])) {
      if (out.length >= MAX_CHANGES) return
      if (isSkippedKey(key)) continue
      collectChanges(failed[key], fixed[key], path === '' ? key : `${path}.${key}`, depth + 1, out)
    }
    return
  }
  if (failed === fixed) return
  out.push(fixed === undefined ? { path } : { path, value: describeValue(fixed) })
}

/**
 * Argument paths whose value differs between the failed call and the successful one —
 * including inside arrays and objects (`factors[0]`), which is where schema fixes live.
 * Trimmed views collapse collections, so comparing those would report "nothing changed"
 * for the very fixes worth learning.
 * @param failed - raw arguments of the failed call.
 * @param fixed - raw arguments of the successful call.
 * @returns at most six changes, or undefined when an argument object was not available.
 */
export function argumentChanges(failed: unknown, fixed: unknown): readonly ArgumentChange[] | undefined {
  if (!isRecord(fixed)) return undefined
  const changes: ArgumentChange[] = []
  collectChanges(isRecord(failed) ? failed : {}, fixed, '', 0, changes)
  return changes
}

const CORRECTION_CUE = /不对|错了|不是这样|不是这个|搞错|弄错|弄反|有误|重新(?:做|算|来|分析|跑|检查)|应该用|应该先|\bwrong\b|\bincorrect\b|\bmistake\b|\bmisunderstood\b|\binstead\b|\bredo\b|\bnot what i\b/iu

/** Read one string argument from a trimmed argument view. */
function stringArg(args: SignalArgs | undefined, key: string): string | undefined {
  const value = args?.[key]
  return typeof value === 'string' ? value : undefined
}

/**
 * Whether a user message reads as a correction of the assistant's prior work.
 * Conservative on purpose: it only produces a cue for reflection, never a unit.
 * @param text - the user's message text.
 * @returns true when a correction cue is present.
 */
export function isCorrectionCue(text: string): boolean {
  return CORRECTION_CUE.test(text)
}

/** Collapse whitespace so a request excerpt reads as one paragraph in prompts and lists. */
function oneLine(text: string): string {
  return text.replace(/\s+/gu, ' ').trim()
}

/**
 * Episode header: what the task was, so reflection (and the UI) has context.
 * @param excerpt - opening text of the user's request.
 * @returns a reflected-by-default `task` signal draft.
 */
export function taskSignal(excerpt: string): SignalDraft {
  const text = oneLine(excerpt)
  return {
    kind: 'task',
    title: clip(text.slice(0, 80), MAX_TITLE),
    detail: clip(text, MAX_DETAIL),
    ...(text === '' ? {} : { context: { excerpt: clip(text, MAX_DETAIL) } }),
  }
}

/**
 * Draft the `user-correction-cue` signal for a corrective user message.
 * @param excerpt - the user's message text.
 * @returns the signal draft.
 */
export function userCorrectionSignal(excerpt: string): SignalDraft {
  const text = oneLine(excerpt)
  return {
    kind: 'user-correction-cue',
    title: clip(`用户纠正：${text.slice(0, 60)}`, MAX_TITLE),
    detail: clip(text, MAX_DETAIL),
    context: { excerpt: clip(text, MAX_DETAIL) },
  }
}

function draft(base: SignalDraft, meta: { readonly tool: string; readonly callId?: string; readonly preset?: string }): SignalDraft {
  return {
    ...base,
    tool: meta.tool,
    ...(meta.callId === undefined ? {} : { callId: meta.callId }),
    ...(meta.preset === undefined ? {} : { preset: meta.preset }),
  }
}

/**
 * Extract learning-signal drafts from one finished tool call.
 * @param input - tool name, arguments and normalized outcome.
 * @returns zero or more drafts (unresolved failures yield `tool-error`, awaiting pairing).
 */
export function extractSignals(input: { readonly tool: string; readonly args: unknown; readonly outcome: ToolOutcome; readonly callId?: string; readonly preset?: string }): SignalDraft[] {
  const { tool, outcome } = input
  const meta = { tool, ...(input.callId === undefined ? {} : { callId: input.callId }), ...(input.preset === undefined ? {} : { preset: input.preset }) }
  const args = trimArgs(input.args)
  if (!outcome.ok) {
    const code = outcome.errorCode ?? 'TOOL_FAILED'
    const detail = outcome.hint === undefined ? outcome.message : `${outcome.message}（提示：${outcome.hint}）`
    if (code === 'PERMISSION_DENIED' || code === TOOL_NOT_ALLOWED) {
      const subagent = outcome.message.match(SUBAGENT_ALLOWLIST)?.[1]
      return [draft({
        kind: 'permission-denied',
        title: clip(subagent === undefined ? `${tool}：当前专家无权调用` : `${tool}：子智能体「${subagent}」无权调用`, MAX_TITLE),
        detail: clip(detail, MAX_DETAIL),
        errorCode: code,
        ...(args === undefined ? {} : { args }),
        ...(subagent === undefined ? {} : { context: { scope: subagent } }),
      }, meta)]
    }
    if (code === 'GATE_BLOCKED') {
      const detailRecord = isRecord(outcome.detail) ? outcome.detail : undefined
      const reason = firstString(detailRecord ?? {}, ['kind'])
      const projectId = stringArg(args, 'projectId')
      const hypothesisId = stringArg(args, 'hypothesisId')
      const to = stringArg(args, 'to')
      return [draft({
        kind: 'gate-blocked',
        title: clip(`${tool} 被科研门控拦截${reason === undefined ? '' : `（${reason}）`}`, MAX_TITLE),
        detail: clip(detail, MAX_DETAIL),
        errorCode: code,
        ...(args === undefined ? {} : { args }),
        context: {
          ...(projectId === undefined ? {} : { projectId }),
          ...(hypothesisId === undefined ? {} : { hypothesisId }),
          ...(to === undefined ? {} : { hypothesisStatus: to }),
        },
      }, meta)]
    }
    return [draft({
      kind: 'tool-error',
      title: clip(`${tool} 调用失败：${code}`, MAX_TITLE),
      detail: clip(detail, MAX_DETAIL),
      errorCode: code,
      ...(args === undefined ? {} : { args }),
    }, meta)]
  }
  const data = isRecord(outcome.data) ? outcome.data : undefined
  const projectId = stringArg(args, 'projectId')
  const context = (): SignalContext => (projectId === undefined ? {} : { projectId })
  if (tool === 'pm_hypothesis_transition' && data !== undefined && isRecord(data.hypothesis)) {
    const hypothesis = data.hypothesis
    const status = firstString(hypothesis, ['status'])
    if (status === 'supported' || status === 'refuted') {
      const id = firstString(hypothesis, ['id']) ?? stringArg(args, 'hypothesisId') ?? 'unknown'
      const statement = firstString(hypothesis, ['statement', 'title', 'name', 'claim', 'text'])
      return [draft({
        kind: 'hypothesis-settled',
        title: clip(`假设 ${id} → ${status}`, MAX_TITLE),
        detail: clip(statement === undefined ? `假设 ${id} 被判为 ${status}` : `假设 ${id}「${statement}」被判为 ${status}`, MAX_DETAIL),
        ...(args === undefined ? {} : { args }),
        context: { ...context(), hypothesisId: id, hypothesisStatus: status },
      }, meta)]
    }
    return []
  }
  if (tool === 'pm_gate_check' && data !== undefined) {
    const verdict = firstString(data, ['verdict'])
    const checks = Array.isArray(data.checks) ? data.checks.filter(isRecord) : []
    const failed = checks.filter(check => check.ok === false)
    if ((verdict === 'block' || verdict === 'warn') && failed.length > 0) {
      const rules = failed.map(check => firstString(check, ['rule']) ?? 'unknown').filter((rule, index, all) => all.indexOf(rule) === index)
      const lines = failed.map(check => {
        const rule = firstString(check, ['rule']) ?? 'unknown'
        const detailText = firstString(check, ['detail'])
        return detailText === undefined ? rule : `${rule}: ${detailText}`
      })
      return [draft({
        kind: 'gate-verdict',
        title: clip(`门控 ${verdict}：${rules.join('、')}`, MAX_TITLE),
        detail: clip(lines.join('；'), MAX_DETAIL),
        ...(args === undefined ? {} : { args }),
        context: { ...context(), rules, verdict },
      }, meta)]
    }
    return []
  }
  if ((tool === 'pm_data_qc' || tool === 'pm_fastpath') && data !== undefined) {
    const analysis = isRecord(data.analysis) ? data.analysis : undefined
    const status = firstString(analysis ?? data, ['status'])
    const summary = firstString(analysis ?? data, ['summary'])
    if ((status === 'WARN' || status === 'FAIL') && analysis !== undefined) {
      return [draft({
        kind: 'qc-flag',
        title: clip(`数据 QC ${status}`, MAX_TITLE),
        detail: clip(summary ?? 'QC 报告存在未通过项', MAX_DETAIL),
        ...(args === undefined ? {} : { args }),
        context: context(),
      }, meta)]
    }
    return []
  }
  if (tool === 'mind_apply' && stringArg(args, 'outcome') === 'harmful') {
    const rawIds = isRecord(input.args) && Array.isArray(input.args.unitIds) ? input.args.unitIds.filter((id): id is string => typeof id === 'string') : []
    const note = isRecord(input.args) && typeof input.args.note === 'string' ? input.args.note.trim() : ''
    return [draft({
      kind: 'experience-harmful',
      title: clip(`经验被判有害：${rawIds.join('、') || '未知节点'}`, MAX_TITLE),
      detail: clip(note === '' ? 'mind_apply(outcome=harmful)' : note, MAX_DETAIL),
      ...(args === undefined ? {} : { args }),
      context: { unitIds: rawIds },
    }, meta)]
  }
  return []
}

/**
 * Build the `tool-correction` draft that resolves an earlier `tool-error`.
 * @param input - tool, the failed signal with its raw arguments, and the successful call.
 * @returns the correction draft naming what had to change (empty list = identical retry).
 */
export function correctionSignal(input: { readonly tool: string; readonly failed: LearningSignal; readonly failedArgs: unknown; readonly args: unknown; readonly callId?: string; readonly preset?: string }): SignalDraft {
  const fixArgs = trimArgs(input.args)
  const changes = argumentChanges(input.failedArgs, input.args) ?? []
  const changedKeys = changes.map(change => change.path)
  const fixedValues: Record<string, string> = {}
  for (const change of changes) {
    if (change.value !== undefined) fixedValues[change.path] = change.value
  }
  const how = changes.length === 0 ? '参数未变，原样重试' : `改动：${changedKeys.join('、')}`
  return draft({
    kind: 'tool-correction',
    title: clip(`${input.tool} 纠错：${input.failed.errorCode ?? '失败'} → 成功`, MAX_TITLE),
    detail: clip(`${input.failed.detail}\n修正后调用成功（${how}）`, MAX_DETAIL),
    ...(input.failed.errorCode === undefined ? {} : { errorCode: input.failed.errorCode }),
    ...(input.failed.args === undefined ? {} : { args: input.failed.args }),
    ...(fixArgs === undefined ? {} : { fixArgs }),
    changedKeys,
    ...(Object.keys(fixedValues).length === 0 ? {} : { fixedValues: Object.freeze(fixedValues) }),
  }, { tool: input.tool, ...(input.callId === undefined ? {} : { callId: input.callId }), ...(input.preset === undefined ? {} : { preset: input.preset }) })
}

/** Reflection guidance per signal kind (what the agent should generalize). */
export const SIGNAL_GUIDANCE: Readonly<Record<SignalKind, string>> = Object.freeze({
  task: '任务背景。',
  'tool-error': '这次调用最终没成功：下次如何避免或绕开（换参数 / 换工具 / 先做哪一步）？写成 experience(pitfall|rule)。',
  'tool-correction': '已自动入库（见 autoLearned）；如措辞不准可用 mind_update 补充 checks。',
  'permission-denied': '已自动入库（见 autoLearned）：需要哪个 preset 或委派给谁。',
  'gate-blocked': '结论纪律：想下结论时缺了什么（判别实验 / 极性一致的证据 / 合法状态链）？写成一条「下结论前先做什么」的 experience(rule)。',
  'hypothesis-settled': '这个假设被判 supported/refuted：支撑或推翻它的是哪条证据、哪个分析？把「什么现象→说明什么」的可迁移判断写成 experience 或 concept。',
  'gate-verdict': '哪条门控规则没过（见 context.rules）？写成提交门控前的自检 rule。',
  'qc-flag': '数据质量问题（间隙 / 单位 / 削顶…）：写成遇到同类数据时的 pitfall 与检查项。',
  'experience-harmful': '某条经验在实践中有害：用 mind_update 修正它或写清失效条件（可用 signalIds 挂到被修正的节点）。',
  'user-correction-cue': '用户的纠正说明原来的做法或结论哪里错了：把纠正后的正确做法写成 correction，并更新相关节点。',
})

/** A failure awaiting the success that fixes it, with the raw arguments it was called with. */
export interface AwaitingFailure {
  readonly signal: LearningSignal
  readonly args: unknown
  readonly index: number
}

/** Per-session pairing of failures with the next success of the same tool. */
export class CorrectionPairing {
  private readonly pending = new Map<string, AwaitingFailure>()

  /** Remember a failure awaiting a fix of the same tool, seen at call `index`. */
  expect(tool: string, signal: LearningSignal, index: number, args: unknown): void {
    this.pending.set(tool, { signal, args, index })
  }

  /**
   * Resolve and forget the awaiting failure of `tool`.
   * @param tool - tool name.
   * @param index - call index of the successful call.
   * @param maxGap - calls of any tool allowed between failure and fix.
   * @returns the awaiting failure when it is close enough to count as corrected.
   */
  resolve(tool: string, index: number, maxGap = 8): AwaitingFailure | undefined {
    const entry = this.pending.get(tool)
    if (entry === undefined) return undefined
    this.pending.delete(tool)
    return index - entry.index <= maxGap ? entry : undefined
  }

  /** Forget every awaiting failure (e.g. the episode ended). */
  clear(): void {
    this.pending.clear()
  }
}
