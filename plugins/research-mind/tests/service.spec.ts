import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { SkillRegistration } from '@deepseek-ai/dsh-skill'
import { MindService } from '../src/service.ts'
import { syncPublishedSkills, type SkillPublishState, type SkillRegistryLike } from '../src/skill-bridge.ts'
import { MindVault } from '../src/vault.ts'

const roots: string[] = []

function fakeRegistry(): {
  registry: SkillRegistryLike
  entries: Map<string, SkillRegistration>
  registerCalls: string[]
} {
  const entries = new Map<string, SkillRegistration>()
  const registerCalls: string[] = []
  const registry: SkillRegistryLike = {
    list: async () => [...entries.values()].map(skill => ({ name: skill.name, source: skill.source })),
    register(skill) {
      registerCalls.push(skill.name)
      entries.set(skill.name, skill)
      return () => {
        if (entries.get(skill.name) === skill) entries.delete(skill.name)
      }
    },
  }
  return { registry, entries, registerCalls }
}

async function setup(options: { readonly registry?: SkillRegistryLike; readonly bundled?: readonly string[] } = {}): Promise<{
  root: string
  vault: MindVault
  service: MindService
  state: SkillPublishState
  bundled: Set<string>
  syncCalls: string[]
}> {
  const root = await mkdtemp(join(tmpdir(), 'mind-service-'))
  roots.push(root)
  const vault = new MindVault(join(root, 'research-mind'))
  const state: SkillPublishState = { disposers: new Map(), hashes: new Map() }
  const bundled = new Set(options.bundled ?? [])
  const syncCalls: string[] = []
  const registry: SkillRegistryLike = options.registry ?? fakeRegistry().registry
  const hooks = {
    refreshSkills: async () => {
      syncCalls.push('refresh')
      return await syncPublishedSkills({ vault, registry, state })
    },
    listSkillNames: async () => [...bundled, ...(await registry.list()).map(item => item.name)],
  }
  const service = new MindService(vault, hooks)
  return { root, vault, service, state, bundled, syncCalls }
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

const paradigm = {
  type: 'paradigm',
  title: '竞争假设判别',
  summary: '结论成立前必须显式列出并排除至少一个竞争假设。',
  whenToUse: '把机理假设标为 supported 之前',
  steps: ['列出至少 2 个竞争假设', '用判别实验排除'],
  heuristics: ['能被同一数据解释的假设不算被支持'],
  pitfalls: ['只证己不证他'],
  checks: ['是否声明 excludedCompetitors'],
  tags: ['mechanism'],
  confidence: 0.8,
}
const pitfall = {
  type: 'experience',
  category: 'pitfall',
  title: 'DMA 伪峰判读',
  summary: 'PLA tanδ 114°C 是 E′ 塌陷伪峰，必须用窗口化 tanδ 峰。',
  tags: ['dma'],
  confidence: 0.7,
}

describe('MindService learning loop', () => {
  it('learns units with source provenance, flags duplicates and rejects non-learnable types', async () => {
    const { service } = await setup()
    const first = await service.learn({
      units: [paradigm, { ...pitfall }, { type: 'skill', title: 'x', summary: 'y', slug: 'mind-x' }, { type: 'paradigm', title: 'bad' }],
      source: { kind: 'paper', title: 'Paper A', ref: '10.1000/a', summary: '提出判别框架' },
      projectId: 'PR-1',
    }, 'preset:polymer-scientist')
    expect(first.ok).toBe(true)
    if (!first.ok) return
    expect(first.created.map(entry => entry.type)).toEqual(['paradigm', 'experience'])
    expect(first.failed.map(entry => entry.index)).toEqual([2, 3])
    expect(first.sourceId).toMatch(/^SR-/u)
    const stored = await service.get(first.created[0]!.id)
    expect(stored.ok).toBe(true)
    if (!stored.ok) return
    expect(stored.unit.status).toBe('candidate')
    expect(stored.unit.derivedFrom).toEqual([first.sourceId])
    expect(stored.unit.sourceRefs?.map(ref => ref.ref)).toContain('10.1000/a')
    expect(stored.unit.sourceRefs?.map(ref => ref.ref)).toContain('PR-1')

    const second = await service.learn({ units: [paradigm], sourceId: first.sourceId }, 'preset:polymer-scientist')
    expect(second.ok).toBe(true)
    if (!second.ok) return
    expect(second.created).toEqual([])
    expect(second.duplicates[0]?.of).toBe(first.created[0]?.id)
    const badSource = await service.learn({ units: [pitfall], sourceId: 'SR-9-nope' }, 'preset:polymer-scientist')
    expect(badSource.ok).toBe(false)
    if (!badSource.ok) expect(badSource.error.code).toBe('SOURCE_NOT_FOUND')
  })

  it('recalls active + candidate with unverified hints, and returns a brief digest without a query', async () => {
    const { service } = await setup()
    const learned = await service.learn({ units: [paradigm, pitfall] }, 'preset:polymer-scientist')
    if (!learned.ok) throw new Error('learn failed')
    const recall = await service.recall({ query: '竞争假设' })
    expect(recall.ok).toBe(true)
    if (!recall.ok) return
    expect(recall.items[0]?.id).toBe(learned.created[0]?.id)
    expect(recall.items[0]?.unverified).toBe(true)
    expect(recall.hints.some(hint => hint.includes('candidate'))).toBe(true)

    const brief = await service.recall({})
    expect(brief.ok).toBe(true)
    if (!brief.ok) return
    expect(brief.brief).toBe(true)
    expect(brief.items).toEqual([]) // nothing active yet
    expect(brief.hints.some(hint => hint.includes('mind_learn'))).toBe(true)

    await service.review(learned.created[0]!.id, 'approve', 'preset:polymer-reviewer')
    const briefAfter = await service.recall({})
    if (!briefAfter.ok) throw new Error('brief failed')
    expect(briefAfter.items.map(item => item.id)).toEqual([learned.created[0]?.id])
  })

  it('records apply feedback and surfaces usage stats', async () => {
    const { service } = await setup()
    const learned = await service.learn({ units: [paradigm] }, 'preset:polymer-scientist')
    if (!learned.ok) throw new Error('learn failed')
    const id = learned.created[0]!.id
    const applied = await service.apply({ unitIds: [id], outcome: 'helped', context: 'PR-1' }, 'preset:polymer-scientist')
    expect(applied.ok).toBe(true)
    if (!applied.ok) return
    expect(applied.usage[id]).toMatchObject({ applied: 1, helped: 1, harmful: 0 })
    const badOutcome = await service.apply({ unitIds: [id], outcome: 'amazing' }, 'preset:polymer-scientist')
    expect(badOutcome.ok).toBe(false)
  })
})

describe('MindService.synthesize + published skills', () => {
  it('compiles paradigms/experiences into a skill candidate, then publishes on approve and withdraws on deprecate', async () => {
    const fake = fakeRegistry()
    const { service, vault, state } = await setup({ registry: fake.registry })
    const learned = await service.learn({ units: [paradigm, pitfall] }, 'preset:polymer-scientist')
    if (!learned.ok) throw new Error('learn failed')
    const [pdId, exId] = learned.created.map(entry => entry.id) as [string, string]
    await service.review(pdId, 'approve', 'preset:polymer-reviewer')
    await service.review(exId, 'approve', 'preset:polymer-reviewer')

    const synth = await service.synthesize({ title: '机理结论防伪检查', unitIds: [pdId, exId] }, 'preset:polymer-scientist', { allowAutoApprove: false })
    expect(synth.ok).toBe(true)
    if (!synth.ok) return
    expect(synth.skill.status).toBe('candidate')
    expect(synth.skill.slug).toMatch(/^mind-[a-z0-9]{4}$/u)
    expect(synth.preview).toContain('# 机理结论防伪检查')
    expect(synth.preview).toContain('## 思维框架（步骤）')
    expect(fake.entries.size).toBe(0)
    expect(synth.published).toBeUndefined()

    const approved = await service.review(synth.skill.id, 'approve', 'human')
    expect(approved.ok).toBe(true)
    if (!approved.ok) return
    expect(approved.published).toMatchObject({ slug: synth.skill.slug, registered: true })
    const exported = await readFile(join(vault.exportsDir, synth.skill.slug, 'SKILL.md'), 'utf8')
    expect(exported).toContain(`name: ${synth.skill.slug}`)
    expect(exported).toContain('列出至少 2 个竞争假设')
    expect(exported).toContain('DMA 伪峰判读')
    expect(exported).toContain('机理结论防伪检查')
    expect(exported).toContain(pdId)
    const registered = fake.entries.get(synth.skill.slug)
    expect(registered?.source).toBe('pm-mind')
    expect(registered?.content).toContain('## 思维框架（步骤）')
    expect(registered?.metadata?.composedOf).toEqual([pdId, exId])

    // Updating a composed unit re-renders and re-registers the published skill.
    const registerCountBefore = fake.registerCalls.length
    const updated = await service.update(pdId, { steps: ['列出至少 2 个竞争假设', '用判别实验排除', '复核 excludedCompetitors'] }, 'preset:polymer-scientist')
    expect(updated.ok).toBe(true)
    expect(fake.registerCalls.length).toBe(registerCountBefore + 1)
    expect(fake.entries.get(synth.skill.slug)?.content).toContain('复核 excludedCompetitors')

    const deprecated = await service.review(synth.skill.id, 'deprecate', 'human', '过时')
    expect(deprecated.ok).toBe(true)
    if (!deprecated.ok) return
    expect(deprecated.unpublished).toEqual({ slug: synth.skill.slug })
    expect(fake.entries.has(synth.skill.slug)).toBe(false)
    await expect(access(join(vault.exportsDir, synth.skill.slug, 'SKILL.md'))).rejects.toThrow()
    expect(state.disposers.size).toBe(0)
  })

  it('restricts autoApprove to reviewer/human and blocks slug collisions', async () => {
    const fake = fakeRegistry()
    const { service } = await setup({ registry: fake.registry, bundled: ['mind-competitive'] })
    const learned = await service.learn({ units: [paradigm] }, 'preset:polymer-reviewer')
    if (!learned.ok) throw new Error('learn failed')
    const id = learned.created[0]!.id
    await service.review(id, 'approve', 'preset:polymer-reviewer')
    const denied = await service.synthesize({ title: 'x', slug: 'mind-competitive', unitIds: [id], autoApprove: true }, 'preset:polymer-scientist', { allowAutoApprove: false })
    expect(denied.ok).toBe(false)
    if (!denied.ok) expect(denied.error.code).toBe('PERMISSION_DENIED')
    const collision = await service.synthesize({ title: 'X', slug: 'mind-competitive', unitIds: [id] }, 'preset:polymer-reviewer', { allowAutoApprove: true })
    expect(collision.ok).toBe(false)
    if (!collision.ok) expect(collision.error.code).toBe('SLUG_TAKEN')
    const auto = await service.synthesize({ title: '快速假设检查', slug: 'mind-quick-check', unitIds: [id], autoApprove: true }, 'preset:polymer-reviewer', { allowAutoApprove: true })
    expect(auto.ok).toBe(true)
    if (!auto.ok) return
    expect(auto.skill.status).toBe('active')
    expect(auto.published?.registered).toBe(true)
    const duplicateSlug = await service.synthesize({ title: '另一个', slug: 'mind-quick-check', unitIds: [id] }, 'preset:polymer-reviewer', { allowAutoApprove: true })
    expect(duplicateSlug.ok).toBe(false)
    if (!duplicateSlug.ok) expect(duplicateSlug.error.code).toBe('SLUG_TAKEN')
  })

  it('auto-selects active units by query and fails with a clear error when none exist', async () => {
    const { service } = await setup()
    const empty = await service.synthesize({ title: '空', query: '竞争假设' }, 'preset:polymer-scientist', { allowAutoApprove: false })
    expect(empty.ok).toBe(false)
    if (!empty.ok) expect(empty.error.code).toBe('NO_ACTIVE_UNITS')
    const learned = await service.learn({ units: [paradigm] }, 'preset:polymer-scientist')
    if (!learned.ok) throw new Error('learn failed')
    const candidateOnly = await service.synthesize({ title: '未审', query: '竞争假设' }, 'preset:polymer-scientist', { allowAutoApprove: false })
    expect(candidateOnly.ok).toBe(false) // query only selects active units
    await service.review(learned.created[0]!.id, 'approve', 'preset:polymer-reviewer')
    const ok = await service.synthesize({ title: '竞争假设检查流程', query: '竞争假设' }, 'preset:polymer-scientist', { allowAutoApprove: false })
    expect(ok.ok).toBe(true)
    if (!ok.ok) return
    expect(ok.skill.composedOf).toEqual([learned.created[0]?.id])
    expect(ok.warnings.some(warning => warning.includes('query'))).toBe(true)
  })
})
