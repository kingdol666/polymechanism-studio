import { describe, expect, it } from 'vitest'
import {
  CorrectionPairing, argumentChanges, correctionSignal, extractSignals, invalidArgument, isCorrectionCue, outcomeOf, taskSignal, trimArgs, userCorrectionSignal,
  type LearningSignal,
} from '../src/signals.ts'

const ok = (data: unknown) => ({ value: { ok: true, data } })

describe('outcomeOf', () => {
  it('reads the pm_* / mind_* failure envelope out of a successful value', () => {
    const outcome = outcomeOf({ value: { ok: false, error: { code: 'INVALID_ARGUMENT', message: 'sampleMassMg is required', hint: 'pass sampleMassMg', detail: { kind: 'x' } } } })
    expect(outcome).toEqual({
      ok: false, errorCode: 'INVALID_ARGUMENT', message: 'sampleMassMg is required', hint: 'pass sampleMassMg', detail: { kind: 'x' },
    })
  })

  it('normalizes thrown failures from isError', () => {
    expect(outcomeOf({ isError: true, error: { message: 'boom', info: { code: 'SANDBOX' } } })).toEqual({ ok: false, errorCode: 'SANDBOX', message: 'boom' })
    expect(outcomeOf({ isError: true })).toEqual({ ok: false, errorCode: 'TOOL_ERROR', message: 'tool call failed' })
  })

  it('turns schema rejections into lesson keys naming the missing or invalid property', () => {
    expect(outcomeOf({ isError: true, error: { message: 'invalid arguments: missing required property "projectId"' } }))
      .toEqual({ ok: false, errorCode: 'MISSING_PROJECTID', message: 'invalid arguments: missing required property "projectId"' })
    expect(outcomeOf({ isError: true, error: { message: 'invalid arguments: "factors[0]" must be an object' } }))
      .toEqual({ ok: false, errorCode: 'INVALID_FACTORS_0', message: 'invalid arguments: "factors[0]" must be an object' })
    expect(outcomeOf({ isError: true, error: { message: 'invalid arguments: must NOT have fewer than 3 items' } }).errorCode).toBe('INVALID_ARGS')
    expect(invalidArgument('invalid arguments: "factors[0]" must be an object')).toEqual({ path: 'factors[0]', constraint: 'must be an object' })
    // A correction detail appends its own line after the failure message.
    expect(invalidArgument('invalid arguments: "factors[0]" must be an object\n修正后调用成功（改动：factors[0]）')).toEqual({ path: 'factors[0]', constraint: 'must be an object' })
    expect(invalidArgument('invalid arguments: missing required property "projectId"')).toBeUndefined()
  })

  it('recognizes a subagent allowlist rejection as a permission matter', () => {
    const message = '工具 pm_data_qc 不在子智能体「表征分析专家」的允许清单中。按清单内的工具完成任务，或在回复里说明缺什么。'
    expect(outcomeOf({ isError: true, error: { message } })).toEqual({ ok: false, errorCode: 'TOOL_NOT_ALLOWED', message })
  })

  it('unwraps data on success and keeps mind_* envelopes whole', () => {
    expect(outcomeOf(ok({ evidence: 'EV-1' }))).toEqual({ ok: true, data: { evidence: 'EV-1' } })
    expect(outcomeOf({ value: { ok: true, recorded: 2 } })).toEqual({ ok: true, data: { ok: true, recorded: 2 } })
  })
})

describe('trimArgs / argumentChanges', () => {
  it('keeps short scalars, collapses collections and drops secrets and auth hints', () => {
    expect(trimArgs({
      dataPath: 'data/dsc.csv', polymer: 'pla', sampleMassMg: 5.1, record: true, apiKey: 'sk-secret', token: 'x', preset: 'polymer-physicist',
      windows: [1, 2, 3], nested: { a: 1 }, blank: '', long: 'x'.repeat(200),
    })).toEqual({
      dataPath: 'data/dsc.csv', polymer: 'pla', sampleMassMg: 5.1, record: true, windows: '<array:3>', nested: '<object:1>', long: `${'x'.repeat(159)}…`,
    })
    expect(trimArgs('not-an-object')).toBeUndefined()
    expect(trimArgs({})).toBeUndefined()
  })

  it('reports the argument paths that changed, including inside collapsed collections', () => {
    expect(argumentChanges({ a: 1, b: 'x' }, { a: 1, c: true, b: 'y' })).toEqual([{ path: 'b', value: 'y' }, { path: 'c', value: 'true' }])
    expect(argumentChanges(undefined, { a: 1 })).toEqual([{ path: 'a', value: '1' }])
    expect(argumentChanges({ a: [1, 2], n: { x: 1, y: 2 } }, { a: [1, 2], n: { x: 1, y: 2 } })).toEqual([])
    // The trimmed views of these two calls are identical (both `<array:1>`): only the raw diff sees the fix.
    expect(argumentChanges({ factors: ['rate'] }, { factors: [{ name: 'rate', levels: [5, 10, 20] }] }))
      .toEqual([{ path: 'factors[0]', value: '<object>' }])
    expect(argumentChanges({ factors: [{}], apiKey: 'a' }, { factors: [{}, {}], apiKey: 'b' })).toEqual([{ path: 'factors[1]', value: '<object>' }])
    expect(argumentChanges({ projectId: 'PR-1', note: 'x' }, { projectId: 'PR-1' })).toEqual([{ path: 'note' }])
    expect(argumentChanges({ a: 1 }, 'not-an-object')).toBeUndefined()
    expect(argumentChanges({ a: 'x'.repeat(60) }, { a: 'short' })).toEqual([{ path: 'a', value: 'short' }])
    expect(argumentChanges({ a: 'x'.repeat(60) }, { a: 'y'.repeat(60) })).toEqual([{ path: 'a', value: '<long value>' }])
  })
})

