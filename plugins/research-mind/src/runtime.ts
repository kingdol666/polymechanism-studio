/** SciBrain runtime (docs 13 §12): Host wiring of the learning loop.
 *
 *  ① capture    `tools/result`        → CaptureLoop (signals + auto-learned procedural lessons)
 *  ③ reflect    `agent/status` idle   → debounced background consolidation (one bounded LLM call)
 *  ④ associate  `agent/pre-step`      → association block for new user / delegation input
 *               `systemPrompt.context` → always-on thinking-structure digest + reflection reminder
 *  route memory `agent/request`       → provider/model per session, reused by consolidation
 *
 * Every listener is passive for the pipeline: capture never throws into `tools/result`, the
 * pre-step waterfall only appends a message when something relevant was found, and the
 * request waterfall returns `next()` unchanged. */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type { LlmRuntime, UserMessage } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-tools'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { CaptureLoop } from './capture.ts'
import { consolidate, REFLECT_ACTOR, type ConsolidateOutcome } from './consolidate.ts'
import { ASSOCIATION_SECTION, SCIBRAIN_SOURCE } from './message-source.ts'
import { canUseMindTool, mindActingPreset, type MindPresetResolver } from './permissions.ts'
import type { MindService, RecallItem } from './service.ts'
import { CONSOLIDATABLE_KINDS, isCorrectionCue, taskSignal, userCorrectionSignal } from './signals.ts'

/** Placement of the SciBrain context block: after team identity, before harness source. */
export const SCIBRAIN_CONTEXT_ORDER = 126

/** How long an agent must stay idle before its episode is consolidated. */
const DEFAULT_CONSOLIDATE_DELAY_MS = 4_000

/** The slice of an agent the runtime reads (the live `Agent` carries these at runtime). */
export interface AgentView {
  readonly id: string
  readonly session?: { readonly header?: { readonly parentSession?: string; readonly origin?: string; readonly agentPreset?: string } }
}

/** Constructor dependencies (all injectable so the wiring can be exercised with a fake context). */
export interface SciBrainRuntimeDeps {
  readonly service: MindService
  readonly capture: CaptureLoop
  readonly resolvePreset?: MindPresetResolver
  /** Background LLM consolidation after a turn (default on). */
  readonly autoReflect?: boolean
  /** Turn-start association of relevant experience (default on). */
  readonly associate?: boolean
  readonly logger?: { info(message: string): void; warn(message: string): void }
  readonly consolidateDelayMs?: number
}

/**
 * Root session id of an agent (subagent episodes fold into their parent's).
 * @param agent - the live agent (or anything exposing `id` and an optional session header).
 * @returns the parent session id for subagents, else the agent's own id.
 */
export function rootSessionOf(agent: { readonly id?: unknown; readonly session?: { readonly header?: { readonly parentSession?: string } } }): string {
  return agent.session?.header?.parentSession ?? String(agent.id)
}

interface Route {
  readonly provider: string
  readonly model: string
}

interface SessionState {
  readonly unreflected: number
  readonly byKind: Readonly<Record<string, number>>
}

function textOf(message: UserMessage): string {
  return message.content.map(block => (block.type === 'text' ? block.text : '')).join('\n')
}

/**
 * Text of the messages that carry a new request: what the user typed, or what another
 * agent relayed (delegation prompts). Injected snapshots from other subsystems are skipped.
 * @param messages - messages admitted for this step.
 * @returns joined request text (may be empty).
 */
export function requestText(messages: readonly UserMessage[]): string {
  const source = (message: UserMessage): { kind?: string; form?: string } => (message.source ?? {}) as { kind?: string; form?: string }
  return messages
    .filter(message => source(message).kind === 'user' || source(message).form === 'relay')
    .map(textOf)
    .filter(text => text.trim() !== '')
    .join('\n')
}

/**
 * Render the turn-start association block.
 * @param hits - associated units.
 * @returns the model-facing text.
 */
