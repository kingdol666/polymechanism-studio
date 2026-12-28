import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CaptureLoop } from '../src/capture.ts'
import { AUTO_LEARN_ACTOR, MindService } from '../src/service.ts'
import { MindVault } from '../src/vault.ts'

const roots: string[] = []

async function setup(): Promise<{ service: MindService; loop: CaptureLoop; changes: string[] }> {
  const root = await mkdtemp(join(tmpdir(), 'mind-capture-'))
  roots.push(root)
  const vault = new MindVault(join(root, 'research-mind'))
  const service = new MindService(vault, {
    refreshSkills: async () => ({ active: [], registered: [], withdrawn: [], skipped: [] }),
    listSkillNames: async () => [],
  })
  const changes: string[] = []
  const loop = new CaptureLoop(service, sessionId => { changes.push(sessionId) })
  return { service, loop, changes }
}

const failed = (code: string, message: string, hint?: string) => ({ value: { ok: false, error: { code, message, ...(hint === undefined ? {} : { hint }) } } })
const succeeded = (data: unknown) => ({ value: { ok: true, data } })

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

describe('CaptureLoop', () => {
  it('pairs a failure with the fix and files the procedural lesson itself', async () => {
    const { service, loop, changes } = await setup()
    const first = await loop.observe({
      sessionId: 's1', tool: 'pm_dsc_analyze', preset: 'polymer-characterization', callId: 'c1',
      args: { dataPath: 'data/dsc.csv', polymer: 'pla' }, result: failed('INVALID_ARGUMENT', 'sampleMassMg required', 'pass sampleMassMg'),
    })
    expect(first.created.map(signal => signal.kind)).toEqual(['tool-error'])
    expect(first.autoLearned).toEqual([])
    const second = await loop.observe({
      sessionId: 's1', tool: 'pm_dsc_analyze', preset: 'polymer-characterization', callId: 'c2',
      args: { dataPath: 'data/dsc.csv', polymer: 'pla', sampleMassMg: 5.1 }, result: succeeded({ tm: 170 }),
    })
    expect(second.created.map(signal => signal.kind)).toEqual(['tool-correction'])
    expect(second.created[0]).toMatchObject({ changedKeys: ['sampleMassMg'], fixArgs: { sampleMassMg: 5.1 }, preset: 'polymer-characterization' })
    expect(second.autoLearned).toHaveLength(1)
    expect(second.autoLearned[0]?.created).toBe(true)

    const signals = await service.episodes.read('s1')
    expect(signals[0]).toMatchObject({ kind: 'tool-error', resolvedBy: signals[1]?.id, reflected: false })
    expect(signals[1]).toMatchObject({ kind: 'tool-correction', reflected: true, unitIds: [second.autoLearned[0]?.unitId] })

    const learned = await service.get(second.autoLearned[0]?.unitId ?? '')
    expect(learned.ok).toBe(true)
    if (!learned.ok) return
    expect(learned.unit).toMatchObject({
      type: 'experience', category: 'correction', status: 'candidate', author: AUTO_LEARN_ACTOR, confidence: 0.6,
      tags: ['procedural', 'auto', 'tool:pm_dsc_analyze', 'code:INVALID_ARGUMENT'],
      whenToUse: '调用 pm_dsc_analyze 且返回 INVALID_ARGUMENT 时',
    })
    expect(learned.unit.title).toContain('调整 sampleMassMg')
    expect(learned.unit.summary).toContain('sampleMassMg=5.1')
    expect(learned.unit.sourceRefs?.[0]).toMatchObject({ kind: 'episode', ref: signals[1]?.id })
    expect(learned.unit.body).toContain('失败调用参数')
    expect(changes).toEqual(['s1', 's1'])
  })

  it('names the missing property when a schema rejection is corrected (as seen in the real ustc run)', async () => {
    const { service, loop } = await setup()
    const thrown = { isError: true, error: { message: 'invalid arguments: missing required property "projectId"' } }
    const failedCall = await loop.observe({ sessionId: 's1', tool: 'pm_dsc_analyze', preset: 'polymer-scientist', args: { dataPath: 'data/dsc.csv', polymer: 'pla' }, result: thrown })
    expect(failedCall.created[0]).toMatchObject({ kind: 'tool-error', errorCode: 'MISSING_PROJECTID' })
    const fixed = await loop.observe({ sessionId: 's1', tool: 'pm_dsc_analyze', preset: 'polymer-scientist', args: { dataPath: 'data/dsc.csv', polymer: 'pla', projectId: 'PR-1' }, result: succeeded({ tm: 170 }) })
    const learned = await service.get(fixed.autoLearned[0]?.unitId ?? '')
    expect(learned.ok && learned.unit).toMatchObject({
      title: 'pm_dsc_analyze：必填参数 projectId 不能省略',
      whenToUse: '每次调用 pm_dsc_analyze 之前',
      tags: ['procedural', 'auto', 'tool:pm_dsc_analyze', 'code:MISSING_PROJECTID'],
    })
  })

  it('names only the required parameter when the retry also changed other arguments', async () => {
    const { service, loop } = await setup()
    await loop.observe({
      sessionId: 's1', tool: 'pm_mechanism_propose_edge', preset: 'polymer-scientist',
      args: { from: 'crystallinity', relation: 'decreases', applicability: 'candidate', conditions: { note: 'a' } },
      result: { isError: true, error: { message: 'invalid arguments: missing required property "to"' } },
    })
    const fixed = await loop.observe({
      sessionId: 's1', tool: 'pm_mechanism_propose_edge', preset: 'polymer-scientist',
      args: { from: 'crystallinity', relation: 'decreases', applicability: 'candidate', to: 'Tg', conditions: { note: 'b' } },
      result: succeeded({ edge: { id: 'ED-1-aaaa' } }),
    })
    expect(fixed.created[0]).toMatchObject({ errorCode: 'MISSING_TO' })
    const learned = await service.get(fixed.autoLearned[0]?.unitId ?? '')
    expect(learned.ok && learned.unit.title).toBe('pm_mechanism_propose_edge：必填参数 to 不能省略')
    expect(learned.ok && learned.unit.summary).toContain('同时改动 conditions.note')
  })

  it('tells a nested-argument fix from an identical retry (as seen in the real ustc run)', async () => {
    const { service, loop } = await setup()
    await loop.observe({
      sessionId: 's1', tool: 'pm_experiment_plan', preset: 'polymer-scientist',
      args: { factors: ['rate'], replicates: 4 }, result: { isError: true, error: { message: 'invalid arguments: "factors[0]" must be an object' } },
    })
    const fixed = await loop.observe({
      sessionId: 's1', tool: 'pm_experiment_plan', preset: 'polymer-scientist',
      args: { factors: [{ name: 'rate', levels: [5, 10, 20] }], replicates: 4 }, result: succeeded({ runs: 12 }),
    })
    expect(fixed.created[0]).toMatchObject({ errorCode: 'INVALID_FACTORS_0', changedKeys: ['factors[0]'], fixedValues: { 'factors[0]': '<object>' } })
    const nested = await service.get(fixed.autoLearned[0]?.unitId ?? '')
    expect(nested.ok && nested.unit).toMatchObject({
      title: 'pm_experiment_plan：参数 factors[0] 不合法（must be an object）',
      whenToUse: '每次调用 pm_experiment_plan 之前',
      tags: ['procedural', 'auto', 'tool:pm_experiment_plan', 'code:INVALID_FACTORS_0'],
    })
    expect(nested.ok && nested.unit.summary).toContain('factors[0]=<object>后成功')
    expect(nested.ok && nested.unit.body).toContain('实际改动：factors[0]=<object>')
    expect(nested.ok && nested.unit.summary).not.toContain('保持参数')

    await loop.observe({ sessionId: 's1', tool: 'job_output', args: { job_id: '9dc59c69' }, result: { isError: true, error: { message: 'unknown job 9dc59c69' } } })
    const retried = await loop.observe({ sessionId: 's1', tool: 'job_output', args: { job_id: '9dc59c69' }, result: succeeded({ text: 'done' }) })
    const same = await service.get(retried.autoLearned[0]?.unitId ?? '')
    expect(same.ok && same.unit.title).toBe('job_output：TOOL_ERROR 后原样重试即成功')
    expect(same.ok && same.unit.summary).toContain('保持参数原样重新调用后成功')
  })

  it('learns a subagent allowlist rejection as a delegation rule (as seen in the real ustc run)', async () => {
    const { service, loop } = await setup()
    const denied = await loop.observe({
      sessionId: 's1', tool: 'pm_data_qc', preset: 'polymer-characterization', args: { projectId: 'PR-37-b613', dataPath: 'data/dsc_PLA_AM_h2.csv' },
      result: { isError: true, error: { message: '工具 pm_data_qc 不在子智能体「表征分析专家」的允许清单中。按清单内的工具完成任务，或在回复里说明缺什么。' } },
    })
    const [stored] = await service.episodes.read('s1')
    expect(stored).toMatchObject({ kind: 'permission-denied', errorCode: 'TOOL_NOT_ALLOWED', context: { scope: '表征分析专家' }, reflected: true, unitIds: [denied.autoLearned[0]?.unitId] })
    const rule = await service.get(denied.autoLearned[0]?.unitId ?? '')
    expect(rule.ok && rule.unit).toMatchObject({
      type: 'experience', category: 'rule', status: 'candidate', author: AUTO_LEARN_ACTOR,
      title: 'pm_data_qc：子智能体「表征分析专家」无权调用', whenToUse: '给「表征分析专家」派单之前',
      tags: ['procedural', 'auto', 'tool:pm_data_qc', 'code:TOOL_NOT_ALLOWED'],
    })
    expect(rule.ok && rule.unit.summary).toContain('由主智能体自己调用')
    const digest = await service.reflect({}, 's1')
    expect(digest.ok && digest.totals.unreflected).toBe(0)
  })

  it('merges repeats of the same lesson (stronger confidence) and records another fix', async () => {
    const { service, loop } = await setup()
    await loop.observe({ sessionId: 's1', tool: 'pm_dsc_analyze', args: {}, result: failed('INVALID_ARGUMENT', 'need mass') })
    const fix = await loop.observe({ sessionId: 's1', tool: 'pm_dsc_analyze', args: { sampleMassMg: 5 }, result: succeeded({}) })
    const before = await service.get(fix.autoLearned[0]?.unitId ?? '')
    await loop.observe({ sessionId: 's2', tool: 'pm_dsc_analyze', args: { sampleMassMg: 5 }, result: failed('INVALID_ARGUMENT', 'need unit') })
    const again = await loop.observe({ sessionId: 's2', tool: 'pm_dsc_analyze', args: { sampleMassMg: 5, heatFlowUnit: 'mW/mg' }, result: succeeded({}) })
    expect(again.autoLearned[0]).toMatchObject({ unitId: fix.autoLearned[0]?.unitId, created: false })
    const after = await service.get(fix.autoLearned[0]?.unitId ?? '')
    if (!before.ok || !after.ok) throw new Error('unit missing')
    expect(after.unit.confidence).toBe(0.65)
    expect(after.unit.sourceRefs).toHaveLength(2)
    expect(after.unit.body).toContain('另一次修法')
    expect((await service.vault.scan()).units.filter(file => file.unit.author === AUTO_LEARN_ACTOR)).toHaveLength(1)
  })

  it('does not resurrect a lesson the reviewer deprecated', async () => {
    const { service, loop } = await setup()
    await loop.observe({ sessionId: 's1', tool: 'pm_dsc_analyze', args: {}, result: failed('INVALID_ARGUMENT', 'need mass') })
    const fix = await loop.observe({ sessionId: 's1', tool: 'pm_dsc_analyze', args: { sampleMassMg: 5 }, result: succeeded({}) })
    const unitId = fix.autoLearned[0]?.unitId ?? ''
    const approved = await service.review(unitId, 'approve', 'polymer-reviewer')
    expect(approved.ok).toBe(true)
    const deprecated = await service.review(unitId, 'deprecate', 'polymer-reviewer', 'not general')
    expect(deprecated.ok).toBe(true)
    await loop.observe({ sessionId: 's2', tool: 'pm_dsc_analyze', args: {}, result: failed('INVALID_ARGUMENT', 'need mass') })
    const again = await loop.observe({ sessionId: 's2', tool: 'pm_dsc_analyze', args: { sampleMassMg: 6 }, result: succeeded({}) })
    expect(again.autoLearned[0]).toMatchObject({ unitId, created: false })
    const untouched = await service.get(unitId)
    expect(untouched.ok && untouched.unit.status).toBe('deprecated')
  })

  it('learns permission rules and leaves scientific outcomes for reflection', async () => {
    const { service, loop } = await setup()
    const denied = await loop.observe({
      sessionId: 's1', tool: 'pm_knowledge_review', preset: 'polymer-physicist',
      args: { cardId: 'KC-p-1-aaaa' }, result: failed('PERMISSION_DENIED', 'denied', 'allowed presets: polymer-reviewer'),
    })
    const rule = await service.get(denied.autoLearned[0]?.unitId ?? '')
    expect(rule.ok && rule.unit).toMatchObject({ type: 'experience', category: 'rule', status: 'candidate', whenToUse: '准备调用 pm_knowledge_review 之前' })

    const blocked = await loop.observe({
      sessionId: 's1', tool: 'pm_hypothesis_transition', preset: 'polymer-physicist',
      args: { projectId: 'PR-1', hypothesisId: 'H-1', to: 'supported' },
      result: failed('GATE_BLOCKED', 'missing discriminating test'),
    })
    expect(blocked.created.map(signal => signal.kind)).toEqual(['gate-blocked'])
    expect(blocked.autoLearned).toEqual([])
    const settled = await loop.observe({
      sessionId: 's1', tool: 'pm_hypothesis_transition', preset: 'polymer-physicist',
      args: { projectId: 'PR-1', hypothesisId: 'H-1', to: 'refuted' },
      result: succeeded({ hypothesis: { id: 'H-1', status: 'refuted', statement: '成核主导' } }),
    })
    expect(settled.created.map(signal => signal.kind)).toEqual(['hypothesis-settled'])

    const digest = await service.reflect({}, 's1')
    expect(digest.ok).toBe(true)
    if (!digest.ok) return
    expect(digest.sessions).toEqual(['s1'])
    expect(digest.items.map(item => item.kind)).toEqual(['gate-blocked', 'hypothesis-settled'])
    expect(digest.items[0]?.guidance).toContain('结论纪律')
    expect(digest.items[1]?.context).toMatchObject({ projectId: 'PR-1', hypothesisStatus: 'refuted' })
    expect(digest.autoLearned.map(item => item.kind)).toEqual(['permission-denied'])
    expect(digest.totals).toMatchObject({ signals: 3, unreflected: 2 })
  })

  it('marks signals reflected with provenance when the agent learns from them', async () => {
    const { service, loop } = await setup()
    await loop.observe({
      sessionId: 's1', tool: 'pm_hypothesis_transition', args: { projectId: 'PR-1', hypothesisId: 'H-1', to: 'supported' },
      result: failed('GATE_BLOCKED', 'missing discriminating test'),
    })
    const digest = await service.reflect({}, 's1')
    if (!digest.ok) throw new Error('reflect failed')
    const signalId = digest.items[0]?.id ?? ''
    const learned = await service.learn({
      units: [{ type: 'experience', category: 'rule', title: 'supported 前先写判别实验', summary: '把假设迁到 supported 之前，先登记一个能区分竞争假设的判别实验，否则会被门控拦截。', whenToUse: '准备把假设标为 supported 时' }],
      signalIds: [signalId],
      projectId: 'PR-1',
    }, 'preset:polymer-physicist')
    expect(learned.ok).toBe(true)
    if (!learned.ok) return
    expect(learned.reflected).toBe(1)
    const unit = await service.get(learned.created[0]?.id ?? '')
    expect(unit.ok && unit.unit.sourceRefs).toEqual([
      expect.objectContaining({ kind: 'task', ref: 'PR-1' }),
      expect.objectContaining({ kind: 'episode', ref: signalId }),
    ])
    const after = await service.reflect({}, 's1')
    expect(after.ok && after.items).toEqual([])
    expect(after.ok && after.totals.unreflected).toBe(0)

    const unknown = await service.learn({ units: [{ type: 'experience', title: 'x', summary: 'y' }], signalIds: ['SG-77-nope'] }, 'preset:polymer-physicist')
    expect(unknown).toEqual({ ok: false, error: expect.objectContaining({ code: 'SIGNAL_NOT_FOUND' }) })
  })

  it('links signals to a revised unit through update and never breaks on a broken store', async () => {
    const { service, loop } = await setup()
    await loop.observe({ sessionId: 's1', tool: 'mind_apply', args: { unitIds: ['EX-1-aaaa'], outcome: 'harmful', note: ' misled ' }, result: { value: { ok: true } } })
    const digest = await service.reflect({}, 's1')
    if (!digest.ok) throw new Error('reflect failed')
    const created = await service.vault.createUnit({ type: 'experience', title: '旧规则', summary: '过时的规则' }, 'human')
    if (!created.ok) throw new Error('create failed')
    const revised = await service.update(created.unit.id, { summary: '修正后的规则' }, 'preset:polymer-physicist', undefined, [digest.items[0]?.id ?? ''])
    expect(revised.ok && revised.reflected).toBe(1)
    const got = await service.get(created.unit.id)
    expect(got.ok && got.unit.sourceRefs?.[0]).toMatchObject({ kind: 'episode' })

    const broken = new MindService(service.vault, service.hooks, new Proxy({}, { get: () => { throw new Error('store down') } }) as never)
    const fragile = new CaptureLoop(broken)
    await expect(fragile.observe({ sessionId: 's9', tool: 'pm_dsc_analyze', args: {}, result: failed('X', 'y') })).resolves.toEqual({ created: [], autoLearned: [] })
  })
})