describe('extractSignals', () => {
  it('turns a failed envelope into a pending tool-error carrying trimmed args', () => {
    const [signal, ...rest] = extractSignals({
      tool: 'pm_dsc_analyze', callId: 'c1', preset: 'polymer-characterization',
      args: { dataPath: 'data/dsc.csv', apiKey: 'nope', preset: 'x' },
      outcome: outcomeOf({ value: { ok: false, error: { code: 'INVALID_ARGUMENT', message: 'sampleMassMg required' } } }),
    })
    expect(rest).toEqual([])
    expect(signal).toMatchObject({ kind: 'tool-error', tool: 'pm_dsc_analyze', errorCode: 'INVALID_ARGUMENT', callId: 'c1', preset: 'polymer-characterization', args: { dataPath: 'data/dsc.csv' } })
    expect(signal?.title).toContain('pm_dsc_analyze')
  })

  it('classifies permission denials and gate blocks as their own kinds', () => {
    const [denied] = extractSignals({ tool: 'pm_knowledge_review', args: { cardId: 'KC-1' }, outcome: outcomeOf({ value: { ok: false, error: { code: 'PERMISSION_DENIED', message: 'denied', hint: 'allowed: polymer-reviewer' } } }) })
    expect(denied?.kind).toBe('permission-denied')
    expect(denied?.title).toBe('pm_knowledge_review：当前专家无权调用')
    const allowlistMessage = '工具 pm_data_qc 不在子智能体「表征分析专家」的允许清单中。按清单内的工具完成任务，或在回复里说明缺什么。'
    const [guard] = extractSignals({ tool: 'pm_data_qc', args: { projectId: 'PR-1' }, outcome: outcomeOf({ isError: true, error: { message: allowlistMessage } }) })
    expect(guard).toMatchObject({ kind: 'permission-denied', errorCode: 'TOOL_NOT_ALLOWED', title: 'pm_data_qc：子智能体「表征分析专家」无权调用', context: { scope: '表征分析专家' } })
    const [blocked] = extractSignals({
      tool: 'pm_hypothesis_transition', args: { projectId: 'PR-1', hypothesisId: 'H-2', to: 'supported' },
      outcome: outcomeOf({ value: { ok: false, error: { code: 'GATE_BLOCKED', message: 'missing discriminating test', detail: { kind: 'missing-discriminating-test' } } } }),
    })
    expect(blocked).toMatchObject({ kind: 'gate-blocked', errorCode: 'GATE_BLOCKED', context: { projectId: 'PR-1', hypothesisId: 'H-2', hypothesisStatus: 'supported' } })
    expect(blocked?.title).toContain('missing-discriminating-test')
  })

  it('records settled hypotheses, failed gate verdicts, QC flags and harmful feedback', () => {
    const [settled] = extractSignals({
      tool: 'pm_hypothesis_transition', args: { projectId: 'PR-1', hypothesisId: 'H-1', to: 'refuted' },
      outcome: outcomeOf(ok({ hypothesis: { id: 'H-1', status: 'refuted', statement: '成核主导' } })),
    })
    expect(settled).toMatchObject({ kind: 'hypothesis-settled', context: { projectId: 'PR-1', hypothesisId: 'H-1', hypothesisStatus: 'refuted' } })
    const [verdict] = extractSignals({
      tool: 'pm_gate_check', args: { projectId: 'PR-1' },
      outcome: outcomeOf(ok({ verdict: 'block', checks: [{ rule: 'G-EVID', ok: false, detail: 'no strong evidence' }, { rule: 'G-UNIT', ok: true, detail: '' }] })),
    })
    expect(verdict).toMatchObject({ kind: 'gate-verdict', context: { rules: ['G-EVID'], verdict: 'block' } })
    const [qc] = extractSignals({ tool: 'pm_data_qc', args: { dataPath: 'a.csv' }, outcome: outcomeOf(ok({ analysis: { status: 'FAIL', summary: 'gap detected' } })) })
    expect(qc).toMatchObject({ kind: 'qc-flag', title: '数据 QC FAIL', detail: 'gap detected' })
    const [harmful] = extractSignals({ tool: 'mind_apply', args: { unitIds: ['EX-1-aaaa', 'EX-2-bbbb'], outcome: 'harmful', note: 'misled the fit' }, outcome: outcomeOf({ value: { ok: true } }) })
    expect(harmful).toMatchObject({ kind: 'experience-harmful', detail: 'misled the fit', context: { unitIds: ['EX-1-aaaa', 'EX-2-bbbb'] } })
  })

  it('stays silent for ordinary successes and non-learning outcomes', () => {
    expect(extractSignals({ tool: 'pm_gate_check', args: {}, outcome: outcomeOf(ok({ verdict: 'pass', checks: [] })) })).toEqual([])
    expect(extractSignals({ tool: 'pm_data_qc', args: {}, outcome: outcomeOf(ok({ analysis: { status: 'PASS', summary: 'ok' } })) })).toEqual([])
    expect(extractSignals({ tool: 'pm_dsc_analyze', args: {}, outcome: outcomeOf(ok({ tm: 170 })) })).toEqual([])
    expect(extractSignals({ tool: 'mind_apply', args: { unitIds: ['EX-1-aaaa'], outcome: 'helped' }, outcome: outcomeOf({ value: { ok: true } }) })).toEqual([])
    expect(extractSignals({ tool: 'pm_hypothesis_transition', args: { to: 'under_test' }, outcome: outcomeOf(ok({ hypothesis: { id: 'H-1', status: 'under_test' } })) })).toEqual([])
  })
})

