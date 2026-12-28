import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { SEED_ACTOR, SEED_MARKER, loadSeedUnits, seedDirectory, seedVault } from '../src/seed.ts'
import { MindService } from '../src/service.ts'
import { MindVault } from '../src/vault.ts'

const roots: string[] = []

async function freshVault(): Promise<MindVault> {
  const root = await mkdtemp(join(tmpdir(), 'mind-seed-'))
  roots.push(root)
  return new MindVault(join(root, 'research-mind'))
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

describe('bundled prior-knowledge seeds', () => {
  it('are valid, reviewed methodology units that cite their built-in skill source', async () => {
    const loaded = await loadSeedUnits(seedDirectory())
    expect(loaded.warnings).toEqual([])
    expect(loaded.drafts.length).toBeGreaterThanOrEqual(11)
    const titles = new Set<string>()
    for (const draft of loaded.drafts) {
      expect(draft.title.length).toBeGreaterThan(4)
      expect(draft.summary.length).toBeGreaterThan(10)
      expect(titles.has(draft.title)).toBe(false)
      titles.add(draft.title)
      expect(draft.tags).toContain('builtin')
      expect(draft.sourceRefs?.[0]?.kind).toBe('builtin')
      expect(draft.sourceRefs?.[0]?.ref).toMatch(/^skills\/[a-z-]+\/SKILL\.md$/u)
      if (draft.type === 'experience') expect(draft.category).toBeDefined()
    }
    expect(loaded.drafts.map(draft => draft.type)).toEqual(expect.arrayContaining(['paradigm', 'experience', 'concept']))
  })

  it('import once into an empty vault as active units, then never again', async () => {
    const vault = await freshVault()
    const first = await seedVault(vault)
    expect(first.skipped).toBe(false)
    expect(first.warnings).toEqual([])
    expect(first.imported).toBeGreaterThanOrEqual(11)
    const { units } = await vault.scan()
    expect(units.every(file => file.unit.status === 'active' && file.unit.author === SEED_ACTOR)).toBe(true)
    expect(await readFile(join(vault.root, SEED_MARKER), 'utf8')).toContain(`imported=${String(first.imported)}`)
    const second = await seedVault(vault)
    expect(second).toEqual({ imported: 0, skipped: true, warnings: [] })
    expect((await vault.scan()).units).toHaveLength(first.imported)
  })

  it('respect a brain the user already filled', async () => {
    const vault = await freshVault()
    const created = await vault.createUnit({ type: 'experience', title: '用户自己的经验', summary: '已经有一个节点' }, 'human')
    expect(created.ok).toBe(true)
    const result = await seedVault(vault)
    expect(result.imported).toBe(0)
    expect(result.skipped).toBe(true)
    expect((await vault.scan()).units).toHaveLength(1)
  })

  it('give the brain a thinking structure from the first recall and association', async () => {
    const vault = await freshVault()
    await seedVault(vault)
    const service = new MindService(vault, { refreshSkills: async () => ({ active: [], registered: [], withdrawn: [], skipped: [] }), listSkillNames: async () => [] })
    const brief = await service.recall({})
    expect(brief.ok && brief.items.some(item => item.type === 'paradigm')).toBe(true)
    const associated = await service.associate('帮我分析 PLA 的 DSC 数据，热流单位是 mW/mg，需要算结晶度')
    expect(associated.map(item => item.title)).toContain('DSC 分析：热流单位为 mW/mg 或 W/g 时必须给样品质量')
    expect((await service.stateDigest())).toContain('SciBrain 思维结构')
  })

  it('skip malformed seed files with a warning instead of failing the import', async () => {
    const dir = join(await mkdtemp(join(tmpdir(), 'mind-seeds-')), 'seeds')
    roots.push(join(dir, '..'))
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'a.md'), 'no frontmatter here\n')
    await writeFile(join(dir, 'b.md'), '---\ntype: experience\ntitle: "未审阅"\nsummary: "状态不是 active"\nstatus: candidate\n---\n')
    await writeFile(join(dir, 'c.md'), '---\ntype: experience\ntitle: "合法种子"\nsummary: "可以被导入"\ncategory: rule\nstatus: active\n---\n')
    const loaded = await loadSeedUnits(dir)
    expect(loaded.drafts.map(draft => draft.title)).toEqual(['合法种子'])
    expect(loaded.warnings).toHaveLength(2)
  })
})
