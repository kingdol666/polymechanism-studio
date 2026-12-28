import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createUserMessage, type UserMessage } from '@deepseek-ai/dsh-llm'
import { CaptureLoop } from '../src/capture.ts'
import { REFLECT_ACTOR } from '../src/consolidate.ts'
import { renderAssociation, renderReminder, requestText, rootSessionOf, SciBrainRuntime } from '../src/runtime.ts'
import { seedVault } from '../src/seed.ts'
import { MindService, type RecallItem } from '../src/service.ts'
import { MindVault } from '../src/vault.ts'

const roots: string[] = []

type Handler = (payload: unknown, next: () => Promise<unknown>) => unknown
type PreStepDecision = { kind: string; messages: UserMessage[] }

/** Minimal Host context capturing the listeners the runtime subscribes to. */
class FakeHost {
  readonly handlers = new Map<string, Handler[]>()
  readonly contexts: Array<{ name: string; order: number; text: (context: { agent?: unknown }) => string }> = []
  readonly llm: FakeLlm = { answer: '{"units":[]}', calls: [] }

  readonly ctx = {
    on: (event: string, handler: Handler) => {
      this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler])
      return () => {}
    },
    inject: (_names: string[], mount: (scope: unknown) => void) => {
      const fake = this.llm
      mount({
        systemPrompt: {
          context: (definition: (typeof this.contexts)[number]) => {
            this.contexts.push(definition)
            return () => {}
          },
        },
        llm: {
          // The answer is fixed when the stream starts (a test sets it right before a turn ends);
          // `fake.hold` keeps the call in flight so overlapping idles can be exercised.
          prepareCall: (config: { provider: string; model: string; maxTokens?: number }) => ({
            config,
            stream: async function* (streamed: { messages: Array<{ content: Array<{ text?: string }> }> }) {
              const answer = fake.answer
              fake.calls.push({ ...config, prompt: streamed.messages[0]?.content.map(block => block.text ?? '').join('') ?? '' })
              if (fake.hold !== undefined) await fake.hold
              yield { type: 'text-delta', index: 0, text: answer } as never
              yield { type: 'finish', reason: 'stop' } as never
            },
          }),
        },
        effect: (setup: () => unknown) => (typeof setup() === 'function' ? (setup() as () => void) : () => {}),
      })
    },
  }

  private async run(event: string, payload: unknown, fallback: () => Promise<unknown>): Promise<unknown> {
    const handlers = this.handlers.get(event) ?? []
    const dispatch = async (index: number): Promise<unknown> => (index < handlers.length ? handlers[index]?.(payload, () => dispatch(index + 1)) : fallback())
    return await dispatch(0)
  }

  /** Dispatch an emit-style event; `tools/result` listeners take (exec, result), the rest one payload. */
  emit(event: string, ...args: unknown[]): void {
    for (const handler of this.handlers.get(event) ?? []) void handler(args[0], args[1] as never)
  }

  waterfall(event: string, payload: unknown, fallback: () => Promise<unknown>): Promise<unknown> {
    return this.run(event, payload, fallback)
  }
}

interface FakeLlm {
  answer: string
  calls: Array<{ provider: string; model: string; maxTokens?: number; prompt: string }>
  /** When set, every stream waits for it before answering. */
  hold?: Promise<void>
}

const expert = { id: 'root-1', session: { header: { agentPreset: 'polymer-characterization' } } }
const child = { id: 'child-1', session: { header: { parentSession: 'root-1', origin: 'subagent', agentPreset: 'polymer-physicist' } } }
const stranger = { id: 'root-2', session: { header: {} } }

function user(text: string): UserMessage {
  return createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
}

async function setup(options: { readonly autoReflect?: boolean; readonly associate?: boolean; readonly seeds?: boolean } = {}): Promise<{
  host: FakeHost
  runtime: SciBrainRuntime
  service: MindService
  llm: FakeLlm
}> {
  const root = await mkdtemp(join(tmpdir(), 'mind-runtime-'))
  roots.push(root)
  const vault = new MindVault(join(root, 'research-mind'))
  if (options.seeds !== false) await seedVault(vault)
  const service = new MindService(vault, {
    refreshSkills: async () => ({ active: [], registered: [], withdrawn: [], skipped: [] }),
    listSkillNames: async () => [],
  })
  const host = new FakeHost()
  const runtime = new SciBrainRuntime({
    service,
    capture: new CaptureLoop(service, (sessionId) => { void runtime.refreshState(sessionId).catch(() => {}) }),
    ...(options.autoReflect === undefined ? {} : { autoReflect: options.autoReflect }),
    ...(options.associate === undefined ? {} : { associate: options.associate }),
    consolidateDelayMs: 15,
  })
  runtime.attach(host.ctx as never)
  await runtime.refreshDigest()
  return { host, runtime, service, llm: host.llm }
}