describe('correction pairing and cues', () => {
  const failed: LearningSignal = {
    id: 'SG-1-abcd', at: '2026-12-28T00:00:00.000Z', sessionId: 's1', kind: 'tool-error', tool: 'pm_dsc_analyze',
    title: 'x', detail: 'sampleMassMg required', errorCode: 'INVALID_ARGUMENT', args: { dataPath: 'a.csv' }, reflected: false,
  }

  it('builds a correction that names what changed', () => {
    const correction = correctionSignal({ tool: 'pm_dsc_analyze', failed, failedArgs: { dataPath: 'a.csv' }, args: { dataPath: 'a.csv', sampleMassMg: 5.1 } })
    expect(correction).toMatchObject({ kind: 'tool-correction', errorCode: 'INVALID_ARGUMENT', changedKeys: ['sampleMassMg'], fixedValues: { sampleMassMg: '5.1' }, fixArgs: { dataPath: 'a.csv', sampleMassMg: 5.1 } })
    expect(correction.detail).toContain('改动：sampleMassMg')
  })

  it('sees a fix made inside a collapsed collection and tells an identical retry from a changed one', () => {
    const nested = correctionSignal({
      tool: 'pm_experiment_plan', failed: { ...failed, errorCode: 'INVALID_FACTORS_0' }, failedArgs: { factors: ['rate'], replicates: 4 },
      args: { factors: [{ name: 'rate', levels: [5, 10, 20] }], replicates: 4 },
    })
    expect(nested).toMatchObject({ changedKeys: ['factors[0]'], fixedValues: { 'factors[0]': '<object>' }, fixArgs: { factors: '<array:1>', replicates: 4 } })
    expect(nested.detail).toContain('改动：factors[0]')

    const same = correctionSignal({ tool: 'pm_dsc_analyze', failed, failedArgs: { dataPath: 'a.csv' }, args: { dataPath: 'a.csv' } })
    expect(same).toMatchObject({ changedKeys: [], fixArgs: { dataPath: 'a.csv' } })
    expect(same.fixedValues).toBeUndefined()
    expect(same.detail).toContain('参数未变，原样重试')
  })

  it('pairs a failure with the next success of the same tool within the gap only', () => {
    const args = { dataPath: 'a.csv' }
    const pairing = new CorrectionPairing()
    pairing.expect('pm_dsc_analyze', failed, 3, args)
    expect(pairing.resolve('pm_dsc_analyze', 12)).toBeUndefined()
    pairing.expect('pm_dsc_analyze', failed, 1, args)
    expect(pairing.resolve('pm_dsc_analyze', 9)).toEqual({ signal: failed, args, index: 1 })
    expect(pairing.resolve('pm_dsc_analyze', 10)).toBeUndefined()
  })

  it('detects corrective user messages conservatively', () => {
    expect(isCorrectionCue('不对，Tg 应该取中点而不是 onset')).toBe(true)
    expect(isCorrectionCue('you used the wrong baseline, redo it')).toBe(true)
    expect(isCorrectionCue('do not forget to record the evidence')).toBe(false)
    expect(isCorrectionCue('继续分析下一个样品')).toBe(false)
  })

  it('creates the episode header and the user-correction signal', () => {
    expect(taskSignal('  分析  PLA  的 DSC 曲线  ')).toMatchObject({ kind: 'task', title: '分析 PLA 的 DSC 曲线', context: { excerpt: '分析 PLA 的 DSC 曲线' } })
    expect(userCorrectionSignal('错了，单位是 mW')).toMatchObject({ kind: 'user-correction-cue', title: '用户纠正：错了，单位是 mW' })
  })
})
