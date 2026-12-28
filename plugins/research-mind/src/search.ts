/** Deterministic local recall over Mind units: CJK bigrams + Latin terms, field weights,
 * status/feedback adjustment, and one-hop graph expansion. No external dependencies. */

import type { MindUnit, UnitStatus, UnitType, UsageStat } from './types.ts'

/** Recall filters. */
export interface RecallQuery {
  readonly query?: string
  readonly types?: readonly UnitType[]
  readonly statuses?: readonly UnitStatus[]
  readonly tags?: readonly string[]
  readonly domains?: readonly string[]
  readonly limit?: number
  readonly expand?: boolean
}

/** One scored recall hit. */
export interface RecallHit {
  readonly unit: MindUnit
  readonly score: number
  readonly matchedTerms: readonly string[]
  readonly via?: string
}

/** Recall output: ranked hits plus the query terms that produced them. */
export interface RecallResult {
  readonly hits: readonly RecallHit[]
  readonly terms: readonly string[]
}

const LATIN_TERM = /[a-z0-9][a-z0-9_.-]*/gu
const CJK_RUN = /[\u3400-\u9fff]+/gu
const MAX_WHOLE_CJK = 8

/**
 * Tokenize a query or unit text into CJK bigrams (plus short whole runs) and Latin/digit terms.
 * @param text - raw text.
 * @returns unique lowercase terms.
 */
export function tokenize(text: string): string[] {
  const normalized = text.normalize('NFKC').toLowerCase()
  const terms = new Set<string>()
  for (const raw of normalized.match(LATIN_TERM) ?? []) {
    const word = raw.replace(/[._-]+$/u, '')
    if (word.length >= 2) terms.add(word)
  }
  for (const run of normalized.match(CJK_RUN) ?? []) {
    if (run.length >= 2 && run.length <= MAX_WHOLE_CJK) terms.add(run)
    for (let index = 0; index + 1 < run.length; index += 1) terms.add(run.slice(index, index + 2))
  }
  return [...terms]
}

/** CJK bigrams too generic to count as evidence of relevance at turn start. */
const GENERIC_TERMS = new Set(['分析', '数据', '结果', '进行', '使用', '一个', '这个', '可以', '需要', '如何', '什么', '一下', '我们', '相关', '问题', '方法', '研究', '一下'])

/** Association thresholds: defaults for turn-start priming (docs 13 §12.6). */
export interface AssociationOptions {
  readonly limit?: number
  readonly minScore?: number
}

/**
 * Turn-start association: units strongly related to a user request. Only trusted
 * material is eligible — active units, candidates that already helped in practice,
 * and procedural lessons the brain filed from an observed failure→fix (`auto` tag) —
 * overlap must be informative (≥2 specific terms, or one term of length ≥3), and
 * there is no graph expansion: priming must not manufacture noise.
 * @param units - all vault units.
 * @param usage - aggregated usage feedback keyed by unit id.
 * @param queryText - the user's request.
 * @param options - limit and minimum score.
 * @returns at most `limit` hits, best first.
 */
export function associateUnits(
  units: readonly MindUnit[],
  usage: ReadonlyMap<string, UsageStat>,
  queryText: string,
  options: AssociationOptions = {},
): RecallHit[] {
  const limit = Math.max(1, Math.min(5, options.limit ?? 3))
  const minScore = options.minScore ?? 6
  const hits = recallUnits(units, usage, {
    query: queryText,
    types: ['experience', 'paradigm', 'skill'],
    statuses: ['active', 'candidate'],
    limit: 12,
    expand: false,
  }).hits
  return hits.filter((hit) => {
    const trusted = hit.unit.status === 'active' || (usage.get(hit.unit.id)?.helped ?? 0) > 0 || hit.unit.tags.includes('auto')
    if (!trusted) return false
    const specific = hit.matchedTerms.filter(term => !GENERIC_TERMS.has(term))
    const long = specific.filter(term => term.length >= 3)
    return hit.score >= minScore && (long.length >= 1 || specific.length >= 2)
  }).slice(0, limit)
}

