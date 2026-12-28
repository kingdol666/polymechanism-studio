/** SciBrain capture loop (docs 13 §12.2 loops ① and ②): finished tool calls become
 * learning signals in the episode store, and observed procedural lessons (a failure
 * fixed by the next call, a permission denial) are filed into the vault by the brain
 * itself. The loop is Host-agnostic so it can be exercised without a Cordis context. */

import type { EpisodeStore } from './episodes.ts'
import type { MindService } from './service.ts'
import { AUTO_LEARNED_KINDS, CorrectionPairing, correctionSignal, extractSignals, outcomeOf, type LearningSignal, type SignalDraft } from './signals.ts'

/** The slice of a tool result the capture loop reads. */
export interface ToolResultSighting {
  readonly isError?: boolean
  readonly error?: { readonly message?: string; readonly info?: { readonly code?: string } }
  readonly value?: unknown
}

/** One finished tool call as observed by the `tools/result` listener. */
export interface ToolCallSighting {
  /** Root session id (subagent calls are attributed to their parent's episode). */
  readonly sessionId: string
  readonly tool: string
  readonly args: unknown
  readonly result: ToolResultSighting
  readonly preset?: string
  readonly callId?: string
}

/** What one observation produced. */
export interface CaptureOutcome {
  readonly created: readonly LearningSignal[]
  readonly autoLearned: ReadonlyArray<{ readonly signalId: string; readonly unitId: string; readonly created: boolean }>
}

/** Calls of any tool allowed between a failure and the success that fixed it. */
const MAX_PAIRING_GAP = 8

/** Turn tool outcomes into signals; never throws (a learning loop must not break the tool pipeline). */
export class CaptureLoop {
  private readonly pairings = new Map<string, CorrectionPairing>()
  private readonly counters = new Map<string, number>()

  constructor(
    readonly service: MindService,
    private readonly onChange?: (sessionId: string) => void,
  ) {}

  /** Forget pairing state of a finished episode. */
  forget(sessionId: string): void {
    this.pairings.delete(sessionId)
    this.counters.delete(sessionId)
  }

  /** Observe one finished tool call. */
  async observe(call: ToolCallSighting): Promise<CaptureOutcome> {
    const created: LearningSignal[] = []
    const autoLearned: Array<{ readonly signalId: string; readonly unitId: string; readonly created: boolean }> = []
    try {
      const store: EpisodeStore = this.service.episodes
      const pairing = this.pairingFor(call.sessionId)
      const index = this.nextIndex(call.sessionId)
      const outcome = outcomeOf(call.result)
      const append = async (draft: SignalDraft): Promise<LearningSignal | undefined> => {
        const signal = await store.append(call.sessionId, draft)
        if (signal !== undefined) created.push(signal)
        return signal
      }
      const file = async (signal: LearningSignal | undefined): Promise<void> => {
        if (signal === undefined) return
        const learned = await this.service.autoLearn(signal)
        if (!learned.ok) return
        await store.markReflected(call.sessionId, [signal.id], [learned.unitId])
        autoLearned.push({ signalId: signal.id, unitId: learned.unitId, created: learned.created })
      }
      const meta = { tool: call.tool, ...(call.preset === undefined ? {} : { preset: call.preset }), ...(call.callId === undefined ? {} : { callId: call.callId }) }
      if (!outcome.ok) {
        for (const draft of extractSignals({ ...meta, args: call.args, outcome })) {
          const signal = await append(draft)
          if (signal === undefined) continue
          if (signal.kind === 'tool-error') pairing.expect(call.tool, signal, index, call.args)
          else if (AUTO_LEARNED_KINDS.includes(signal.kind)) await file(signal)
        }
      } else {
        const failed = pairing.resolve(call.tool, index, MAX_PAIRING_GAP)
        if (failed !== undefined) {
          const correction = await append(correctionSignal({ tool: call.tool, failed: failed.signal, failedArgs: failed.args, args: call.args, ...(call.preset === undefined ? {} : { preset: call.preset }), ...(call.callId === undefined ? {} : { callId: call.callId }) }))
          if (correction !== undefined) {
            await store.markResolved(call.sessionId, failed.signal.id, correction.id)
            await file(correction)
          }
        }
        for (const draft of extractSignals({ ...meta, args: call.args, outcome })) await append(draft)
      }
    } catch {
      // Capture is best-effort: a failing store must never surface into the tool pipeline.
    }
    this.onChange?.(call.sessionId)
    return { created, autoLearned }
  }

  private pairingFor(sessionId: string): CorrectionPairing {
    let pairing = this.pairings.get(sessionId)
    if (pairing === undefined) {
      pairing = new CorrectionPairing()
      this.pairings.set(sessionId, pairing)
    }
    return pairing
  }

  private nextIndex(sessionId: string): number {
    const next = (this.counters.get(sessionId) ?? 0) + 1
    this.counters.set(sessionId, next)
    return next
  }
}