const preStep = async (host: FakeHost, agent: unknown, messages: UserMessage[], turn = 1): Promise<PreStepDecision> => {
  const decision = await host.waterfall('agent/pre-step', { agent, turn, step: 1, signal: new AbortController().signal }, async () => ({ kind: 'enter', messages }))
  return decision as PreStepDecision
}

const sleep = (ms: number): Promise<void> => new Promise(resolve => { setTimeout(resolve, ms) })

/** Wait (bounded) until an async side effect of the loop is visible, instead of guessing with a fixed sleep. */
async function until(ready: () => boolean | Promise<boolean>, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!(await ready())) {
    if (Date.now() > deadline) throw new Error('condition not met in time')
    await sleep(10)
  }
}

const signalCount = async (service: MindService, sessionId: string): Promise<number> => (await service.episodes.read(sessionId)).length

const textOf = (message: UserMessage | undefined): string => message?.content.map(block => (block.type === 'text' ? block.text : '')).join('') ?? ''

// Windows refuses to remove a directory while a write is still landing: retry briefly.
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
})

describe('SciBrainRuntime helpers', () => {
  it('folds subagent sessions into their root and reads only request text', () => {
    expect(rootSessionOf(expert)).toBe('root-1')
    expect(rootSessionOf(child)).toBe('root-1')
    const snapshot = createUserMessage({ content: [{ type: 'text', text: '时间上下文' }], source: { kind: 'scibrain', form: 'snapshot', sections: [] } })
    expect(requestText([user('分析 DSC'), snapshot])).toBe('分析 DSC')
  })

  it('renders the association block and the reminder', () => {
    const item = { id: 'EX-1-aaaa', type: 'experience', title: 'DSC 单位', summary: '归一化热流必须给质量', status: 'candidate', confidence: 0.6, score: 9, tags: [], domains: [], scope: 'global', whenToUse: '调用 pm_dsc_analyze' } as RecallItem
    const block = renderAssociation([item])
    expect(block).toContain('[EX-1-aaaa · experience · 未审阅] DSC 单位：归一化热流必须给质量（适用：调用 pm_dsc_analyze）')
    expect(block).toContain('不是证据')
    expect(renderReminder(undefined)).toBe('')
    const reminder = renderReminder({ unreflected: 3, byKind: { 'gate-blocked': 2, 'tool-error': 1 } })
    expect(reminder).toContain('3 条未复盘')
    expect(reminder).toContain('门控拦截×2')
  })
})

describe('SciBrainRuntime capture (tools/result)', () => {
  it('captures expert and subagent calls into the root episode and ignores other sessions', async () => {
    const { host, service } = await setup({ seeds: false })
    const failed = { value: { ok: false, error: { code: 'INVALID_ARGUMENT', message: 'sampleMassMg required' } } }
    host.emit('tools/result', { name: 'pm_dsc_analyze', arguments: { dataPath: 'a.csv' }, agent: expert, callId: 'c1' }, failed)
    host.emit('tools/result', { name: 'pm_tga_analyze', arguments: {}, agent: stranger, callId: 'c2' }, failed)
    await until(async () => await signalCount(service, 'root-1') === 1)
    expect((await service.episodes.read('root-1')).map(signal => [signal.kind, signal.preset, signal.callId])).toEqual([['tool-error', 'polymer-characterization', 'c1']])
    host.emit('tools/result', { name: 'pm_dsc_analyze', arguments: { dataPath: 'a.csv', sampleMassMg: 5 }, agent: child, callId: 'c3' }, { value: { ok: true, data: {} } })
    // The correction is filed by the brain after it is appended; wait for the last write before teardown.
    await until(async () => (await service.episodes.read('root-1'))[1]?.reflected === true)
    const signals = await service.episodes.read('root-1')
    expect(signals.map(signal => signal.kind)).toEqual(['tool-error', 'tool-correction'])
    expect(signals[1]?.sessionId).toBe('root-1')
    expect(await service.episodes.read('root-2')).toEqual([])
  })
})