function termWeight(term: string): number {
  return term.length >= 3 ? 1.25 : 1
}

/** Field weight table: how strongly a term hit in each field contributes. */
const FIELD_WEIGHTS = Object.freeze({
  title: 3,
  tagExact: 3.5,
  tagPartial: 2.5,
  summary: 2.5,
  whenToUse: 2,
  lists: 1.2,
  body: 0.5,
})

interface SearchableText {
  readonly title: string
  readonly summary: string
  readonly whenToUse: string
  readonly tags: readonly string[]
  readonly lists: string
  readonly body: string
}

function searchable(unit: MindUnit): SearchableText {
  return {
    title: unit.title.toLowerCase(),
    summary: unit.summary.toLowerCase(),
    whenToUse: (unit.whenToUse ?? '').toLowerCase(),
    tags: unit.tags.map(tag => tag.toLowerCase()),
    lists: [
      ...(unit.steps ?? []),
      ...(unit.heuristics ?? []),
      ...(unit.pitfalls ?? []),
      ...(unit.checks ?? []),
      ...(unit.conditions ?? []),
      ...(unit.keyPoints ?? []),
    ].join('\n').toLowerCase(),
    body: `${(unit.body ?? '').toLowerCase()}\n${(unit.sourceRefs ?? []).map(ref => `${ref.title ?? ''} ${ref.ref}`).join(' ').toLowerCase()}`,
  }
}

function fieldHit(field: SearchableText, term: string): number {
  let best = 0
  if (field.title.includes(term)) best = FIELD_WEIGHTS.title
  const tagHit = field.tags.some(tag => tag === term)
    ? FIELD_WEIGHTS.tagExact
    : field.tags.some(tag => tag.includes(term))
      ? FIELD_WEIGHTS.tagPartial
      : 0
  if (tagHit > best) best = tagHit
  if (field.summary.includes(term)) best = Math.max(best, FIELD_WEIGHTS.summary)
  if (field.whenToUse.includes(term)) best = Math.max(best, FIELD_WEIGHTS.whenToUse)
  if (field.lists.includes(term)) best = Math.max(best, FIELD_WEIGHTS.lists)
  if (field.body.includes(term)) best = Math.max(best, FIELD_WEIGHTS.body)
  return best
}

function qualityFactor(unit: MindUnit, usage: UsageStat | undefined): number {
  const statusFactor = unit.status === 'active' ? 1.15 : unit.status === 'candidate' ? 0.85 : 0.6
  const confidence = Number.isFinite(unit.confidence) ? Math.max(0, Math.min(1, unit.confidence)) : 0.5
  let factor = statusFactor * (0.7 + 0.3 * confidence)
  if (usage !== undefined) {
    factor += Math.min(0.2, usage.helped * 0.04)
    if (usage.harmful > 0) factor *= 0.55
    factor += Math.min(0.2, Math.log(1 + usage.applied) * 0.05)
  }
  return factor
}

function passesFilters(unit: MindUnit, query: RecallQuery): boolean {
  const statuses = query.statuses ?? ['active', 'candidate']
  if (!statuses.includes(unit.status)) return false
  if (query.types !== undefined && query.types.length > 0 && !query.types.includes(unit.type)) return false
  if (query.tags !== undefined && query.tags.length > 0) {
    const wanted = query.tags.map(tag => tag.toLowerCase())
    const owned = unit.tags.map(tag => tag.toLowerCase())
    if (!wanted.every(tag => owned.includes(tag))) return false
  }
  if (query.domains !== undefined && query.domains.length > 0) {
    const wanted = query.domains.map(domain => domain.toLowerCase())
    const owned = unit.domains.map(domain => domain.toLowerCase())
    if (!wanted.some(domain => owned.includes(domain))) return false
  }
  return true
}