export function renderAssociation(hits: readonly RecallItem[]): string {
  const lines = hits.map(hit => `- [${hit.id} · ${hit.type} · ${hit.status === 'active' ? 'active' : '未审阅'}] ${hit.title}：${hit.summary}${hit.whenToUse === undefined ? '' : `（适用：${hit.whenToUse}）`}`)
  return `[SciBrain 自动联想] 以下经验与当前任务相关（方法建议，不是证据；采纳后调用 mind_apply(unitIds) 记录效果，需要全文用 mind_get）：\n${lines.join('\n')}`
}

/** Short labels of signal kinds in the reminder. */
const KIND_LABELS: Readonly<Record<string, string>> = Object.freeze({
  'tool-error': '工具失败',
  'gate-blocked': '门控拦截',
  'hypothesis-settled': '假设判定',
  'gate-verdict': '门控告警',
  'qc-flag': 'QC 告警',
  'experience-harmful': '经验有害',
  'user-correction-cue': '用户纠正',
})

/**
 * Render the reflection reminder appended to the context block.
 * @param state - unreflected figures of the session.
 * @returns reminder text, or an empty string when nothing is pending.
 */
export function renderReminder(state: SessionState | undefined): string {
  if (state === undefined || state.unreflected === 0) return ''
  const kinds = Object.entries(state.byKind)
    .filter(([kind, count]) => count > 0 && kind !== 'tool-correction' && kind !== 'permission-denied')
    .map(([kind, count]) => `${KIND_LABELS[kind] ?? kind}×${String(count)}`)
  return `SciBrain 复盘提醒：本会话累计 ${String(state.unreflected)} 条未复盘的学习信号（${kinds.join('、')}）。结束前调用 mind_reflect() 查看，并用 mind_learn(units, signalIds) 沉淀可迁移的经验。`
}

/** Host wiring of the SciBrain learning loop. */
export class SciBrainRuntime {
  private readonly service: MindService
  private readonly capture: CaptureLoop
  private readonly resolvePreset: MindPresetResolver | undefined
  private readonly autoReflect: boolean
  private readonly associate: boolean
  private readonly logger: { info(message: string): void; warn(message: string): void } | undefined
  private readonly consolidateDelayMs: number
  private readonly states = new Map<string, SessionState>()
  private readonly routes = new Map<string, Route>()
  private readonly roots = new Map<string, string>()
  private readonly runningAgents = new Set<string>()
  private readonly timers = new Map<string, NodeJS.Timeout>()
  /** Root sessions with a consolidation call in flight, and those that asked for another run meanwhile. */
  private readonly consolidating = new Set<string>()
  private readonly rerun = new Set<string>()
  private llm: Pick<LlmRuntime, 'prepareCall'> | undefined
  private digest = ''
  private digestTimer: NodeJS.Timeout | undefined

  constructor(deps: SciBrainRuntimeDeps) {
    this.service = deps.service
    this.capture = deps.capture
    this.resolvePreset = deps.resolvePreset
    this.autoReflect = deps.autoReflect !== false
    this.associate = deps.associate !== false
    this.logger = deps.logger
    this.consolidateDelayMs = deps.consolidateDelayMs ?? DEFAULT_CONSOLIDATE_DELAY_MS
  }

  /** Recompute the thinking-structure digest (after vault or skill changes). */
  async refreshDigest(): Promise<void> {
    try {
      this.digest = await this.service.stateDigest()
    } catch (cause) {
      this.logger?.warn(`scibrain: digest refresh failed (${cause instanceof Error ? cause.message : String(cause)})`)
    }
  }

  /** Scheduled digest refresh (coalesces bursts of auto-learned units). */
  scheduleDigestRefresh(delayMs = 2_000): void {
    if (this.digestTimer !== undefined) clearTimeout(this.digestTimer)
    this.digestTimer = setTimeout(() => {
      this.digestTimer = undefined
      void this.refreshDigest()
    }, delayMs)
    this.digestTimer.unref?.()
  }

  /** Whether an agent runs under a preset that owns the brain. */
  allowed(agent: AgentView | undefined): boolean {
    if (agent === undefined) return false
    const preset = mindActingPreset({ agent }, this.resolvePreset)
    return canUseMindTool('mind_recall', preset)
  }

