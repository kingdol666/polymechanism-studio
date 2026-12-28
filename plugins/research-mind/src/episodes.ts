/** Episode store: per-session learning signals for SciBrain (docs 13 §12.3).
 *
 * One append-only JSONL file per root session under `<dataRoot>/episodes/`. Appends
 * are serialized; marking signals as reflected (or resolved by a correction) rewrites
 * that one file atomically. Every line is a {@link LearningSignal}; malformed lines
 * are skipped, never thrown, so a hand-edited or truncated file cannot stop capture. */

import { randomBytes } from 'node:crypto'
import { appendFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { replaceFile } from './atomic.ts'
import { AUTO_LEARNED_KINDS, SIGNAL_KINDS, type LearningSignal, type SignalArgs, type SignalContext, type SignalDraft, type SignalKind } from './signals.ts'

const MAX_SIGNALS_PER_EPISODE = 400
const SIGNAL_ID = /^SG-[0-9]+-[a-z0-9]{4,8}$/u

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isSignalKind(value: unknown): value is SignalKind {
  return typeof value === 'string' && (SIGNAL_KINDS as readonly string[]).includes(value)
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function readArgs(value: unknown): SignalArgs | undefined {
  if (!isRecord(value)) return undefined
  const args: Record<string, string | number | boolean> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string' || typeof entry === 'number' || typeof entry === 'boolean') args[key] = entry
  }
  return Object.keys(args).length === 0 ? undefined : Object.freeze(args)
}

function readContext(value: unknown): SignalContext | undefined {
  if (!isRecord(value)) return undefined
  const list = (key: string): readonly string[] | undefined => {
    const entry = value[key]
    if (!Array.isArray(entry)) return undefined
    const items = entry.filter((item): item is string => typeof item === 'string')
    return items.length === 0 ? undefined : items
  }
  const context: Record<string, string | readonly string[]> = {}
  for (const key of ['projectId', 'hypothesisId', 'hypothesisStatus', 'verdict', 'excerpt', 'scope']) {
    const text = asString(value[key])
    if (text !== undefined) context[key] = text
  }
  for (const key of ['unitIds', 'rules']) {
    const items = list(key)
    if (items !== undefined) context[key] = items
  }
  return Object.keys(context).length === 0 ? undefined : (context as SignalContext)
}

/** One optional string field of a signal, spread only when present (exactOptionalPropertyTypes). */
function text(key: string, value: unknown): Record<string, string> {
  const result = asString(value)
  return result === undefined ? {} : { [key]: result }
}

function stringList(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const items = value.filter((item): item is string => typeof item === 'string')
  return items.length === 0 ? undefined : items
}

/** Validate one parsed JSONL line into a signal; malformed lines yield undefined. */
export function normalizeSignal(raw: unknown): LearningSignal | undefined {
  if (!isRecord(raw) || !SIGNAL_ID.test(String(raw.id)) || !isSignalKind(raw.kind)) return undefined
  const sessionId = asString(raw.sessionId)
  const at = asString(raw.at)
  const title = asString(raw.title)
  if (sessionId === undefined || at === undefined || title === undefined) return undefined
  const args = readArgs(raw.args)
  const fixArgs = readArgs(raw.fixArgs)
  const changedKeys = stringList(raw.changedKeys)
  const context = readContext(raw.context)
  const unitIds = stringList(raw.unitIds)
  const fixedValues: Record<string, string> = {}
  if (isRecord(raw.fixedValues)) {
    for (const [key, entry] of Object.entries(raw.fixedValues)) {
      if (typeof entry === 'string') fixedValues[key] = entry
    }
  }
  return {
    id: String(raw.id),
    at,
    sessionId,
    kind: raw.kind,
    ...text('tool', raw.tool),
    title,
    detail: asString(raw.detail) ?? '',
    ...text('errorCode', raw.errorCode),
    ...(args === undefined ? {} : { args }),
    ...(fixArgs === undefined ? {} : { fixArgs }),
    ...(changedKeys === undefined ? {} : { changedKeys }),
    ...(Object.keys(fixedValues).length === 0 ? {} : { fixedValues: Object.freeze(fixedValues) }),
    ...text('preset', raw.preset),
    ...text('callId', raw.callId),
    ...(context === undefined ? {} : { context }),
    ...text('resolvedBy', raw.resolvedBy),
    reflected: raw.reflected === true,
    ...(unitIds === undefined ? {} : { unitIds }),
  }
}

/** Compact per-session figures for the UI, reminders and reflection scope. */
export interface EpisodeSummary {
  readonly sessionId: string
  readonly task: string
  readonly signals: number
  readonly unreflected: number
  readonly autoLearned: number
  readonly byKind: Readonly<Record<string, number>>
  readonly firstAt: string
  readonly lastAt: string
}

/** Compact per-session figures for the UI, reminders and reflection scope. */
export function summarizeEpisode(sessionId: string, signals: readonly LearningSignal[]): EpisodeSummary {
  const learning = signals.filter(signal => signal.kind !== 'task')
  const byKind: Record<string, number> = {}
  for (const signal of learning) byKind[signal.kind] = (byKind[signal.kind] ?? 0) + 1
  const task = signals.find(signal => signal.kind === 'task')
  return {
    sessionId,
    task: task?.title ?? '',
    signals: learning.length,
    unreflected: learning.filter(awaitingReflection).length,
    autoLearned: learning.filter(signal => AUTO_LEARNED_KINDS.includes(signal.kind) && (signal.unitIds?.length ?? 0) > 0).length,
    byKind: Object.freeze(byKind),
    firstAt: signals[0]?.at ?? '',
    lastAt: signals[signals.length - 1]?.at ?? '',
  }
}

/** Whether a signal still waits for reflection (resolved failures ride on their correction). */
function awaitingReflection(signal: LearningSignal): boolean {
  return signal.kind !== 'task' && !signal.reflected && signal.resolvedBy === undefined
}

/**
 * Map a session id to a safe file stem. Distinct ids that differ only in unsafe
 * characters share a file; their signals still carry the exact `sessionId`.
 */
export function episodeFileName(sessionId: string): string {
  const safe = sessionId.replace(/[^A-Za-z0-9_-]/gu, '_').slice(0, 96)
  return `${safe === '' ? 'unknown' : safe}.jsonl`
}

/** Append-only episode logs keyed by root session. */
export class EpisodeStore {
  /** Episode directory (`<dataRoot>/episodes`). */
  readonly dir: string
  private queue: Promise<unknown> = Promise.resolve()

  constructor(root: string) {
    this.dir = join(resolve(root), 'episodes')
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task)
    this.queue = run.then(() => undefined, () => undefined)
    return run
  }

  private pathOf(sessionId: string): string {
    return join(this.dir, episodeFileName(sessionId))
  }

  private parse(raw: string): LearningSignal[] {
    const signals: LearningSignal[] = []
    for (const line of raw.split('\n')) {
      if (line.trim() === '') continue
      try {
        const signal = normalizeSignal(JSON.parse(line) as unknown)
        if (signal !== undefined) signals.push(signal)
      } catch {
        // A malformed line is skipped; the log stays append-only.
      }
    }
    return signals
  }

  private async readAll(): Promise<Array<{ readonly path: string; readonly signals: LearningSignal[] }>> {
    let names: string[] = []
    try {
      names = (await readdir(this.dir)).filter(name => name.endsWith('.jsonl'))
    } catch {
      return []
    }
    const files: Array<{ readonly path: string; readonly signals: LearningSignal[] }> = []
    for (const name of names) {
      const path = join(this.dir, name)
      try {
        files.push({ path, signals: this.parse(await readFile(path, 'utf8')) })
      } catch {
        // unreadable episode: ignored
      }
    }
    return files
  }

  /** Every episode with figures, newest activity first. */
  async list(): Promise<EpisodeSummary[]> {
    const summaries: EpisodeSummary[] = []
    for (const file of await this.readAll()) {
      const sessionIds = [...new Set(file.signals.map(signal => signal.sessionId))]
      for (const sessionId of sessionIds) {
        summaries.push(summarizeEpisode(sessionId, file.signals.filter(signal => signal.sessionId === sessionId)))
      }
    }
    return summaries.sort((left, right) => right.lastAt.localeCompare(left.lastAt) || left.sessionId.localeCompare(right.sessionId))
  }

  /** All signals of one session in capture order. */
  async read(sessionId: string): Promise<LearningSignal[]> {
    let raw = ''
    try {
      raw = await readFile(this.pathOf(sessionId), 'utf8')
    } catch {
      return []
    }
    return this.parse(raw).filter(signal => signal.sessionId === sessionId)
  }

  /**
   * Append one signal. Returns undefined when the episode already holds the cap
   * (a runaway session must not grow the log without bound).
   */
  async append(sessionId: string, draft: SignalDraft): Promise<LearningSignal | undefined> {
    return await this.enqueue(async () => {
      const existing = await this.read(sessionId)
      if (existing.length >= MAX_SIGNALS_PER_EPISODE) return undefined
      const signal: LearningSignal = {
        ...draft,
        id: `SG-${String(existing.length + 1)}-${randomBytes(2).toString('hex')}`,
        at: new Date().toISOString(),
        sessionId,
        // The episode header is context, never a pending lesson.
        reflected: draft.kind === 'task',
      }
      await mkdir(this.dir, { recursive: true })
      await appendFile(this.pathOf(sessionId), `${JSON.stringify(signal)}\n`, 'utf8')
      return signal
    })
  }

  private async rewrite(sessionId: string, update: (signal: LearningSignal) => LearningSignal | undefined): Promise<LearningSignal[]> {
    return await this.enqueue(async () => {
      const signals = await this.read(sessionId)
      if (signals.length === 0) return []
      const changed: LearningSignal[] = []
      const next = signals.map(signal => {
        const result = update(signal)
        if (result === undefined) return signal
        changed.push(result)
        return result
      })
      if (changed.length === 0) return []
      const path = this.pathOf(sessionId)
      const temp = join(this.dir, `.${basename(path)}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`)
      await writeFile(temp, `${next.map(signal => `${JSON.stringify(signal)}\n`).join('')}`, 'utf8')
      await replaceFile(temp, path)
      return changed
    })
  }

  /** Mark signals reflected and merge the units distilled from them. */
  async markReflected(sessionId: string, ids: readonly string[], unitIds: readonly string[]): Promise<LearningSignal[]> {
    const wanted = new Set(ids)
    return await this.rewrite(sessionId, signal => {
      if (!wanted.has(signal.id)) return undefined
      const merged = [...new Set([...(signal.unitIds ?? []), ...unitIds])]
      return { ...signal, reflected: true, ...(merged.length === 0 ? {} : { unitIds: merged }) }
    })
  }

  /** Record that a correction signal resolved an earlier failure. */
  async markResolved(sessionId: string, errorId: string, byCorrectionId: string): Promise<void> {
    await this.rewrite(sessionId, signal => (signal.id === errorId ? { ...signal, resolvedBy: byCorrectionId } : undefined))
  }

  /** Learning signals of one session still waiting for reflection (resolved failures ride on their correction). */
  async unreflected(sessionId: string): Promise<LearningSignal[]> {
    return (await this.read(sessionId)).filter(awaitingReflection)
  }

  /** Resolve signal ids across every episode (signals may be cited from another session). */
  async find(signalIds: readonly string[]): Promise<Map<string, LearningSignal>> {
    const wanted = new Set(signalIds)
    const found = new Map<string, LearningSignal>()
    if (wanted.size === 0) return found
    for (const file of await this.readAll()) {
      for (const signal of file.signals) if (wanted.has(signal.id)) found.set(signal.id, signal)
    }
    return found
  }

  /** The most recently active episode that still has unreflected signals. */
  async latestUnreflected(): Promise<EpisodeSummary | undefined> {
    return (await this.list()).find(summary => summary.unreflected > 0)
  }
}