describe('SciBrainRuntime context block', () => {
  it('shows the thinking structure to experts and a reminder while signals wait for reflection', async () => {
    const { host, runtime, service } = await setup()
    const text = host.contexts[0]?.text
    expect(host.contexts[0]?.name).toBe('scibrain:state')
    expect(text?.({ agent: expert })).toContain('SciBrain 思维结构')
    expect(text?.({ agent: expert })).toContain('竞争假设判别范式')
    expect(text?.({ agent: child })).toContain('SciBrain 思维结构')
    expect(text?.({ agent: stranger })).toBe('')
    expect(text?.({ agent: undefined })).toBe('')
    host.emit('tools/result', { name: 'pm_hypothesis_transition', arguments: { projectId: 'PR-1', hypothesisId: 'H-1', to: 'supported' }, agent: expert }, { value: { ok: false, error: { code: 'GATE_BLOCKED', message: 'missing discriminating test' } } })
    await until(() => runtime.stateText(expert).includes('条未复盘'))
    expect(runtime.stateText(expert)).toContain('1 条未复盘')
    expect(runtime.stateText(expert)).toContain('门控拦截×1')
    expect((await service.episodes.read('root-1'))[0]?.kind).toBe('gate-blocked')
  })
})

describe('SciBrainRuntime association (agent/pre-step)', () => {
  it('primes relevant experience on a new request and records the task header', async () => {
    const { host, service } = await setup()
    const decision = await preStep(host, expert, [user('帮我分析 PLA 的 DSC 数据，热流单位是 mW/mg')])
    expect(decision.messages).toHaveLength(2)
    expect(textOf(decision.messages[1])).toContain('[SciBrain 自动联想]')
    expect(textOf(decision.messages[1])).toContain('DSC 分析：热流单位为 mW/mg 或 W/g 时必须给样品质量')
    expect(decision.messages[1]?.source.kind).toBe('scibrain')
    const episode = await service.episodes.read('root-1')
    expect(episode.map(signal => signal.kind)).toEqual(['task'])
    expect(episode[0]?.title).toBe('帮我分析 PLA 的 DSC 数据，热流单位是 mW/mg')
  })

  it('stays silent for unrelated requests and non-expert sessions, and notes user corrections', async () => {
    const { host, service } = await setup()
    expect((await preStep(host, expert, [user('帮我写一首关于高分子的小诗')])).messages).toHaveLength(1)
    expect((await preStep(host, stranger, [user('分析 DSC 数据，热流单位是 mW/mg')])).messages).toHaveLength(1)
    await preStep(host, expert, [user('不对，Tg 应该取台阶中点，重新分析')], 2)
    await until(async () => await signalCount(service, 'root-1') === 2)
    expect((await service.episodes.read('root-1')).map(signal => signal.kind)).toEqual(['task', 'user-correction-cue'])
    const off = await setup({ associate: false })
    expect((await preStep(off.host, expert, [user('分析 DSC 数据，热流单位是 mW/mg')])).messages).toHaveLength(1)
    expect((await off.service.episodes.read('root-1')).map(signal => signal.kind)).toEqual(['task'])
  })
})

