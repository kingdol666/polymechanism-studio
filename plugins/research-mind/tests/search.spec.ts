import { describe, expect, it } from 'vitest'
import { associateUnits, recallUnits, similarity, slugify, tokenize } from '../src/search.ts'
import type { MindUnit, UsageStat } from '../src/types.ts'

function unit(overrides: Partial<MindUnit> & Pick<MindUnit, 'id' | 'type' | 'title' | 'summary'>): MindUnit {
  return {
    status: 'active',
    confidence: 0.7,
    tags: [],
    domains: [],
    scope: 'global',
    author: 'test',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    body: '',
    ...overrides,
  }
}

describe('tokenize / similarity / slugify', () => {
  it('produces CJK bigrams (and whole short runs) plus Latin words', () => {
    const terms = tokenize('竞争假设判别 WAXS-结晶度')
    expect(terms).toContain('竞争')
    expect(terms).toContain('假设')
    expect(terms).toContain('判别')
    expect(terms).toContain('竞争假设判别')
    expect(terms).toContain('waxs')
    expect(terms).toContain('结晶')
  })

  it('scores similar texts higher than disjoint ones', () => {
    const a = '竞争假设判别 列出并排除竞争假设'
    expect(similarity(a, a)).toBe(1)
    expect(similarity(a, 'DMA 伪峰 判读 tanδ')).toBeLessThan(0.2)
    expect(similarity(a, '竞争假设判别 必须列出并排除竞争假设')).toBeGreaterThan(0.45)
  })

  it('slugifies to kebab-case and keeps empty non-Latin titles empty', () => {
    expect(slugify('Competing Hypotheses: v2!')).toBe('competing-hypotheses-v2')
    expect(slugify('竞争假设判别')).toBe('')
  })
})

describe('recallUnits', () => {
  const paradigm = unit({
    id: 'PD-1-aaaa', type: 'paradigm', title: '竞争假设判别',
    summary: '结论成立前必须显式列出并排除至少一个竞争假设。',
    whenToUse: '把机理假设标为 supported 之前',
    steps: ['列出至少 2 个竞争假设', '用判别实验排除'],
    tags: ['mechanism', 'hypothesis'], domains: ['pla-phsq'],
  })
  const pitfall = unit({
    id: 'EX-1-bbbb', type: 'experience', title: 'DMA 伪峰：114°C 不是 Tg', summary: 'PLA tanδ 114°C/7.39 是 E′ 塌陷伪峰，必须用窗口化 tanδ 峰。',
    category: 'pitfall', status: 'candidate', tags: ['dma', 'tg'], domains: ['pla-phsq'],
    whenToUse: '判读半结晶聚合物 DMA tanδ 峰时',
  })
  const concept = unit({
    id: 'CN-1-cccc', type: 'concept', title: '结晶度与双折射', summary: '双折射 = 晶区贡献 + 非晶取向贡献，需先定相再定量。',
    conditions: ['半结晶聚合物'], tags: ['waxs', 'optics'],
  })
  const related = unit({
    id: 'EX-1-dddd', type: 'experience', title: '结论前检查竞争假设', summary: '写 supported 前检查有没有未排除的竞争假设。',
    category: 'rule', tags: ['hypothesis'],
  })
  const units = [paradigm, pitfall, concept, related]
  const usage = new Map<string, UsageStat>()

  it('ranks the paradigm first for a CJK query and returns matched terms', () => {
    const result = recallUnits(units, usage, { query: '竞争假设怎么判别', limit: 5, expand: false })
    expect(result.hits[0]?.unit.id).toBe('PD-1-aaaa')
    expect(result.hits[0]?.matchedTerms.length).toBeGreaterThan(0)
    expect(result.terms).toContain('竞争')
  })

  it('matches Latin+CJK mixed queries (tanδ 伪峰) against candidate units', () => {
    const result = recallUnits(units, usage, { query: 'tanδ 伪峰', limit: 5, expand: false })
    expect(result.hits[0]?.unit.id).toBe('EX-1-bbbb')
    expect(result.hits[0]?.unit.status).toBe('candidate')
  })

  it('honours type/status/tag/domain filters', () => {
    const onlyConcept = recallUnits(units, usage, { query: '结晶 双折射', types: ['concept'], expand: false })
    expect(onlyConcept.hits.every(hit => hit.unit.type === 'concept')).toBe(true)
    expect(onlyConcept.hits.length).toBeGreaterThan(0)
    const activeOnly = recallUnits(units, usage, { query: 'DMA 伪峰', statuses: ['active'], expand: false })
    expect(activeOnly.hits.some(hit => hit.unit.id === 'EX-1-bbbb')).toBe(false)
    const tagged = recallUnits(units, usage, { query: 'DMA', tags: ['dma'], expand: false })
    expect(tagged.hits.every(hit => hit.unit.tags.includes('dma'))).toBe(true)
    const domain = recallUnits(units, usage, { query: '竞争假设', domains: ['pla-phsq'], expand: false })
    expect(domain.hits.every(hit => hit.unit.domains.includes('pla-phsq'))).toBe(true)
  })

  it('expands one hop through related edges with via attribution', () => {
    const linked = unit({
      id: 'PD-1-aaaa', type: 'paradigm', title: '竞争假设判别', summary: '排除竞争假设',
      related: [{ to: 'EX-9-zzzz', relation: 'related' }],
    })
    const neighbor = unit({
      id: 'EX-9-zzzz', type: 'experience', title: '论文阅读笔记流程', summary: '先略读再精读，逐段做笔记。',
      category: 'rule',
    })
    const result = recallUnits([linked, neighbor], usage, { query: '竞争假设判别', limit: 5, expand: true })
    const expanded = result.hits.find(hit => hit.unit.id === 'EX-9-zzzz')
    expect(expanded?.via).toBe('PD-1-aaaa')
    const noExpand = recallUnits([linked, neighbor], usage, { query: '竞争假设判别', limit: 5, expand: false })
    expect(noExpand.hits.some(hit => hit.unit.id === 'EX-9-zzzz')).toBe(false)
  })

  it('boosts helped units and penalizes harmful feedback', () => {
    const twins = [
      unit({ id: 'PD-1-aaaa', type: 'paradigm', title: '同样范式 A', summary: '同样的内容 判别实验' }),
      unit({ id: 'PD-2-bbbb', type: 'paradigm', title: '同样范式 B', summary: '同样的内容 判别实验' }),
    ]
    const helped: UsageStat = { applied: 3, helped: 3, harmful: 0, notApplicable: 0 }
    const harmful: UsageStat = { applied: 3, helped: 0, harmful: 2, notApplicable: 1 }
    const result = recallUnits(twins, new Map([['PD-1-aaaa', helped], ['PD-2-bbbb', harmful]]), { query: '判别实验', limit: 2, expand: false })
    expect(result.hits[0]?.unit.id).toBe('PD-1-aaaa')
  })

  it('returns a quality-ordered list when the query is empty (brief mode)', () => {
    const result = recallUnits(units, usage, { statuses: ['active'], limit: 10, expand: false })
    expect(result.hits.length).toBe(3)
    expect(result.hits.every(hit => hit.unit.status === 'active')).toBe(true)
  })
})

