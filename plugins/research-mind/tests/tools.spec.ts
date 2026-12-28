import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@deepseek-ai/dsh-tools', () => ({
  defineTool: (options: unknown) => options,
}))

import { MIND_TOOL_NAMES } from '../src/index.ts'
import { MindService } from '../src/service.ts'
import { registerMindTools } from '../src/tools.ts'
import { MindVault } from '../src/vault.ts'

const roots: string[] = []

interface FakeTool {
  execute(args: unknown, exec: unknown): Promise<Record<string, unknown>>
}

function parse(value: unknown): Record<string, unknown> {
  return typeof value === 'string'
    ? JSON.parse(value) as Record<string, unknown>
    : value as Record<string, unknown>
}

async function harness(): Promise<{
  registered: Map<string, FakeTool>
  call: (name: string, args: Record<string, unknown>, preset?: string) => Promise<Record<string, unknown>>
  vault: MindVault
  service: MindService
}> {
  const root = await mkdtemp(join(tmpdir(), 'mind-tools-'))
  roots.push(root)
  const vault = new MindVault(join(root, 'research-mind'))
  const service = new MindService(vault, {
    refreshSkills: async () => ({ active: [], registered: [], withdrawn: [], skipped: [] }),
    listSkillNames: async () => [],
  })
  const registered = new Map<string, FakeTool>()
  const fakeTools = {
    register(tool: FakeTool) {
      registered.set((tool as unknown as { name: string }).name, tool)
      return () => {}
    },
  }
  const fakeCtx = {
    inject(_names: string[], mount: (scope: { tools: typeof fakeTools }) => void) { mount({ tools: fakeTools }) },
  } as unknown as Context
  registerMindTools(fakeCtx, service, undefined, (exec) => (exec as { readonly agent?: { readonly id?: string } }).agent?.id)
  const call = async (name: string, args: Record<string, unknown>, preset: string | null = 'polymer-scientist'): Promise<Record<string, unknown>> => {
    const tool = registered.get(name)
    if (tool === undefined) throw new Error(`missing tool ${name}`)
    const exec = {
      agent: { id: 'session-tools', session: { header: preset === null ? {} : { agentPreset: preset } } },
      signal: new AbortController().signal,
    } as unknown as ToolRunContext
    return parse(await tool.execute(args, exec))
  }
  return { registered, call, vault, service }
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

describe('mind_* tool registration and permissions', () => {
  it('registers exactly the ten documented tools', async () => {
    const { registered } = await harness()
    expect([...registered.keys()].sort()).toEqual([...MIND_TOOL_NAMES].sort())
    expect(MIND_TOOL_NAMES).toHaveLength(10)
  })

  it('denies unattributed callers and reviewer-only tools; a self-declared preset or actor never elevates', async () => {
    const { call, vault } = await harness()
    const unattributed = await call('mind_recall', {}, null)
    expect(unattributed).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } })
    const learned = await call('mind_learn', { units: [{ type: 'paradigm', title: '竞争假设判别', summary: '排除竞争假设', steps: ['列出竞争假设'] }] })
    expect(learned.ok).toBe(true)
    const id = ((learned.created as Array<{ id: string }>)[0] as { id: string }).id
    const denied = await call('mind_review', { id, action: 'approve' }, 'polymer-scientist')
    expect(denied).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } })
    // The model writes the arguments: a `preset` hint must not turn an unattributed session into the reviewer.
    const forged = await call('mind_review', { id, action: 'approve', preset: 'polymer-reviewer' }, null)
    expect(forged).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } })
    // Nor may it relabel who made an edit in the audit trail.
    const relabelled = await call('mind_update', { id, patch: { summary: '排除竞争假设后再下结论' }, actor: 'human' })
    expect(relabelled.ok).toBe(true)
    const unit = await call('mind_get', { id })
    expect(unit.unit).toMatchObject({ status: 'candidate', author: 'preset:polymer-scientist' })
    expect((await vault.recentHistory()).map(entry => entry.actor)).not.toContain('human')
  })

  it('mind_reflect scopes to the calling session and mind_learn(signalIds) links provenance', async () => {
    const { call, service } = await harness()
    await service.episodes.append('session-tools', { kind: 'gate-blocked', tool: 'pm_hypothesis_transition', title: '门控拦截', detail: 'missing discriminating test' })
    const digest = await call('mind_reflect', {})
    expect(digest.ok).toBe(true)
    expect(digest.sessions).toEqual(['session-tools'])
    const items = digest.items as Array<{ id: string; guidance: string }>
    expect(items[0]?.guidance).toContain('结论纪律')
    const learned = await call('mind_learn', { units: [{ type: 'experience', category: 'rule', title: '先写判别实验', summary: 'supported 之前先登记判别实验' }], signalIds: [items[0]!.id] })
    expect(learned.ok).toBe(true)
    expect(learned.reflected).toBe(1)
    expect((await call('mind_reflect', {})).items).toEqual([])
    const everything = await call('mind_reflect', { all: true })
    expect(everything.sessions).toEqual([])
    const denied = await call('mind_reflect', {}, null)
    expect(denied).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } })
  })
})