  /** Recompute the unreflected figures behind the reminder. */
  async refreshState(sessionId: string): Promise<void> {
    const pending = await this.service.episodes.unreflected(sessionId)
    const byKind: Record<string, number> = {}
    for (const signal of pending) byKind[signal.kind] = (byKind[signal.kind] ?? 0) + 1
    this.states.set(sessionId, { unreflected: pending.length, byKind: Object.freeze(byKind) })
  }

  /** Text of the always-on context block for one agent (synchronous: reads memory only). */
  stateText(agent: AgentView | undefined): string {
    if (!this.allowed(agent) || agent === undefined) return ''
    const reminder = renderReminder(this.states.get(rootSessionOf(agent)))
    if (reminder === '') return this.digest
    return this.digest === '' ? reminder : `${this.digest}\n${reminder}`
  }

  /** Record the episode header and a user-correction cue for a new request. */
  async noteTask(sessionId: string, request: string, turn: number): Promise<void> {
    const store = this.service.episodes
    const head = request.slice(0, 600)
    if (!(await store.read(sessionId)).some(signal => signal.kind === 'task')) {
      await store.append(sessionId, taskSignal(head))
    }
    if (turn > 1 && isCorrectionCue(head)) {
      await store.append(sessionId, userCorrectionSignal(head))
    }
  }

  /**
   * Background consolidation of one root session (one bounded LLM call at most).
   * @param sessionId - root session whose unreflected scientific signals are distilled.
   * @returns the consolidation outcome; undefined when nothing ran.
   */
  async consolidateRoot(sessionId: string): Promise<ConsolidateOutcome | undefined> {
    if (!this.autoReflect) return undefined
    // Claim the session before the first await: a turn that starts and ends while a consolidation
    // call is still running must not start a second one on the same signals. Its request is
    // remembered and runs once more after the current call settles.
    if (this.consolidating.has(sessionId)) {
      this.rerun.add(sessionId)
      return undefined
    }
    this.consolidating.add(sessionId)
    try {
      const signals = await this.service.episodes.read(sessionId)
      const pending = signals.filter(signal => CONSOLIDATABLE_KINDS.includes(signal.kind) && !signal.reflected)
      if (pending.length === 0) return undefined
      const route = this.routes.get(sessionId)
      if (route === undefined) {
        this.logger?.warn(`scibrain: consolidation skipped for ${sessionId}: no model route recorded`)
        return undefined
      }
      if (this.llm === undefined) {
        this.logger?.warn(`scibrain: consolidation skipped for ${sessionId}: llm service unavailable`)
        return undefined
      }
      const task = signals.find(signal => signal.kind === 'task')?.detail ?? ''
      const outcome = await consolidate({
        llm: this.llm,
        route,
        sessionId,
        task,
        signals: pending,
        learn: input => this.service.learn(input, REFLECT_ACTOR),
      })
      if (outcome === undefined) this.logger?.info(`scibrain: consolidation of ${sessionId} produced no usable units from ${String(pending.length)} signal(s)`)
      else if (outcome.created.length === 0) this.logger?.info(`scibrain: consolidation of ${sessionId} kept nothing from ${String(pending.length)} signal(s): ${outcome.note ?? 'unknown reason'}`)
      else this.logger?.info(`scibrain: consolidated ${String(outcome.created.length)} unit(s) from ${String(outcome.reflected)} signal(s) via ${outcome.model}${outcome.truncated === true ? ' (answer cut off; only complete units were kept)' : ''}`)
      await this.refreshState(sessionId)
      this.scheduleDigestRefresh()
      return outcome
    } catch (cause) {
      this.logger?.warn(`scibrain: consolidation failed (${cause instanceof Error ? cause.message : String(cause)})`)
      return undefined
    } finally {
      this.consolidating.delete(sessionId)
      if (this.rerun.delete(sessionId) && !this.rootBusy(sessionId)) this.scheduleConsolidation(sessionId)
    }
  }