describe('associateUnits (turn-start priming)', () => {
  const dsc = unit({ id: 'EX-1-aaaa', type: 'experience', title: 'DSC 热流单位陷阱：mW 与 mW/mg', summary: '热流为 mW/mg 时必须给 sampleMassMg，否则 INVALID_ARGUMENT', tags: ['dsc', 'units'] })
  const rheology = unit({ id: 'EX-2-bbbb', type: 'experience', title: '流变分析：先做应变扫描', summary: '流变数据分析前先确认线性黏弹区' })
  const paradigm = unit({ id: 'PD-3-cccc', type: 'paradigm', title: '竞争假设判别范式', summary: '结论成立前列出并排除竞争假设', steps: ['列竞争假设', '写定量预测'] })
  const draft = unit({ id: 'EX-4-dddd', type: 'experience', status: 'candidate', title: 'DSC 基线弯曲时报告质量指标', summary: 'DSC 基线严重弯曲应报告基线质量' })

  it('surfaces specific overlaps and ignores generic ones', () => {
    const hits = associateUnits([dsc, rheology, paradigm], new Map(), '帮我分析 PLA 的 DSC 数据，热流单位是 mW/mg')
    expect(hits.map(hit => hit.unit.id)).toEqual(['EX-1-aaaa'])
    expect(associateUnits([dsc, rheology, paradigm], new Map(), '帮我分析一下数据')).toEqual([])
  })

  it('admits unreviewed candidates only after they helped in practice, or when the brain filed them itself', () => {
    const helped: UsageStat = { applied: 2, helped: 2, harmful: 0, notApplicable: 0 }
    expect(associateUnits([draft], new Map(), 'DSC 基线弯曲的质量指标')).toEqual([])
    expect(associateUnits([draft], new Map([['EX-4-dddd', helped]]), 'DSC 基线弯曲的质量指标').map(hit => hit.unit.id)).toEqual(['EX-4-dddd'])
    const auto = unit({ ...draft, tags: ['procedural', 'auto'] })
    expect(associateUnits([auto], new Map(), 'DSC 基线弯曲的质量指标').map(hit => hit.unit.id)).toEqual(['EX-4-dddd'])
  })

  it('caps the number of primed units and never expands the graph', () => {
    const many = Array.from({ length: 6 }, (_, index) => unit({ id: `EX-${String(index + 10)}-eeee`, type: 'experience', title: `DSC 判读经验 ${String(index)}`, summary: 'DSC 曲线判读与单位检查' }))
    expect(associateUnits(many, new Map(), 'DSC 曲线判读与单位检查')).toHaveLength(3)
    expect(associateUnits(many, new Map(), 'DSC 曲线判读与单位检查', { limit: 5 })).toHaveLength(5)
  })
})