function referenceIds(unit: MindUnit): string[] {
  const ids = new Set<string>()
  for (const ref of unit.derivedFrom ?? []) ids.add(ref)
  for (const rel of unit.related ?? []) ids.add(rel.to)
  for (const ref of unit.composedOf ?? []) ids.add(ref)
  if (unit.supersededBy !== undefined && unit.supersededBy !== '') ids.add(unit.supersededBy)
  return [...ids]
}

/**
 * Rank units for a recall query. With an empty query, returns a quality-ordered list (brief mode).
 * @param units - all vault units.
 * @param usage - aggregated usage feedback keyed by unit id.
 * @param query - recall filters and query text.
 * @returns ranked hits (possibly graph-expanded) and the query terms.
 */
export function recallUnits(
  units: readonly MindUnit[],
  usage: ReadonlyMap<string, UsageStat>,
  query: RecallQuery,
): RecallResult {
  const text = (query.query ?? '').trim()
  const terms = text === '' ? [] : tokenize(text)
  const phrase = text.toLowerCase()
  const eligible = units.filter(unit => passesFilters(unit, query))
  const byId = new Map(eligible.map(unit => [unit.id, unit]))
  const scored: RecallHit[] = []
  for (const unit of eligible) {
    const factor = qualityFactor(unit, usage.get(unit.id))
    if (terms.length === 0) {
      scored.push({ unit, score: Math.round(factor * 100) / 100, matchedTerms: [] })
      continue
    }
    const fields = searchable(unit)
    let raw = 0
    const matched: string[] = []
    for (const term of terms) {
      const weight = fieldHit(fields, term)
      if (weight <= 0) continue
      raw += termWeight(term) * weight
      matched.push(term)
    }
    if (phrase.length >= 2) {
      if (fields.title.includes(phrase)) raw += 4
      if (fields.summary.includes(phrase)) raw += 2
    }
    if (raw <= 0) continue
    scored.push({ unit, score: Math.round(raw * factor * 100) / 100, matchedTerms: matched })
  }
  scored.sort((left, right) => right.score - left.score
    || right.unit.confidence - right.unit.confidence
    || right.unit.updatedAt.localeCompare(left.unit.updatedAt)
    || left.unit.id.localeCompare(right.unit.id))

  const limit = Math.max(1, Math.min(50, query.limit ?? 8))
  const hits: RecallHit[] = scored.slice(0, limit)
  if (terms.length > 0 && query.expand !== false) {
    const seen = new Set(hits.map(hit => hit.unit.id))
    const seeds = hits.slice(0, 3)
    const reverse = new Map<string, string[]>()
    for (const unit of eligible) {
      for (const ref of referenceIds(unit)) {
        const list = reverse.get(ref)
        if (list === undefined) reverse.set(ref, [unit.id])
        else list.push(unit.id)
      }
    }
    for (const seed of seeds) {
      const neighbors = new Set<string>([...referenceIds(seed.unit), ...(reverse.get(seed.unit.id) ?? [])])
      for (const id of neighbors) {
        if (seen.has(id)) continue
        const unit = byId.get(id)
        if (unit === undefined) continue
        seen.add(id)
        hits.push({
          unit,
          score: Math.round(seed.score * 0.35 * 100) / 100,
          matchedTerms: [],
          via: seed.unit.id,
        })
      }
    }
  }
  return { hits: hits.slice(0, limit + 3), terms }
}

/**
 * Token-set Jaccard similarity of two titles+summaries (used for duplicate/related detection).
 * @param left - title + summary text.
 * @param right - title + summary text.
 * @returns similarity in [0, 1].
 */
export function similarity(left: string, right: string): number {
  const a = new Set(tokenize(left))
  const b = new Set(tokenize(right))
  if (a.size === 0 || b.size === 0) return 0
  let shared = 0
  for (const term of a) if (b.has(term)) shared += 1
  return shared / (a.size + b.size - shared)
}

/**
 * Normalize a title into a kebab-case slug fragment.
 * @param text - input title.
 * @returns lowercase kebab fragment (may be empty for non-Latin titles).
 */
export function slugify(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .replace(/-{2,}/gu, '-')
    .slice(0, 40)
}