describe('mind_* end-to-end knowledge loop through tools', () => {
  it('source -> learn -> recall -> get -> apply -> stats', async () => {
    const { call } = await harness()
    const source = await call('mind_source', { kind: 'paper', title: 'Polymer Paper', ref: '10.1000/xyz', summary: '教了判别流程' })
    expect(source.ok).toBe(true)
    const sourceId = (source.source as { id: string }).id

    const learned = await call('mind_learn', {
      sourceId,
      projectId: 'PR-1',
      units: [
        {
          type: 'paradigm', title: '竞争假设判别', summary: '结论前排除至少一个竞争假设',
          whenToUse: '标 supported 之前', steps: ['列出竞争假设', '判别实验排除'], tags: ['mechanism'], confidence: 0.8,
        },
        { type: 'experience', category: 'pitfall', title: 'DMA 伪峰', summary: 'tanδ 114°C 不是 Tg', tags: ['dma'] },
      ],
    })
    expect(learned.ok).toBe(true)
    expect((learned.created as unknown[]).length).toBe(2)
    const created = learned.created as Array<{ id: string; type: string }>
    expect(created.map(entry => entry.type)).toEqual(['paradigm', 'experience'])

    const recall = await call('mind_recall', { query: '竞争假设' })
    expect(recall.ok).toBe(true)
    const items = recall.items as Array<{ id: string; unverified?: boolean }>
    expect(items[0]?.id).toBe(created[0]?.id)
    expect(items[0]?.unverified).toBe(true)

    const got = await call('mind_get', { id: created[0]!.id })
    expect(got.ok).toBe(true)
    const unit = got.unit as { derivedFrom?: string[]; sourceRefs?: Array<{ ref: string }> }
    expect(unit.derivedFrom).toEqual([sourceId])
    expect(unit.sourceRefs?.map(ref => ref.ref)).toContain('10.1000/xyz')
    expect(unit.sourceRefs?.map(ref => ref.ref)).toContain('PR-1')

    const applied = await call('mind_apply', { unitIds: [created[0]!.id], outcome: 'helped', context: 'task' })
    expect(applied.ok).toBe(true)
    const stats = await call('mind_stats', {})
    expect(stats.ok).toBe(true)
    const statView = stats.stats as { total: number; counts: { paradigm: { candidate: number } }; topUsed: Array<{ id: string }> }
    expect(statView.total).toBe(3) // source + 2 units
    expect(statView.counts.paradigm.candidate).toBe(1)
    expect(statView.topUsed[0]?.id).toBe(created[0]?.id)
  })

  it('update preserves revision safety and synthesize is reviewer-gated for autoApprove', async () => {
    const { call } = await harness()
    const learned = await call('mind_learn', { units: [{ type: 'paradigm', title: '范式 A', summary: '内容 A', steps: ['步骤一'] }] })
    if (!learned.ok) throw new Error('learn failed')
    const id = (learned.created as Array<{ id: string }>)[0]!.id
    const got = await call('mind_get', { id })
    const rev = got.rev as string
    const stale = await call('mind_update', { id, expectedRev: 'ffffffffffffffff', patch: { title: '新标题' } })
    expect(stale).toMatchObject({ ok: false, error: { code: 'REVISION_CONFLICT' } })
    const updated = await call('mind_update', { id, expectedRev: rev, patch: { title: '新标题', steps: ['步骤一', '步骤二'] } })
    expect(updated.ok).toBe(true)
    const badPatch = await call('mind_update', { id, patch: { status: 'active' } })
    expect(badPatch).toMatchObject({ ok: false, error: { code: 'INVALID_ARGUMENT' } })

    await call('mind_review', { id, action: 'approve' }, 'polymer-reviewer')
    const deniedAuto = await call('mind_synthesize', { title: '快速流程', unitIds: [id], autoApprove: true }, 'polymer-scientist')
    expect(deniedAuto).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } })
    const synthesized = await call('mind_synthesize', { title: '快速流程', slug: 'mind-fast-flow', unitIds: [id] }, 'polymer-scientist')
    expect(synthesized.ok).toBe(true)
    const skill = synthesized.skill as { id: string; slug: string; status: string }
    expect(skill).toMatchObject({ slug: 'mind-fast-flow', status: 'candidate' })
    const approved = await call('mind_review', { id: skill.id, action: 'approve' }, 'polymer-reviewer')
    expect(approved.ok).toBe(true)
  })
})