describe('SciBrainRuntime consolidation (agent/status)', () => {
  const route = async (host: FakeHost): Promise<void> => {
    await host.waterfall('agent/request', { agent: expert, turn: 1, step: 1, signal: new AbortController().signal }, async () => ({ provider: 'ustc', model: 'qwen-flash', maxTokens: 4096 }))
  }

  it('distills unreflected signals once the top-level agent stays idle, using the session route', async () => {
    const { host, service, llm } = await setup()
    await route(host)
    host.emit('agent/status', { agent: expert, status: 'running' })
    await preStep(host, expert, [user('不对，重新分析')], 2)
    const signalId = (await service.episodes.read('root-1')).find(signal => signal.kind === 'user-correction-cue')?.id ?? ''
    llm.answer = JSON.stringify({ units: [{ type: 'experience', category: 'correction', title: '纠正后先复核原结论', summary: '用户纠正后先复核原结论再继续分析', signalIds: [signalId] }] })
    host.emit('agent/status', { agent: expert, status: 'idle' })
    await until(() => llm.calls.length === 1)
    await until(async () => (await service.episodes.unreflected('root-1')).length === 0)
    expect(llm.calls[0]).toMatchObject({ provider: 'ustc', model: 'qwen-flash', maxTokens: 3000 })
    expect(llm.calls[0]?.prompt).toContain(signalId)
    const pending = await service.episodes.unreflected('root-1')
    expect(pending).toEqual([])
    const authored = (await service.vault.scan()).units.filter(file => file.unit.author === REFLECT_ACTOR)
    expect(authored.map(file => file.unit.title)).toEqual(['纠正后先复核原结论'])
    expect(authored[0]?.unit.status).toBe('candidate')
  })

  it('runs one consolidation per session at a time and picks up signals that arrived meanwhile', async () => {
    const { host, service, llm } = await setup()
    await route(host)
    host.emit('agent/status', { agent: expert, status: 'running' })
    await preStep(host, expert, [user('不对，重新分析')], 2)
    const first = (await service.episodes.read('root-1')).find(signal => signal.kind === 'user-correction-cue')?.id ?? ''
    let release!: () => void
    llm.hold = new Promise<void>(resolve => { release = resolve })
    llm.answer = JSON.stringify({ units: [{ type: 'experience', category: 'correction', title: '纠正后先复核原结论', summary: '用户纠正后先复核原结论再继续分析', signalIds: [first] }] })
    host.emit('agent/status', { agent: expert, status: 'idle' })
    await until(() => llm.calls.length === 1)

    // A new turn starts and ends while the first call is still in flight.
    host.emit('agent/status', { agent: expert, status: 'running' })
    host.emit('tools/result', { name: 'pm_data_qc', arguments: {}, agent: expert }, { value: { ok: true, data: { analysis: { status: 'FAIL', summary: 'gap' } } } })
    await until(async () => (await service.episodes.read('root-1')).some(signal => signal.kind === 'qc-flag'))
    const second = (await service.episodes.read('root-1')).find(signal => signal.kind === 'qc-flag')?.id ?? ''
    llm.answer = JSON.stringify({ units: [{ type: 'experience', category: 'pitfall', title: '间隙先处理再拟合', summary: 'QC 报间隙时先处理间隙', signalIds: [second] }] })
    host.emit('agent/status', { agent: expert, status: 'idle' })
    await sleep(40)
    // The second idle did not start a second call on top of the running one.
    expect(llm.calls).toHaveLength(1)
    llm.hold = undefined
    release()
    await until(() => llm.calls.length === 2)
    expect(llm.calls[1]?.prompt).toContain(second)
    expect(llm.calls[1]?.prompt).not.toContain(first)
    await until(async () => (await service.episodes.unreflected('root-1')).length === 0)
    const authored = (await service.vault.scan()).units.filter(file => file.unit.author === REFLECT_ACTOR)
    expect(authored.map(file => file.unit.title).sort()).toEqual(['纠正后先复核原结论', '间隙先处理再拟合'])
    // Nothing new since: a further idle does not call the model again.
    host.emit('agent/status', { agent: expert, status: 'idle' })
    await sleep(60)
    expect(llm.calls).toHaveLength(2)
  })

  it('forgets a disposed top-level agent\'s reminder state, but not when a subagent leaves', async () => {
    const { host, runtime } = await setup()
    host.emit('tools/result', { name: 'pm_hypothesis_transition', arguments: { projectId: 'PR-1', hypothesisId: 'H-1', to: 'supported' }, agent: expert }, { value: { ok: false, error: { code: 'GATE_BLOCKED', message: 'missing discriminating test' } } })
    await until(() => runtime.stateText(expert).includes('条未复盘'))
    host.emit('agent/disposed', { agent: child })
    expect(runtime.stateText(expert)).toContain('条未复盘')
    host.emit('agent/disposed', { agent: expert })
    expect(runtime.stateText(expert)).not.toContain('未复盘')
    expect(runtime.stateText(expert)).toContain('SciBrain 思维结构')
  })

  it('skips consolidation while the task is running, without a route, or when disabled', async () => {
    const { host, service, llm } = await setup()
    host.emit('agent/status', { agent: expert, status: 'running' })
    host.emit('tools/result', { name: 'pm_data_qc', arguments: {}, agent: expert }, { value: { ok: true, data: { analysis: { status: 'FAIL', summary: 'gap' } } } })
    await sleep(20)
    expect((await service.episodes.read('root-1')).map(signal => signal.kind)).toEqual(['qc-flag'])
    host.emit('agent/status', { agent: child, status: 'idle' })
    await sleep(40)
    expect(llm.calls).toEqual([])
    host.emit('agent/status', { agent: expert, status: 'idle' })
    await sleep(60)
    expect(llm.calls).toEqual([])
    expect(await service.episodes.unreflected('root-1')).toHaveLength(1)

    const disabled = await setup({ autoReflect: false })
    await route(disabled.host)
    disabled.host.emit('tools/result', { name: 'pm_data_qc', arguments: {}, agent: expert }, { value: { ok: true, data: { analysis: { status: 'WARN', summary: 'gap' } } } })
    await sleep(20)
    disabled.host.emit('agent/status', { agent: expert, status: 'idle' })
    await sleep(60)
    expect(disabled.llm.calls).toEqual([])
    expect(await disabled.service.episodes.unreflected('root-1')).toHaveLength(1)
  })
})
