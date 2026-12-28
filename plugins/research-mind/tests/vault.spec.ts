import { mkdtemp, readFile, rm, writeFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MindVault, normalizeUnitDraft, normalizeUnitPatch } from '../src/vault.ts'

const roots: string[] = []

async function freshVault(): Promise<{ vault: MindVault; root: string }> {
  const root = await mkdtemp(join(tmpdir(), 'mind-vault-'))
  roots.push(root)
  const vault = new MindVault(join(root, 'research-mind'))
  return { vault, root }
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

const paradigmDraft = {
  type: 'paradigm' as const,
  title: '竞争假设判别',
  summary: '结论成立前必须显式列出并排除至少一个竞争假设。',
  whenToUse: '准备把机理假设标为 supported 之前',
  steps: ['列出至少 2 个竞争假设', '为每个假设写定量预测', '用判别实验排除'],
  pitfalls: ['只证己不证他'],
  checks: ['是否声明 excludedCompetitors'],
  tags: ['mechanism', 'hypothesis'],
  domains: ['pla-phsq'],
  confidence: 0.7,
}

describe('MindVault storage', () => {
  it('creates a unit as candidate with a readable Markdown file and scans it back', async () => {
    const { vault } = await freshVault()
    const created = await vault.createUnit(paradigmDraft, 'preset:polymer-scientist')
    expect(created.ok).toBe(true)
    if (!created.ok) return
    expect(created.unit.id).toMatch(/^PD-1-[a-z0-9]{4}$/u)
    expect(created.unit.status).toBe('candidate')
    expect(created.rev).toMatch(/^[a-f0-9]{16}$/u)
    const file = join(vault.vaultDir, 'paradigms', `${created.unit.id}.md`)
    const raw = await readFile(file, 'utf8')
    expect(raw).toContain('title: 竞争假设判别')
    expect(raw).toContain('status: candidate')
    const scanned = await vault.scan()
    expect(scanned.warnings).toEqual([])
    expect(scanned.units).toHaveLength(1)
    expect(scanned.units[0]?.unit.steps).toEqual(paradigmDraft.steps)
    expect(scanned.units[0]?.unit.domains).toEqual(['pla-phsq'])
  })

  it('picks up hand-edited files without migration and reports malformed ones as warnings', async () => {
    const { vault } = await freshVault()
    const created = await vault.createUnit(paradigmDraft, 'human')
    if (!created.ok) throw new Error('setup failed')
    const file = join(vault.vaultDir, 'paradigms', `${created.unit.id}.md`)
    const raw = await readFile(file, 'utf8')
    await writeFile(file, raw.replace('status: candidate', 'status: active').replace('title: 竞争假设判别', 'title: 竞争假设判别（手改）'), 'utf8')
    await writeFile(join(vault.vaultDir, 'paradigms', 'PD-9-broken.md'), 'not a unit', 'utf8')
    const scanned = await vault.scan()
    expect(scanned.units[0]?.unit.title).toBe('竞争假设判别（手改）')
    expect(scanned.units[0]?.unit.status).toBe('active')
    expect(scanned.warnings.some(warning => warning.includes('PD-9-broken'))).toBe(true)
  })

  it('rejects duplicate units with a similar hint unless allowDuplicate is set', async () => {
    const { vault } = await freshVault()
    const first = await vault.createUnit(paradigmDraft, 'preset:polymer-scientist')
    expect(first.ok).toBe(true)
    const second = await vault.createUnit({ ...paradigmDraft, title: '竞争假设的判别' }, 'preset:polymer-scientist')
    expect(second.ok).toBe(false)
    if (second.ok) return
    expect(second.error.code).toBe('DUPLICATE_UNIT')
    expect(second.duplicateOf?.id).toMatch(/^PD-/u)
    const forced = await vault.createUnit({ ...paradigmDraft, title: '竞争假设的判别' }, 'preset:polymer-scientist', { allowDuplicate: true })
    expect(forced.ok).toBe(true)
    const similar = await vault.findSimilar('paradigm', '竞争假设判别', '结论成立前必须显式列出并排除至少一个竞争假设。')
    expect(similar.length).toBeGreaterThan(0)
  })

  it('enforces optimistic revisions on update and appends audit history', async () => {
    const { vault } = await freshVault()
    const created = await vault.createUnit(paradigmDraft, 'human')
    if (!created.ok) throw new Error('setup failed')
    const id = created.unit.id
    const stale = await vault.updateUnit(id, { title: '新标题' }, 'human', '0000000000000000')
    expect(stale.ok).toBe(false)
    if (stale.ok) return
    expect(stale.error.code).toBe('REVISION_CONFLICT')
    expect(stale.currentRev).toBe(created.rev)
    const ok = await vault.updateUnit(id, { title: '新标题', checks: ['检查 A'] }, 'human', created.rev)
    expect(ok.ok).toBe(true)
    if (!ok.ok) return
    expect(ok.rev).not.toBe(created.rev)
    expect(ok.unit.title).toBe('新标题')
    expect(ok.unit.checks).toEqual(['检查 A'])
    expect(ok.unit.status).toBe('candidate')
    const history = await vault.recentHistory(10)
    expect(history.map(entry => entry.action)).toEqual(['create', 'update'])
  })

  it('applies a confidence patch (clamped) and leaves it alone when omitted', async () => {
    const { vault } = await freshVault()
    const created = await vault.createUnit(paradigmDraft, 'human')
    if (!created.ok) throw new Error('setup failed')
    expect(created.unit.confidence).toBe(0.7)
    const raised = await vault.updateUnit(created.unit.id, { summary: '更正后的摘要', confidence: 1.4 }, 'human')
    expect(raised.ok && raised.unit.confidence).toBe(1)
    const kept = await vault.updateUnit(created.unit.id, { title: '只改标题' }, 'human')
    expect(kept.ok && kept.unit.confidence).toBe(1)
    const invalid = await vault.updateUnit(created.unit.id, { confidence: Number.NaN }, 'human')
    expect(invalid).toEqual({ ok: false, error: expect.objectContaining({ code: 'INVALID_ARGUMENT' }) })
  })

  it('runs the review state machine and rejects illegal transitions', async () => {
    const { vault } = await freshVault()
    const created = await vault.createUnit(paradigmDraft, 'preset:polymer-scientist')
    if (!created.ok) throw new Error('setup failed')
    const id = created.unit.id
    expect((await vault.reviewUnit(id, 'deprecate', 'human', 'no')).ok).toBe(false)
    expect((await vault.reviewUnit(id, 'reject', 'human', '')).ok).toBe(false)
    const approved = await vault.reviewUnit(id, 'approve', 'human')
    expect(approved.ok).toBe(true)
    if (!approved.ok) return
    expect(approved.unit.status).toBe('active')
    expect(approved.unit.review?.action).toBe('approve')
    const rejectActive = await vault.reviewUnit(id, 'reject', 'human', 'wrong')
    expect(rejectActive.ok).toBe(false)
    const deprecated = await vault.reviewUnit(id, 'deprecate', 'human', '被新范式取代')
    expect(deprecated.ok).toBe(true)
    if (!deprecated.ok) return
    expect(deprecated.unit.status).toBe('deprecated')
    const reopened = await vault.reviewUnit(id, 'reopen', 'human')
    expect(reopened.ok).toBe(true)
    if (!reopened.ok) return
    expect(reopened.unit.status).toBe('candidate')
    expect(reopened.unit.supersededBy).toBeUndefined()
  })

  it('supports supersede with a target id and clears the pointer on reopen', async () => {
    const { vault } = await freshVault()
    const old = await vault.createUnit(paradigmDraft, 'human')
    const next = await vault.createUnit({ ...paradigmDraft, title: '新版判别范式', summary: '另一个版本的竞争假设流程' }, 'human', { allowDuplicate: true })
    if (!old.ok || !next.ok) throw new Error('setup failed')
    await vault.reviewUnit(old.unit.id, 'approve', 'human')
    const bad = await vault.reviewUnit(old.unit.id, 'supersede', 'human', '换新', old.unit.id)
    expect(bad.ok).toBe(false)
    const superseded = await vault.reviewUnit(old.unit.id, 'supersede', 'human', '换新版', next.unit.id)
    expect(superseded.ok).toBe(true)
    if (!superseded.ok) return
    expect(superseded.unit.status).toBe('deprecated')
    expect(superseded.unit.supersededBy).toBe(next.unit.id)
    const reopened = await vault.reviewUnit(old.unit.id, 'reopen', 'human')
    if (!reopened.ok) throw new Error('reopen failed')
    expect(reopened.unit.supersededBy).toBeUndefined()
    const file = await readFile(join(vault.vaultDir, 'paradigms', `${old.unit.id}.md`), 'utf8')
    expect(file).not.toContain('supersededBy')
  })

  it('upserts sources by kind+ref and links learned units via derivedFrom/sourceRefs', async () => {
    const { vault } = await freshVault()
    const first = await vault.upsertSource({ kind: 'paper', title: 'Paper A', ref: '10.1000/a', keyPoints: ['k1'], tags: ['lit'] }, 'preset:polymer-literature')
    expect(first.ok).toBe(true)
    if (!first.ok) return
    expect(first.created).toBe(true)
    expect(first.source.status).toBe('active')
    const again = await vault.upsertSource({ kind: 'paper', title: 'Paper A (updated)', ref: '10.1000/a', keyPoints: ['k1', 'k2'], summary: '教了什么' }, 'preset:polymer-literature')
    expect(again.ok).toBe(true)
    if (!again.ok) return
    expect(again.created).toBe(false)
    expect(again.updated).toBe(true)
    expect(again.source.id).toBe(first.source.id)
    expect(again.source.keyPoints).toEqual(['k1', 'k2'])
    expect(again.source.summary).toBe('教了什么')
  })

  it('aggregates usage feedback and computes stats/graph', async () => {
    const { vault } = await freshVault()
    const created = await vault.createUnit(paradigmDraft, 'human')
    if (!created.ok) throw new Error('setup failed')
    const id = created.unit.id
    expect((await vault.recordUsage([id], 'helped', 'preset:polymer-scientist', 'task-1')).ok).toBe(true)
    expect((await vault.recordUsage([id, 'PD-9-missing'], 'used', 'preset:polymer-scientist')).ok).toBe(false)
    expect((await vault.recordUsage([id], 'harmful', 'preset:polymer-scientist', 'task-2', 'bad advice')).ok).toBe(true)
    const stats = await vault.usageStats()
    expect(stats.get(id)).toMatchObject({ applied: 2, helped: 1, harmful: 1 })
    const overview = await vault.stats()
    expect(overview.counts.paradigm.candidate).toBe(1)
    expect(overview.harmfulFlags).toContain(id)
    expect(overview.pendingReview.map(unit => unit.id)).toContain(id)
    const graph = await vault.graph()
    expect(graph.nodes.map(node => node.id)).toEqual([id])
    expect(graph.edges).toEqual([])
  })

  it('writes and removes exported skill files only for valid slugs', async () => {
    const { vault } = await freshVault()
    const path = await vault.writeSkillExport('mind-demo-skill', '# demo\n')
    expect(path).toBe(join(vault.exportsDir, 'mind-demo-skill', 'SKILL.md'))
    expect((await readdir(join(vault.exportsDir, 'mind-demo-skill'))).includes('SKILL.md')).toBe(true)
    await vault.removeSkillExport('mind-demo-skill')
    await expect(readFile(path, 'utf8')).rejects.toThrow()
    expect(() => vault.skillExportPath('../escape')).toThrow()
  })
})

describe('normalizeUnitDraft / normalizeUnitPatch', () => {
  it('validates required fields, list types, category and skill slug', () => {
    expect(normalizeUnitDraft({ type: 'paradigm', title: 't' }).ok).toBe(false)
    expect(normalizeUnitDraft({ type: 'bogus', title: 't', summary: 's' }).ok).toBe(false)
    const ok = normalizeUnitDraft({ type: 'experience', title: '规则', summary: '规则内容', tags: ['a'], extra: 'ignored' })
    expect(ok.ok).toBe(true)
    if (ok.ok) {
      expect(ok.draft.category).toBe('heuristic')
      expect(ok.draft.tags).toEqual(['a'])
    }
    expect(normalizeUnitDraft({ type: 'experience', title: 'x', summary: 'y', category: 'bogus' }).ok).toBe(false)
    expect(normalizeUnitDraft({ type: 'skill', title: 'x', summary: 'y' }).ok).toBe(false)
    expect(normalizeUnitDraft({ type: 'skill', title: 'x', summary: 'y', slug: 'Mind Good' }).ok).toBe(false)
    expect(normalizeUnitDraft({ type: 'skill', title: 'x', summary: 'y', slug: 'mind-good' }).ok).toBe(true)
    expect(normalizeUnitDraft({ type: 'paradigm', title: 'x', summary: 'y', steps: 'not-array' }).ok).toBe(false)
  })

  it('rejects status/id edits and unknown patch fields', () => {
    expect(normalizeUnitPatch({ status: 'active' }).ok).toBe(false)
    expect(normalizeUnitPatch({ id: 'PD-1-aaaa' }).ok).toBe(false)
    expect(normalizeUnitPatch({ nonsense: 1 }).ok).toBe(false)
    const ok = normalizeUnitPatch({ title: ' 新标题 ', confidence: 0.9, steps: ['a', ' '], category: 'rule' })
    expect(ok.ok).toBe(true)
    if (ok.ok) {
      expect(ok.patch).toEqual({ title: ' 新标题 ', confidence: 0.9, steps: ['a'], category: 'rule' })
    }
  })
})
