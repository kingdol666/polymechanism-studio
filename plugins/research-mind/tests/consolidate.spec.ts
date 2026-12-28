import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { consolidate, consolidationPrompt, explainUnusable, parseConsolidation, REFLECT_ACTOR } from '../src/consolidate.ts'
import { MindService } from '../src/service.ts'
import type { LearningSignal } from '../src/signals.ts'
import { MindVault } from '../src/vault.ts'

const roots: string[] = []

async function setup(): Promise<{ service: MindService; vault: MindVault }> {
  const root = await mkdtemp(join(tmpdir(), 'mind-consolidate-'))
  roots.push(root)
  const vault = new MindVault(join(root, 'research-mind'))
  const service = new MindService(vault, {
    refreshSkills: async () => ({ active: [], registered: [], withdrawn: [], skipped: [] }),
    listSkillNames: async () => [],
  })
  return { service, vault }
}

function signal(id: string, kind: LearningSignal['kind']): LearningSignal {
  return { id, at: '2026-12-28T00:00:00.000Z', sessionId: 's1', kind, title: `${kind} 标题`, detail: '详情', reflected: false }
}

/** Fake LLM runtime streaming one canned answer; `finish` is the provider's finish reason. */
function fakeLlm(answer: string, calls: Array<{ provider: string; model: string; maxTokens?: number; system?: string; prompt: string }> = [], finish: { readonly kind: string } = { kind: 'stop' }) {
  return {
    prepareCall(config: { provider: string; model: string; maxTokens?: number }) {
      return {
        config,
        async *stream(options: { system?: string; messages: Array<{ content: Array<{ text?: string }> }> }) {
          calls.push({ ...config, system: options.system, prompt: options.messages[0]?.content.map(block => block.text ?? '').join('') ?? '' })
          for (const piece of [answer.slice(0, 20), answer.slice(20)]) yield { type: 'text-delta', index: 0, text: piece } as never
          yield { type: 'finish', reason: finish } as never
        },
      }
    },
  }
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

describe('parseConsolidation', () => {
  const allowed = new Set(['SG-2-aaaa', 'SG-3-bbbb'])

  it('accepts fenced JSON, drops units that cite unknown signals or miss required fields, and caps the count', () => {
    const answer = ['```json', JSON.stringify({ units: [
      { type: 'experience', category: 'rule', title: '先写判别实验', summary: 'supported 之前先登记判别实验', signalIds: ['SG-2-aaaa', 'SG-99-zzzz'] },
      { type: 'experience', title: '引用不存在信号', summary: 'x', signalIds: ['SG-77-nope'] },
      { type: 'concept', title: '缺少摘要', signalIds: ['SG-3-bbbb'] },
      { type: 'paradigm', title: '类型合法', summary: '范式不允许？允许', signalIds: ['SG-3-bbbb'] },
    ] }), '```'].join('\n')
    const parsed = parseConsolidation(answer, allowed)
    expect(parsed.map(item => item.draft.title)).toEqual(['先写判别实验', '类型合法'])
    expect(parsed[0]?.signalIds).toEqual(['SG-2-aaaa'])
  })

  it('returns nothing for prose, malformed JSON or an empty unit list', () => {
    expect(parseConsolidation('我认为没有可迁移的经验。', allowed)).toEqual([])
    expect(parseConsolidation('{"units": [', allowed)).toEqual([])
    expect(parseConsolidation('{"units":[]}', allowed)).toEqual([])
    expect(parseConsolidation('{"results":[]}', allowed)).toEqual([])
  })

  it('renders a bounded prompt that carries signal ids and context', () => {
    const text = consolidationPrompt('分析 DSC', [{ ...signal('SG-2-aaaa', 'gate-blocked'), context: { projectId: 'PR-1' }, detail: 'x'.repeat(900) }])
    expect(text).toContain('任务：分析 DSC')
    expect(text).toContain('"id":"SG-2-aaaa"')
    expect(text).toContain('"projectId":"PR-1"')
    expect(text).not.toContain('x'.repeat(701))
  })
})

describe('consolidate', () => {
  it('distills cited signals into candidate units authored by the brain and marks them reflected', async () => {
    const { service } = await setup()
    await service.episodes.append('s1', { kind: 'task', title: '任务', detail: '分析 PLA 的 DSC' })
    await service.episodes.append('s1', { kind: 'user-correction-cue', title: '用户纠正', detail: '不对，Tg 取中点' })
    const id = (await service.episodes.read('s1'))[1]?.id ?? ''
    const calls: Array<{ provider: string; model: string; maxTokens?: number; system?: string; prompt: string }> = []
    const answer = JSON.stringify({ units: [{ type: 'experience', category: 'correction', title: 'Tg 取台阶中点', summary: '报告 Tg 时取台阶中点而不是外推起始', whenToUse: '报告 DSC 的 Tg 时', signalIds: [id] }] })
    const outcome = await consolidate({
      llm: fakeLlm(answer, calls), route: { provider: 'ustc', model: 'qwen-flash' }, sessionId: 's1', task: '分析 PLA 的 DSC',
      signals: await service.episodes.read('s1'),
      learn: input => service.learn(input, REFLECT_ACTOR),
    })
    expect(calls[0]).toMatchObject({ provider: 'ustc', model: 'qwen-flash', maxTokens: 3000 })
    expect(calls[0]?.system).toContain('经验是方法建议不是证据')
    expect(outcome?.model).toBe('qwen-flash')
    expect(outcome?.created).toHaveLength(1)
    const unit = await service.get(outcome?.created[0] ?? '')
    expect(unit.ok && unit.unit).toMatchObject({ author: REFLECT_ACTOR, status: 'candidate', category: 'correction' })
    expect(unit.ok && unit.unit.sourceRefs?.[0]).toMatchObject({ kind: 'episode', ref: id })
    expect(await service.episodes.unreflected('s1')).toEqual([])
  })

  it('does nothing without reflectable signals and reports unusable answers as nothing distilled', async () => {
    const { service } = await setup()
    const learn = vi.fn()
    const llm = fakeLlm('{"units":[]}')
    expect(await consolidate({ llm, route: { provider: 'ustc', model: 'qwen-flash' }, sessionId: 's1', task: '', signals: [], learn })).toBeUndefined()
    // Tool corrections are filed by the capture loop already; they are never distilled.
    expect(await consolidate({ llm, route: { provider: 'ustc', model: 'qwen-flash' }, sessionId: 's1', task: '', signals: [signal('SG-1-aaaa', 'tool-correction')], learn })).toBeUndefined()
    const outcome = await consolidate({ llm, route: { provider: 'ustc', model: 'qwen-flash' }, sessionId: 's1', task: 't', signals: [signal('SG-2-aaaa', 'qc-flag')], learn })
    expect(outcome).toEqual({ created: [], reflected: 0, model: 'qwen-flash', note: 'model found nothing worth keeping' })
    expect(learn).not.toHaveBeenCalled()
    // A signal id the model invented is not citable, and the note says so instead of leaving an unexplained silence.
    const stray = await consolidate({ llm: fakeLlm('{"units":[{"type":"experience","title":"x","summary":"y","signalIds":["SG-9-zzzz"]}]}'), route: { provider: 'ustc', model: 'qwen-flash' }, sessionId: 's1', task: 't', signals: [signal('SG-3-aaaa', 'qc-flag')], learn })
    expect(stray).toMatchObject({ created: [], note: 'units cited no recorded signal or failed validation' })
    expect(explainUnusable('')).toBe('empty answer')
    expect(explainUnusable('好的，以下是总结')).toBe('no JSON object in a 8-character answer')
  })

  it('keeps the complete units of an answer cut off at the token limit (as seen in the real ustc run)', async () => {
    const { service } = await setup()
    await service.episodes.append('s1', { kind: 'gate-blocked', tool: 'pm_hypothesis_transition', title: '门控拦截', detail: 'no competitors declared' })
    const id = (await service.episodes.read('s1'))[0]?.id ?? ''
    const first = { type: 'experience', category: 'rule', title: '下 supported 前先声明竞争解释', summary: '迁移到 supported 之前至少登记一个竞争解释并排除它', whenToUse: '准备把假设标为 supported 时', signalIds: [id] }
    const answer = `{"units":[${JSON.stringify(first)},{"type":"experience","category":"rule","title":"被截断的`
    const outcome = await consolidate({
      llm: fakeLlm(answer), route: { provider: 'ustc', model: 'qwen-flash' }, sessionId: 's1', task: 't',
      signals: await service.episodes.read('s1'),
      learn: input => service.learn(input, REFLECT_ACTOR),
    })
    expect(outcome).toMatchObject({ created: [expect.any(String)], reflected: 1, truncated: true })
    expect(outcome?.note).toBeUndefined()
    expect(await service.episodes.unreflected('s1')).toEqual([])

    // Nothing complete at all: the provider's max-tokens finish is reported, not hidden behind "nothing learned".
    const stub = '{"units":[{"type":"exper'
    const none = await consolidate({
      llm: fakeLlm(stub, [], { kind: 'max-tokens' }), route: { provider: 'ustc', model: 'qwen-flash' }, sessionId: 's1', task: 't',
      signals: [signal('SG-4-aaaa', 'qc-flag')], learn: vi.fn(),
    })
    expect(none).toMatchObject({ created: [], note: `unparseable JSON in a ${String(stub.length)}-character answer; answer cut off at the token limit (output ? tokens, reasoning ? tokens)`, truncated: true })
  })
})