  private scheduleConsolidation(rootId: string): void {
    this.clearTimer(rootId)
    const timer = setTimeout(() => {
      this.timers.delete(rootId)
      if (this.rootBusy(rootId)) return
      void this.consolidateRoot(rootId)
    }, this.consolidateDelayMs)
    timer.unref?.()
    this.timers.set(rootId, timer)
  }

  private clearTimer(key: string): void {
    const timer = this.timers.get(key)
    if (timer === undefined) return
    clearTimeout(timer)
    this.timers.delete(key)
  }

  private rootBusy(rootId: string): boolean {
    for (const agentId of this.runningAgents) if (agentId === rootId || this.roots.get(agentId) === rootId) return true
    return false
  }

  /**
   * Subscribe to the Host events that drive the loop.
   * @param ctx - Host Cordis context.
   */
  attach(ctx: Context): void {
    ctx.on('tools/result', (exec, result) => {
      const agent = exec.agent as unknown as AgentView | undefined
      if (!this.allowed(agent) || agent === undefined) return
      const preset = mindActingPreset({ agent }, this.resolvePreset)
      const sessionId = rootSessionOf(agent)
      this.roots.set(agent.id, sessionId)
      void this.capture.observe({
        sessionId,
        tool: exec.name,
        args: exec.arguments,
        result,
        ...(preset === undefined ? {} : { preset }),
        ...(exec.callId === undefined ? {} : { callId: exec.callId }),
      })
    })

    ctx.on('agent/request', async (payload, next) => {
      const config = await next()
      this.routes.set(payload.agent.id, { provider: config.provider, model: config.model })
      return config
    })

    ctx.on('agent/status', ({ agent, status }) => {
      const view = agent as unknown as AgentView
      const rootId = rootSessionOf(view)
      this.roots.set(view.id, rootId)
      if (status === 'running') {
        this.runningAgents.add(view.id)
        this.clearTimer(rootId)
        return
      }
      this.runningAgents.delete(view.id)
      // Only a top-level agent going idle closes the task; subagent idleness is not a boundary.
      if (view.session?.header?.parentSession !== undefined || this.rootBusy(rootId)) return
      void this.refreshState(rootId).catch(() => {})
      this.scheduleConsolidation(rootId)
    })

    ctx.on('agent/disposed', ({ agent }) => {
      const id = String(agent.id)
      this.runningAgents.delete(id)
      // A disposed top-level agent takes its reminder state with it; subagents share their root's.
      if (this.roots.get(id) === id) this.states.delete(id)
      this.roots.delete(id)
      this.clearTimer(id)
    })

    ctx.on('agent/pre-step', async (payload, next) => {
      const decision = await next()
      if (decision.kind !== 'enter' || payload.signal.aborted) return decision
      const agent = payload.agent as unknown as AgentView
      if (!this.allowed(agent)) return decision
      const request = requestText(decision.messages)
      if (request === '') return decision
      const sessionId = rootSessionOf(agent)
      try {
        await this.noteTask(sessionId, request, payload.turn)
        if (!this.associate) return decision
        const hits = await this.service.associate(request)
        if (hits.length === 0) return decision
        const text = renderAssociation(hits)
        return {
          ...decision,
          messages: [...decision.messages, createUserMessage({
            content: [{ type: 'text', text }],
            source: { kind: SCIBRAIN_SOURCE, form: 'snapshot', sections: [{ name: ASSOCIATION_SECTION, text }] },
          })],
        }
      } catch (cause) {
        this.logger?.warn(`scibrain: association skipped (${cause instanceof Error ? cause.message : String(cause)})`)
        return decision
      }
    }, { prepend: true })

    ctx.inject(['systemPrompt'], (scope) => {
      const dispose = scope.systemPrompt.context({
        name: 'scibrain:state',
        order: SCIBRAIN_CONTEXT_ORDER,
        text: (context) => this.stateText(context.agent as unknown as AgentView | undefined),
      })
      scope.effect(() => dispose, 'dsh-research-mind: scibrain context')
    })

    ctx.inject(['llm'], (scope) => {
      this.llm = scope.llm
      scope.effect(() => () => { this.llm = undefined }, 'dsh-research-mind: llm access')
    })
  }
}
