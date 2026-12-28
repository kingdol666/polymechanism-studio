/** High-level SciBrain operations shared by Host tools and HTTP routes. */

import { randomBytes } from 'node:crypto'
import { EpisodeStore, summarizeEpisode, type EpisodeSummary } from './episodes.ts'
import { associateUnits, recallUnits, slugify } from './search.ts'
import type { SkillSyncResult } from './skill-bridge.ts'
import { AUTO_LEARNED_KINDS, SIGNAL_GUIDANCE, invalidArgument, missingProperty, type LearningSignal, type SignalContext, type SignalKind } from './signals.ts'
import { mergeSkillComposition, normalizeSlug, renderSkillMarkdown } from './synthesize.ts'
import { REVIEW_ACTIONS, UNIT_STATUSES, type ApplyOutcome, type MindError, type MindResult, type MindStats, type MindUnit, type MindUnitFile, type ReviewAction, type SourceRef, type UnitDraft, type UnitPatch, type UnitStatus, type UnitSummary, type UnitType, type UsageStat } from './types.ts'
import { MindVault, normalizeUnitDraft, toUnitSummary } from './vault.ts'

/** Actor identity for experiences the brain files by itself from observed corrections. */
export const AUTO_LEARN_ACTOR = 'scibrain:auto'

/** Hook the plugin runtime provides to publish/withdraw synthesized skills. */
export interface MindServiceHooks {
  refreshSkills(): Promise<SkillSyncResult>
  listSkillNames(): Promise<readonly string[]>
}

/** One compact recall result item. */
export interface RecallItem {
  readonly id: string
  readonly type: UnitType
  readonly title: string
  readonly summary: string
  readonly status: UnitStatus
  readonly confidence: number
  readonly score: number
  readonly tags: readonly string[]
  readonly domains: readonly string[]
  readonly whenToUse?: string
  readonly category?: string
  readonly slug?: string
  readonly matchedTerms?: readonly string[]
  readonly via?: string
  readonly unverified?: boolean
}

/** Input to `recall`. */
export interface RecallInput {
  readonly query?: string
  readonly types?: readonly UnitType[]
  readonly statuses?: readonly UnitStatus[]
  readonly tags?: readonly string[]
  readonly domains?: readonly string[]
  readonly limit?: number
  readonly expand?: boolean
}

/** Input to `source`. */
export interface SourceInput {
  readonly kind?: string
  readonly title: string
  readonly ref?: string
  readonly summary?: string
  readonly keyPoints?: readonly string[]
  readonly tags?: readonly string[]
  readonly domains?: readonly string[]
  readonly scope?: string
  readonly projectId?: string
}

/** Input to `learn`. */
export interface LearnInput {
  readonly units: readonly unknown[]
  readonly sourceId?: string
  readonly source?: Omit<SourceInput, 'projectId'>
  readonly allowDuplicate?: boolean
  readonly projectId?: string
  /** Episode signal ids these units distill (provenance + marks them reflected). */
  readonly signalIds?: readonly string[]
}

/** Input to `reflect`. */
export interface ReflectInput {
  readonly sessionId?: string
  readonly all?: boolean
  readonly limit?: number
}

/** One pending signal in a reflection digest. */
export interface ReflectItem {
  readonly id: string
  readonly kind: SignalKind
  readonly at: string
  readonly tool?: string
  readonly title: string
  readonly detail: string
  readonly changedKeys?: readonly string[]
  readonly fixedValues?: Readonly<Record<string, string>>
  readonly context?: SignalContext
  readonly guidance: string
}

/** Input to `synthesize`. */
export interface SynthesizeInput {
  readonly title: string
  readonly slug?: string
  readonly summary?: string
  readonly whenToUse?: string
  readonly unitIds?: readonly string[]
  readonly query?: string
  readonly tags?: readonly string[]
  readonly scope?: string
  readonly autoApprove?: boolean
}

/** Filter for `list`. */
export interface ListFilter {
  readonly q?: string
  readonly type?: UnitType
  readonly status?: UnitStatus
  readonly tag?: string
}

const SYNTHESIZABLE_TYPES: readonly UnitType[] = Object.freeze(['paradigm', 'experience', 'concept'])
const BRIEF_CAPS: Readonly<Record<UnitType, number>> = Object.freeze({ paradigm: 5, experience: 6, concept: 3, skill: 5, source: 0 })
const ZERO_USAGE: UsageStat = Object.freeze({ applied: 0, helped: 0, harmful: 0, notApplicable: 0 })

function failure(code: string, message: string, hint?: string): { readonly ok: false; readonly error: MindError } {
  return hint === undefined ? { ok: false, error: { code, message } } : { ok: false, error: { code, message, hint } }
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

function isReviewAction(value: unknown): value is ReviewAction {
  return typeof value === 'string' && (REVIEW_ACTIONS as readonly string[]).includes(value)
}

function mergeSourceRefs(existing: readonly SourceRef[] | undefined, extra: readonly SourceRef[]): SourceRef[] {
  const seen = new Set<string>()
  const result: SourceRef[] = []
  for (const ref of [...(existing ?? []), ...extra]) {
    const key = `${ref.kind}|${ref.ref}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push(ref)
  }
  return result
}

function unionStrings(lists: readonly (readonly string[] | undefined)[], cap = 16): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const list of lists) {
    for (const raw of list ?? []) {
      const value = raw.trim()
      if (value === '' || seen.has(value.toLowerCase())) continue
      seen.add(value.toLowerCase())
      result.push(value)
      if (result.length >= cap) return result
    }
  }
  return result
}

/** Compact recall projection of one unit. */
function recallItemOf(unit: MindUnit, score: number, matchedTerms: readonly string[], via?: string): RecallItem {
  return {
    id: unit.id,
    type: unit.type,
    title: unit.title,
    summary: clip(unit.summary, 280),
    status: unit.status,
    confidence: unit.confidence,
    score,
    tags: unit.tags,
    domains: unit.domains,
    ...(unit.whenToUse !== undefined ? { whenToUse: clip(unit.whenToUse, 160) } : {}),
    ...(unit.category !== undefined ? { category: unit.category } : {}),
    ...(unit.slug !== undefined ? { slug: unit.slug } : {}),
    ...(matchedTerms.length > 0 ? { matchedTerms } : {}),
    ...(via !== undefined ? { via } : {}),
    ...(unit.status === 'candidate' ? { unverified: true } : {}),
  }
}

/** Digest returned by `mind_reflect`. */
export interface ReflectDigest {
  readonly sessions: readonly string[]
  readonly task: string
  readonly items: readonly ReflectItem[]
  readonly autoLearned: ReadonlyArray<{ readonly signalId: string; readonly kind: SignalKind; readonly title: string; readonly unitIds: readonly string[] }>
  readonly totals: { readonly signals: number; readonly unreflected: number; readonly byKind: Readonly<Record<string, number>> }
  readonly hints: readonly string[]
}

/** Learning statistics shown in the overview. */
export interface LearningStats {
  readonly episodes: number
  readonly signals: number
  readonly unreflected: number
  readonly autoLearned: number
  readonly applied: number
  readonly helped: number
  readonly harmful: number
}

const AUTO_TAGS = ['procedural', 'auto'] as const
const MAX_EPISODE_REFS = 8

/** Creation ordinal of a unit id (`PD-12-abcd` → 12); unknown shapes sort last. */
function creationOrder(id: string): number {
  const seq = Number(id.split('-')[1])
  return Number.isFinite(seq) ? seq : Number.MAX_SAFE_INTEGER
}

/** Orchestrates vault reads/writes, recall, synthesis, published-skill refresh and episode reflection. */
export class MindService {
  /** Episode (learning-signal) store under the vault root. */
  readonly episodes: EpisodeStore

  constructor(
    readonly vault: MindVault,
    readonly hooks: MindServiceHooks,
    episodes?: EpisodeStore,
  ) {
    this.episodes = episodes ?? new EpisodeStore(vault.root)
  }

  /** Register or refresh a learning source. */
  async source(input: SourceInput, actor: string): Promise<MindResult<{ readonly source: MindUnit; readonly created: boolean; readonly updated: boolean; readonly rev: string }>> {
    const tags = input.projectId === undefined ? input.tags : [...(input.tags ?? []), `project:${input.projectId}`]
    const result = await this.vault.upsertSource({
      ...(input.kind === undefined ? {} : { kind: input.kind }),
      title: input.title,
      ...(input.ref === undefined ? {} : { ref: input.ref }),
      ...(input.summary === undefined ? {} : { summary: input.summary }),
      ...(input.keyPoints === undefined ? {} : { keyPoints: input.keyPoints }),
      ...(tags === undefined ? {} : { tags }),
      ...(input.domains === undefined ? {} : { domains: input.domains }),
      ...(input.scope === undefined ? {} : { scope: input.scope }),
    }, actor)
    if (!result.ok) return result
    return { ok: true, source: result.source, created: result.created, updated: result.updated, rev: result.rev }
  }

  /** Batch-learn paradigm/experience/concept units as candidates, with dedupe hints and provenance links. */
  async learn(input: LearnInput, actor: string): Promise<MindResult<{
    readonly created: ReadonlyArray<{ readonly index: number; readonly id: string; readonly type: UnitType; readonly title: string; readonly status: UnitStatus }>
    readonly duplicates: ReadonlyArray<{ readonly index: number; readonly of: string; readonly title: string; readonly score: number }>
    readonly similar: ReadonlyArray<{ readonly index: number; readonly id: string; readonly title: string; readonly score: number }>
    readonly failed: ReadonlyArray<{ readonly index: number; readonly error: MindError }>
    readonly sourceId: string | null
    readonly warnings: readonly string[]
    /** Episode signals this call marked as reflected (provenance linked). */
    readonly reflected: number
  }>> {
    if (!Array.isArray(input.units) || input.units.length === 0) return failure('INVALID_ARGUMENT', 'units must be a non-empty array (max 20)')
    if (input.units.length > 20) return failure('INVALID_ARGUMENT', 'at most 20 units per mind_learn call')
    const warnings: string[] = []
    const citedIds = (input.signalIds ?? []).filter(id => typeof id === 'string' && id.trim() !== '').map(id => id.trim())
    const cited = citedIds.length === 0 ? new Map<string, LearningSignal>() : await this.episodes.find(citedIds)
    if (citedIds.length > 0 && cited.size < citedIds.length) {
      const missing = citedIds.filter(id => !cited.has(id))
      return failure('SIGNAL_NOT_FOUND', `unknown signal ids: ${missing.join(', ')}`, 'ids come from mind_reflect')
    }
    const episodeRefs = [...cited.values()].map((signal): SourceRef => ({ kind: 'episode', ref: signal.id, title: signal.title }))
    // Every unit distilled from the cited signals marks them reflected (provenance linked).
    let reflected = 0
    let sourceId: string | undefined = input.sourceId
    let sourceUnit: MindUnit | undefined
    if (input.source !== undefined) {
      const tags = input.projectId === undefined ? input.source.tags : [...(input.source.tags ?? []), `project:${input.projectId}`]
      const upserted = await this.vault.upsertSource({
        ...(input.source.kind === undefined ? {} : { kind: input.source.kind }),
        title: input.source.title,
        ...(input.source.ref === undefined ? {} : { ref: input.source.ref }),
        ...(input.source.summary === undefined ? {} : { summary: input.source.summary }),
        ...(input.source.keyPoints === undefined ? {} : { keyPoints: input.source.keyPoints }),
        ...(tags === undefined ? {} : { tags }),
        ...(input.source.domains === undefined ? {} : { domains: input.source.domains }),
        ...(input.source.scope === undefined ? {} : { scope: input.source.scope }),
      }, actor)
      if (!upserted.ok) return upserted
      sourceId = upserted.source.id
      sourceUnit = upserted.source
    }
    if (sourceId !== undefined) {
      const found = await this.vault.getUnit(sourceId)
      if (found === undefined || found.unit.type !== 'source') {
        return failure('SOURCE_NOT_FOUND', `source not found: ${sourceId}`, 'register it first with mind_source')
      }
      sourceUnit = found.unit
    }
    const created: Array<{ readonly index: number; readonly id: string; readonly type: UnitType; readonly title: string; readonly status: UnitStatus }> = []
    const duplicates: Array<{ readonly index: number; readonly of: string; readonly title: string; readonly score: number }> = []
    const similar: Array<{ readonly index: number; readonly id: string; readonly title: string; readonly score: number }> = []
    const failed: Array<{ readonly index: number; readonly error: MindError }> = []
    for (let index = 0; index < input.units.length; index += 1) {
      const raw = input.units[index]
      const normalized = normalizeUnitDraft(raw)
      if (!normalized.ok) {
        failed.push({ index, error: normalized.error })
        continue
      }
      const draft = normalized.draft
      if (!SYNTHESIZABLE_TYPES.includes(draft.type)) {
        failed.push({ index, error: { code: 'INVALID_ARGUMENT', message: `mind_learn accepts paradigm/experience/concept, got ${draft.type}`, hint: 'use mind_source for sources and mind_synthesize for skills' } })
        continue
      }
      const extraRefs: SourceRef[] = []
      if (sourceUnit !== undefined) {
        const ownRef = sourceUnit.sourceRefs?.[0]
        extraRefs.push({
          kind: ownRef?.kind ?? 'other',
          ref: ownRef?.ref ?? sourceUnit.id,
          title: ownRef?.title ?? sourceUnit.title,
        })
      }
      if (input.projectId !== undefined && input.projectId.trim() !== '') {
        extraRefs.push({ kind: 'task', ref: input.projectId.trim(), title: `项目 ${input.projectId.trim()}` })
      }
      const nextDraft = {
        ...draft,
        ...(sourceId === undefined ? {} : { derivedFrom: [...new Set([...(draft.derivedFrom ?? []), sourceId])] }),
        ...(extraRefs.length === 0 && episodeRefs.length === 0 ? {} : { sourceRefs: mergeSourceRefs(draft.sourceRefs, [...extraRefs, ...episodeRefs]) }),
      }
      const candidates = await this.vault.findSimilar(draft.type, draft.title, draft.summary)
      const result = await this.vault.createUnit(nextDraft, actor, { allowDuplicate: input.allowDuplicate === true })
      if (!result.ok) {
        if (result.error.code === 'DUPLICATE_UNIT' && result.duplicateOf !== undefined) {
          duplicates.push({ index, of: result.duplicateOf.id, title: result.duplicateOf.title, score: result.duplicateOf.score })
          // The lesson already exists: the signals are still accounted for by that unit.
          reflected += (await this.markCited(cited, result.duplicateOf.id)).length
        } else {
          failed.push({ index, error: result.error })
        }
        continue
      }
      created.push({ index, id: result.unit.id, type: result.unit.type, title: result.unit.title, status: result.unit.status })
      reflected += (await this.markCited(cited, result.unit.id)).length
      for (const candidate of candidates) {
        if (candidate.id !== result.unit.id) similar.push({ index, id: candidate.id, title: candidate.title, score: candidate.score })
      }
    }
    if (created.length === 0 && duplicates.length > 0) {
      warnings.push('所有单元与已有节点高度相似，未新建；请用 mind_update 更新已有节点或 mind_get 查看。')
    }
    if (created.length > 0) {
      warnings.push('新学到的单元状态为 candidate（未核实）：可按方法建议使用，评审/人工审批后转 active。')
    }
    if (reflected > 0) warnings.push(`已把 ${String(reflected)} 条学习信号标记为已复盘，并在新单元的 sourceRefs 中写入 episode 溯源。`)
    return { ok: true, created, duplicates, similar, failed, sourceId: sourceId ?? null, warnings, reflected }
  }

  /** Recall units (query mode) or compile the thinking-structure digest (brief mode, empty query). */
  async recall(input: RecallInput): Promise<MindResult<{
    readonly items: readonly RecallItem[]
    readonly count: number
    readonly total: number
    readonly terms: readonly string[]
    readonly brief: boolean
    readonly hints: readonly string[]
  }>> {
    const { units: files } = await this.vault.scan()
    const usage = await this.vault.usageStats()
    const units = files.map(file => file.unit)
    const queryText = (input.query ?? '').trim()
    const brief = queryText === ''
    const itemOf = recallItemOf
    if (brief) {
      const statuses = input.statuses ?? ['active']
      const computed = recallUnits(units, usage, {
        ...(input.types === undefined ? {} : { types: input.types }),
        statuses,
        ...(input.tags === undefined ? {} : { tags: input.tags }),
        ...(input.domains === undefined ? {} : { domains: input.domains }),
        limit: 100,
        expand: false,
      })
      const items: RecallItem[] = []
      const order: readonly UnitType[] = ['paradigm', 'experience', 'skill', 'concept']
      for (const type of order) {
        const cap = BRIEF_CAPS[type]
        if (cap === 0) continue
        let taken = 0
        for (const hit of computed.hits) {
          if (hit.unit.type !== type) continue
          items.push(itemOf(hit.unit, hit.score, []))
          taken += 1
          if (taken >= cap) break
        }
      }
      const limit = Math.max(1, Math.min(40, input.limit ?? 18))
      const pending = units.filter(unit => unit.status === 'candidate').length
      const hints: string[] = []
      if (items.length === 0) hints.push('知识网还没有 active 单元；用 mind_learn 沉淀范式/经验，评审通过后进入思维结构。')
      if (pending > 0) hints.push(`有 ${pending} 个 candidate 待审阅（mind_recall 带 query 可检索含 candidate 的全部单元）。`)
      const limited = items.slice(0, limit)
      return { ok: true, items: limited, count: limited.length, total: 0, terms: [], brief: true, hints }
    }
    const computed = recallUnits(units, usage, {
      query: queryText,
      ...(input.types === undefined ? {} : { types: input.types }),
      ...(input.statuses === undefined ? {} : { statuses: input.statuses }),
      ...(input.tags === undefined ? {} : { tags: input.tags }),
      ...(input.domains === undefined ? {} : { domains: input.domains }),
      ...(input.limit === undefined ? {} : { limit: input.limit }),
      ...(input.expand === undefined ? {} : { expand: input.expand }),
    })
    const items = computed.hits.map(hit => itemOf(hit.unit, hit.score, hit.matchedTerms, hit.via))
    const hints: string[] = []
    if (items.length === 0) {
      hints.push('知识网未命中：可以换更短的关键词重试，或用 mind_learn 把本次经验沉淀为新的节点。')
    } else if (items.some(item => item.unverified === true)) {
      hints.push('candidate 单元未经审阅（未核实）：可按方法建议使用，但不得作为证据引用。')
    }
    if (items.some(item => typeof item.via === 'string')) {
      hints.push('带 via 的条目是图中关联节点（非直接命中）。')
    }
    return { ok: true, items, count: items.length, total: computed.hits.length, terms: computed.terms, brief: false, hints }
  }

  /** Full unit plus revision, usage, resolvable neighbors and composed-unit summaries. */
  async get(id: string): Promise<MindResult<{
    readonly unit: MindUnit
    readonly rev: string
    readonly usage: UsageStat
    readonly neighbors: readonly UnitSummary[]
    readonly composed: readonly UnitSummary[]
    readonly preview?: string
  }>> {
    const { units: files } = await this.vault.scan()
    const found = files.find(file => file.unit.id === id)
    if (found === undefined) return failure('NOT_FOUND', `unit not found: ${id}`, 'list units with mind_recall (no query) or the SciBrain page')
    const usage = (await this.vault.usageStats()).get(id) ?? ZERO_USAGE
    const neighborIds = new Set<string>()
    for (const ref of found.unit.derivedFrom ?? []) neighborIds.add(ref)
    for (const rel of found.unit.related ?? []) neighborIds.add(rel.to)
    for (const ref of found.unit.composedOf ?? []) neighborIds.add(ref)
    if (found.unit.supersededBy !== undefined) neighborIds.add(found.unit.supersededBy)
    for (const file of files) {
      if ((file.unit.derivedFrom ?? []).includes(id)) neighborIds.add(file.unit.id)
      if ((file.unit.related ?? []).some(relation => relation.to === id)) neighborIds.add(file.unit.id)
      if ((file.unit.composedOf ?? []).includes(id)) neighborIds.add(file.unit.id)
      if (file.unit.supersededBy === id) neighborIds.add(file.unit.id)
    }
    neighborIds.delete(id)
    const neighbors = files.filter(file => neighborIds.has(file.unit.id)).map(toUnitSummary)
    const byId = new Map(files.map(file => [file.unit.id, file.unit]))
    const composedUnits = (found.unit.composedOf ?? []).map(ref => byId.get(ref)).filter((unit): unit is MindUnit => unit !== undefined)
    const composed = files.filter(file => (found.unit.composedOf ?? []).includes(file.unit.id)).map(toUnitSummary)
    let preview: string | undefined
    if (found.unit.type === 'skill' && found.unit.slug !== undefined) {
      const sources = composedUnits.length > 0 ? composedUnits : [found.unit]
      const composition = mergeSkillComposition(sources)
      const rendered = renderSkillMarkdown({
        title: found.unit.title,
        slug: found.unit.slug,
        summary: found.unit.summary,
        whenToUse: found.unit.whenToUse ?? '当任务需要该凝练流程时',
        composition,
        units: sources,
        date: found.unit.updatedAt.slice(0, 10),
      })
      preview = rendered.markdown
    }
    return {
      ok: true,
      unit: found.unit,
      rev: found.rev,
      usage,
      neighbors,
      composed,
      ...(preview === undefined ? {} : { preview }),
    }
  }

  /** Patch a unit then refresh published skills (composed children may have changed). `signalIds` link episode signals to the revision. */
  async update(id: string, patch: UnitPatch, actor: string, expectedRev?: string, signalIds?: readonly string[]): Promise<MindResult<{
    readonly unit: MindUnit
    readonly rev: string
    readonly refreshedSkills: readonly string[]
    readonly withdrawnSkills: readonly string[]
    readonly reflected: number
  }> & { readonly currentRev?: string; readonly currentUnit?: MindUnitFile }> {
    const citedIds = (signalIds ?? []).filter(item => typeof item === 'string' && item.trim() !== '').map(item => item.trim())
    const cited = citedIds.length === 0 ? new Map<string, LearningSignal>() : await this.episodes.find(citedIds)
    if (citedIds.length > 0 && cited.size < citedIds.length) {
      return failure('SIGNAL_NOT_FOUND', `unknown signal ids: ${citedIds.filter(item => !cited.has(item)).join(', ')}`, 'ids come from mind_reflect')
    }
    const nextPatch: UnitPatch = cited.size === 0
      ? patch
      : { ...patch, sourceRefs: mergeSourceRefs(patch.sourceRefs ?? (await this.vault.getUnit(id))?.unit.sourceRefs, [...cited.values()].map(signal => ({ kind: 'episode', ref: signal.id, title: signal.title }))) }
    const result = await this.vault.updateUnit(id, nextPatch, actor, expectedRev)
    if (!result.ok) {
      return {
        ok: false,
        error: result.error,
        ...(result.currentRev === undefined ? {} : { currentRev: result.currentRev }),
        ...(result.currentUnit === undefined ? {} : { currentUnit: result.currentUnit }),
      }
    }
    const sync = await this.hooks.refreshSkills()
    let reflected = 0
    if (cited.size > 0) {
      reflected = (await this.markCited(cited, result.unit.id)).length
    }
    return { ok: true, unit: result.unit, rev: result.rev, refreshedSkills: sync.registered, withdrawnSkills: sync.withdrawn, reflected }
  }

  /** Mark cited signals reflected on behalf of one unit, grouped by their episode session. */
  private async markCited(cited: ReadonlyMap<string, LearningSignal>, unitId: string): Promise<LearningSignal[]> {
    const bySession = new Map<string, string[]>()
    for (const signal of cited.values()) {
      const list = bySession.get(signal.sessionId)
      if (list === undefined) bySession.set(signal.sessionId, [signal.id])
      else list.push(signal.id)
    }
    const marked: LearningSignal[] = []
    for (const [sessionId, ids] of bySession) marked.push(...await this.episodes.markReflected(sessionId, ids, [unitId]))
    return marked
  }

  /** Apply a review-state transition; skill approvals publish and deprecations withdraw. */
  async review(id: string, action: ReviewAction, actor: string, note?: string, supersededBy?: string): Promise<MindResult<{
    readonly unit: MindUnit
    readonly rev: string
    readonly published?: { readonly slug: string; readonly path: string; readonly registered: boolean }
    readonly unpublished?: { readonly slug: string }
    readonly refreshedSkills: readonly string[]
    readonly withdrawnSkills: readonly string[]
  }>> {
    if (!isReviewAction(action)) return failure('INVALID_ARGUMENT', `unknown review action: ${String(action)}`)
    const result = await this.vault.reviewUnit(id, action, actor, note, supersededBy)
    if (!result.ok) return result
    const sync = await this.hooks.refreshSkills()
    const unit = result.unit
    let published: { readonly slug: string; readonly path: string; readonly registered: boolean } | undefined
    let unpublished: { readonly slug: string } | undefined
    if (unit.type === 'skill' && unit.slug !== undefined) {
      if (unit.status === 'active') {
        published = {
          slug: unit.slug,
          path: this.vault.skillExportPath(unit.slug),
          registered: sync.active.includes(unit.slug),
        }
      } else if (sync.withdrawn.includes(unit.slug) || !sync.active.includes(unit.slug)) {
        unpublished = { slug: unit.slug }
      }
    }
    return {
      ok: true,
      unit,
      rev: result.rev,
      ...(published === undefined ? {} : { published }),
      ...(unpublished === undefined ? {} : { unpublished }),
      refreshedSkills: sync.registered,
      withdrawnSkills: sync.withdrawn,
    }
  }

  /** Compile paradigm/experience/concept units into a skill candidate (or active with reviewer/human autoApprove). */
  async synthesize(
    input: SynthesizeInput,
    actor: string,
    options: { readonly allowAutoApprove: boolean },
  ): Promise<MindResult<{
    readonly skill: { readonly id: string; readonly slug: string; readonly status: UnitStatus; readonly title: string; readonly composedOf: readonly string[]; readonly confidence: number }
    readonly rev: string
    readonly preview: string
    readonly warnings: readonly string[]
    readonly published?: { readonly slug: string; readonly path: string; readonly registered: boolean }
  }>> {
    const title = typeof input.title === 'string' ? input.title.trim() : ''
    if (title === '' || title.length > 200) return failure('INVALID_ARGUMENT', 'title is required (1-200 chars)')
    if (input.autoApprove === true && !options.allowAutoApprove) {
      return failure('PERMISSION_DENIED', 'autoApprove requires polymer-reviewer or a human editor', 'omit autoApprove to create a candidate skill for review')
    }
    const { units: files } = await this.vault.scan()
    const byId = new Map(files.map(file => [file.unit.id, file.unit]))
    const warnings: string[] = []
    let pool: MindUnit[] = []
    const requestedIds = (input.unitIds ?? []).filter(id => typeof id === 'string' && id.trim() !== '').map(id => id.trim())
    if (requestedIds.length > 0) {
      const seen = new Set<string>()
      for (const id of requestedIds.slice(0, 20)) {
        const unit = byId.get(id)
        if (unit === undefined) return failure('UNIT_NOT_FOUND', `composed unit not found: ${id}`)
        if (!SYNTHESIZABLE_TYPES.includes(unit.type)) return failure('UNIT_TYPE_NOT_SYNTHESIZABLE', `${id} is a ${unit.type}; only paradigm/experience/concept units can compose a skill`)
        if (seen.has(id)) continue
        seen.add(id)
        pool.push(unit)
      }
    } else if (typeof input.query === 'string' && input.query.trim() !== '') {
      const usage = await this.vault.usageStats()
      const ranked = recallUnits(files.map(file => file.unit), usage, {
        query: input.query.trim(),
        types: SYNTHESIZABLE_TYPES,
        statuses: ['active'],
        limit: 8,
        expand: false,
      })
      pool = ranked.hits.map(hit => hit.unit)
      if (pool.length === 0) {
        return failure('NO_ACTIVE_UNITS', 'no active paradigm/experience/concept matches the query', 'approve some units first or pass explicit unitIds')
      }
      warnings.push(`按 query 自动选取了 ${pool.length} 个 active 单元；可用 unitIds 精确控制素材。`)
    } else {
      return failure('QUERY_OR_UNITS_REQUIRED', 'provide unitIds (ordered composition) or a query to select active units')
    }
    if (pool.length === 0) return failure('NO_UNITS', 'composition is empty')
    const candidateCount = pool.filter(unit => unit.status !== 'active').length
    if (candidateCount > 0) warnings.push(`${candidateCount} 个组成单元尚未审阅通过（非 active）；发布前建议先审阅它们。`)

    let slug: string
    if (input.slug !== undefined && input.slug.trim() !== '') {
      const explicit = normalizeSlug(input.slug)
      if (explicit === undefined) return failure('INVALID_SLUG', 'slug must be kebab-case (3-48 chars, a-z0-9-)')
      slug = explicit
    } else {
      const fragment = slugify(title)
      const generated = normalizeSlug(fragment === '' ? `mind-${randomBytes(2).toString('hex')}` : `mind-${fragment}`)
      slug = generated ?? `mind-${randomBytes(2).toString('hex')}`
    }
    const existingSkill = files.find(file => file.unit.type === 'skill' && file.unit.slug === slug && file.unit.status !== 'rejected')
    if (existingSkill !== undefined) {
      return failure('SLUG_TAKEN', `skill slug "${slug}" already exists (${existingSkill.unit.id})`, 'update/supersede the old skill or pick another slug')
    }
    const runtimeNames = await this.hooks.listSkillNames()
    if (runtimeNames.includes(slug)) {
      return failure('SLUG_TAKEN', `skill slug "${slug}" collides with an installed skill`, 'pick another slug (generated slugs start with the mind- prefix to stay collision-free)')
    }
    const composition = mergeSkillComposition(pool)
    const summary = (input.summary !== undefined && input.summary.trim() !== '')
      ? input.summary.trim()
      : `凝练 ${pool.length} 个知识单元（${pool.map(unit => unit.title).join('、')}）的科研方法技能`.slice(0, 400)
    const whenToUse = (input.whenToUse !== undefined && input.whenToUse.trim() !== '')
      ? input.whenToUse.trim()
      : pool.find(unit => unit.whenToUse !== undefined)?.whenToUse ?? `当任务涉及「${title}」相关的方法选择、流程执行或结果审查时`
    const averageConfidence = Math.round((pool.reduce((sum, unit) => sum + unit.confidence, 0) / pool.length) * 100) / 100
    const tags = unionStrings([input.tags, ...pool.map(unit => unit.tags)], 12)
    const domains = unionStrings(pool.map(unit => unit.domains), 6)
    const draft = {
      type: 'skill' as const,
      title,
      summary,
      whenToUse,
      slug,
      steps: composition.steps,
      heuristics: composition.heuristics,
      pitfalls: composition.pitfalls,
      checks: composition.checks,
      composedOf: pool.map(unit => unit.id),
      ...(tags.length > 0 ? { tags } : {}),
      ...(domains.length > 0 ? { domains } : {}),
      ...(input.scope === undefined ? {} : { scope: input.scope }),
      confidence: averageConfidence,
      body: '',
    }
    const created = await this.vault.createUnit(draft, actor, { allowDuplicate: true })
    if (!created.ok) return created
    let status: UnitStatus = created.unit.status
    let rev = created.rev
    let published: { readonly slug: string; readonly path: string; readonly registered: boolean } | undefined
    if (input.autoApprove === true) {
      const approved = await this.vault.reviewUnit(created.unit.id, 'approve', actor, 'synthesize autoApprove')
      if (!approved.ok) return approved
      status = approved.unit.status
      rev = approved.rev
      const sync = await this.hooks.refreshSkills()
      published = { slug, path: this.vault.skillExportPath(slug), registered: sync.active.includes(slug) }
    }
    const sourceUnits = pool.length > 0 ? pool : [created.unit]
    const preview = renderSkillMarkdown({
      title,
      slug,
      summary,
      whenToUse,
      composition,
      units: sourceUnits,
      date: created.unit.updatedAt.slice(0, 10),
    }).markdown
    return {
      ok: true,
      skill: {
        id: created.unit.id,
        slug,
        status,
        title,
        composedOf: pool.map(unit => unit.id),
        confidence: averageConfidence,
      },
      rev,
      preview: clip(preview, 1500),
      warnings,
      ...(published === undefined ? {} : { published }),
    }
  }

  /** Record application feedback and return updated per-unit usage. */
  async apply(input: { readonly unitIds: readonly string[]; readonly outcome?: string; readonly context?: string; readonly note?: string }, actor: string): Promise<MindResult<{
    readonly recorded: ReadonlyArray<{ readonly id: string; readonly outcome: ApplyOutcome }>
    readonly usage: Readonly<Record<string, UsageStat>>
    readonly hints: readonly string[]
  }>> {
    const ids = (input.unitIds ?? []).filter(id => typeof id === 'string' && id.trim() !== '').map(id => id.trim())
    if (ids.length === 0) return failure('INVALID_ARGUMENT', 'unitIds must be a non-empty array')
    if (ids.length > 20) return failure('INVALID_ARGUMENT', 'at most 20 unitIds per mind_apply call')
    const outcome = typeof input.outcome === 'string'
      ? input.outcome
      : 'used'
    if (!(outcome === 'used' || outcome === 'helped' || outcome === 'not-applicable' || outcome === 'harmful')) {
      return failure('INVALID_ARGUMENT', 'outcome must be used | helped | not-applicable | harmful')
    }
    const recordedResult = await this.vault.recordUsage(ids, outcome, actor, input.context, input.note)
    if (!recordedResult.ok) return recordedResult
    const stats = await this.vault.usageStats()
    const usage: Record<string, UsageStat> = {}
    for (const id of ids) usage[id] = stats.get(id) ?? ZERO_USAGE
    const hints: string[] = []
    if (outcome === 'harmful') hints.push('已记录 harmful：该节点会被降权并标记待复核；请用 mind_update 修正或让 reviewer 复核。')
    if (outcome === 'not-applicable') hints.push('已记录 not-applicable：说明适用条件不清，可补充 whenToUse。')
    return { ok: true, recorded: ids.map(id => ({ id, outcome: outcome as ApplyOutcome })), usage, hints }
  }

  /** Overview statistics for the UI and `mind_stats`. */
  async stats(): Promise<MindStats> {
    return await this.vault.stats()
  }

  /** Derived graph projection. */
  async graph(): Promise<ReturnType<MindVault['graph']>> {
    return await this.vault.graph()
  }

  /** List unit summaries for the UI with optional type/status/tag/text filters. */
  async list(filter: ListFilter): Promise<{ readonly units: readonly UnitSummary[]; readonly total: number }> {
    const { units: files } = await this.vault.scan()
    const filtered = files.filter(file => {
      if (filter.type !== undefined && file.unit.type !== filter.type) return false
      if (filter.status !== undefined && file.unit.status !== filter.status) return false
      if (filter.tag !== undefined && !file.unit.tags.some(tag => tag.toLowerCase() === filter.tag?.toLowerCase())) return false
      return true
    })
    const text = (filter.q ?? '').trim()
    if (text === '') {
      return { units: filtered.map(toUnitSummary), total: filtered.length }
    }
    const usage = await this.vault.usageStats()
    const ranked = recallUnits(filtered.map(file => file.unit), usage, {
      query: text,
      statuses: [...UNIT_STATUSES],
      limit: 200,
      expand: false,
    })
    const byId = new Map(filtered.map(file => [file.unit.id, file]))
    const units: UnitSummary[] = []
    for (const hit of ranked.hits) {
      const file = byId.get(hit.unit.id)
      if (file !== undefined) units.push(toUnitSummary(file))
    }
    return { units, total: units.length }
  }

  /** Digest of unreflected learning signals for reflection (docs 13 §12.5). */
  async reflect(input: ReflectInput, fallbackSessionId?: string): Promise<MindResult<ReflectDigest>> {
    const limit = Math.max(1, Math.min(100, input.limit ?? 40))
    let sessions: readonly EpisodeSummary[]
    if (input.all === true) {
      sessions = (await this.episodes.list()).filter(summary => summary.unreflected > 0)
    } else {
      const explicit = input.sessionId?.trim() ?? ''
      if (explicit !== '') {
        const signals = await this.episodes.read(explicit)
        sessions = signals.length === 0 ? [] : [summarizeEpisode(explicit, signals)]
      } else {
        const latest = await this.episodes.latestUnreflected()
        if (latest !== undefined) {
          sessions = [latest]
        } else {
          const fallback = fallbackSessionId?.trim() ?? ''
          const signals = fallback === '' ? [] : await this.episodes.read(fallback)
          sessions = signals.length === 0 ? [] : [summarizeEpisode(fallback, signals)]
        }
      }
    }
    const items: ReflectItem[] = []
    const autoLearned: Array<{ readonly signalId: string; readonly kind: SignalKind; readonly title: string; readonly unitIds: readonly string[] }> = []
    const tasks: string[] = []
    const byKind: Record<string, number> = {}
    let totalSignals = 0
    let totalUnreflected = 0
    for (const session of sessions) {
      totalSignals += session.signals
      totalUnreflected += session.unreflected
      for (const [kind, count] of Object.entries(session.byKind)) byKind[kind] = (byKind[kind] ?? 0) + count
      if (session.task !== '') tasks.push(session.task)
      for (const signal of await this.episodes.read(session.sessionId)) {
        const unitIds = signal.unitIds ?? []
        if (AUTO_LEARNED_KINDS.includes(signal.kind) && unitIds.length > 0) {
          autoLearned.push({ signalId: signal.id, kind: signal.kind, title: signal.title, unitIds })
        }
        if (signal.kind === 'task' || signal.reflected || signal.resolvedBy !== undefined) continue
        items.push({
          id: signal.id,
          kind: signal.kind,
          at: signal.at,
          ...(signal.tool === undefined ? {} : { tool: signal.tool }),
          title: signal.title,
          detail: clip(signal.detail, 400),
          ...(signal.changedKeys === undefined ? {} : { changedKeys: signal.changedKeys }),
          ...(signal.fixedValues === undefined ? {} : { fixedValues: signal.fixedValues }),
          ...(signal.context === undefined ? {} : { context: signal.context }),
          guidance: SIGNAL_GUIDANCE[signal.kind],
        })
      }
    }
    const hints: string[] = []
    if (sessions.length === 0) {
      hints.push('没有待复盘的学习信号。')
    } else {
      hints.push('把可迁移的教训写成 units 并调用 mind_learn(units, signalIds=[...])；autoLearned 里已入库的工具纠错不要重复写，需要时用 mind_update 补充。')
      if (autoLearned.length > 0) hints.push(`大脑已自动入库 ${String(autoLearned.length)} 条程序性经验（candidate）。`)
    }
    return {
      ok: true,
      sessions: sessions.map(session => session.sessionId),
      task: tasks.join(' / '),
      items: items.slice(-limit),
      autoLearned,
      totals: { signals: totalSignals, unreflected: totalUnreflected, byKind: Object.freeze(byKind) },
      hints,
    }
  }

  /**
   * File an observed procedural lesson as a candidate experience (docs 13 §12.4).
   * Repeats of the same tool+error merge into one unit (stronger confidence); a unit the
   * reviewer rejected or deprecated is respected and not resurrected.
   * @param signal - the `tool-correction` or `permission-denied` signal.
   * @returns the unit id and whether this call created it.
   */
  async autoLearn(signal: LearningSignal): Promise<MindResult<{ readonly unitId: string; readonly created: boolean }>> {
    if (!AUTO_LEARNED_KINDS.includes(signal.kind)) return failure('INVALID_ARGUMENT', `only ${AUTO_LEARNED_KINDS.join('/')} signals auto-learn`)
    const tool = signal.tool ?? 'unknown'
    const code = signal.errorCode ?? 'TOOL_FAILED'
    const toolTag = `tool:${tool}`
    const codeTag = `code:${code}`
    const episodeRef: SourceRef = { kind: 'episode', ref: signal.id, title: signal.title }
    const { units: files } = await this.vault.scan()
    const existing = files.find(file => file.unit.type === 'experience'
      && file.unit.tags.includes(toolTag) && file.unit.tags.includes(codeTag)
      && file.unit.author === AUTO_LEARN_ACTOR)
    if (existing !== undefined) {
      if (existing.unit.status === 'rejected' || existing.unit.status === 'deprecated') {
        return { ok: true, unitId: existing.unit.id, created: false }
      }
      const mergedRefs = mergeSourceRefs(existing.unit.sourceRefs, [episodeRef]).slice(-MAX_EPISODE_REFS)
      const anotherFix = (signal.changedKeys ?? []).join(',') !== '' && !(existing.unit.body ?? '').includes((signal.changedKeys ?? []).join(','))
      const body = anotherFix
        ? `${existing.unit.body}\n另一次修法（${signal.at.slice(0, 10)}）：${proceduralChange(signal)}`
        : existing.unit.body
      const merged = await this.vault.updateUnit(existing.unit.id, {
        sourceRefs: mergedRefs,
        confidence: Math.min(0.9, Math.round((existing.unit.confidence + 0.05) * 100) / 100),
        ...(body === existing.unit.body ? {} : { body }),
      }, AUTO_LEARN_ACTOR)
      if (!merged.ok) return merged
      return { ok: true, unitId: merged.unit.id, created: false }
    }
    const created = await this.vault.createUnit(proceduralDraft(signal, [toolTag, codeTag]), AUTO_LEARN_ACTOR)
    if (!created.ok) {
      if (created.error.code === 'DUPLICATE_UNIT' && created.duplicateOf !== undefined) {
        // The agent (or a human) already wrote this lesson: attach the observation instead of duplicating.
        const prior = await this.vault.getUnit(created.duplicateOf.id)
        if (prior !== undefined) {
          const attached = await this.vault.updateUnit(prior.unit.id, { sourceRefs: mergeSourceRefs(prior.unit.sourceRefs, [episodeRef]).slice(-MAX_EPISODE_REFS) }, AUTO_LEARN_ACTOR)
          if (attached.ok) return { ok: true, unitId: attached.unit.id, created: false }
        }
      }
      return created
    }
    return { ok: true, unitId: created.unit.id, created: true }
  }

  /** Turn-start association: units strongly related to a user request (docs 13 §12.6). */
  async associate(queryText: string): Promise<readonly RecallItem[]> {
    const text = queryText.trim().slice(-600)
    if (text === '') return []
    const { units: files } = await this.vault.scan()
    const usage = await this.vault.usageStats()
    return associateUnits(files.map(file => file.unit), usage, text).map(hit => recallItemOf(hit.unit, hit.score, hit.matchedTerms))
  }

  /** One-line digest of the thinking structure for the always-on context block (foundational first). */
  async stateDigest(limit = 5): Promise<string> {
    const { units: files } = await this.vault.scan()
    const active = files.map(file => file.unit).filter(unit => unit.status === 'active' && unit.type !== 'source')
    // Equal confidence keeps creation order: the oldest reviewed knowledge is the foundation.
    const ordered = [...active].sort((left, right) => right.confidence - left.confidence || creationOrder(left.id) - creationOrder(right.id))
    const paradigms = ordered.filter(unit => unit.type === 'paradigm' || unit.type === 'skill').slice(0, Math.ceil(limit / 2))
    const experiences = ordered.filter(unit => unit.type === 'experience' || unit.type === 'concept').slice(0, Math.floor(limit / 2))
    const lines = [...paradigms, ...experiences].slice(0, limit)
      .map(unit => `${unit.id} ${clip(unit.title, 60)}：${clip(unit.summary, 90)}`)
    if (lines.length === 0) return ''
    return `SciBrain 思维结构（active ${String(active.length)} 条，方法建议非证据；完整内容用 mind_recall）：\n- ${lines.join('\n- ')}`
  }

  /** Learning statistics for the overview and `mind_stats`. */
  async learningStats(): Promise<LearningStats> {
    const episodes = await this.episodes.list()
    const usage = await this.vault.usageStats()
    let applied = 0
    let helped = 0
    let harmful = 0
    for (const stat of usage.values()) {
      applied += stat.applied
      helped += stat.helped
      harmful += stat.harmful
    }
    return {
      episodes: episodes.length,
      signals: episodes.reduce((sum, item) => sum + item.signals, 0),
      unreflected: episodes.reduce((sum, item) => sum + item.unreflected, 0),
      autoLearned: episodes.reduce((sum, item) => sum + item.autoLearned, 0),
      applied,
      helped,
      harmful,
    }
  }
}

/** Human-readable "what had to change" for a procedural lesson; claims only what the signal shows. */
function proceduralChange(signal: LearningSignal): string {
  const changed = signal.changedKeys
  if (changed === undefined) return '调整参数后重新调用'
  if (changed.length === 0) return '保持参数原样重新调用'
  return changed.map(path => {
    const value = signal.fixedValues?.[path]
    return value === undefined ? `去掉 ${path}` : `${path}=${value}`
  }).join('、')
}

/** Build the experience unit for an observed tool correction or permission denial. */
function proceduralDraft(signal: LearningSignal, tags: readonly string[]): UnitDraft {
  const tool = signal.tool ?? 'unknown'
  const code = signal.errorCode ?? 'TOOL_FAILED'
  const reason = clip(signal.detail.split('\n')[0] ?? '', 140)
  const changed = signal.changedKeys ?? []
  const change = proceduralChange(signal)
  const invalid = code.startsWith('INVALID_') ? invalidArgument(signal.detail) : undefined
  const common = {
    type: 'experience' as const,
    tags: [...AUTO_TAGS, ...tags],
    sourceRefs: [{ kind: 'episode' as const, ref: signal.id, title: signal.title }],
    scope: 'global' as const,
    confidence: 0.6,
  }
  const lines = [
    signal.args === undefined ? undefined : `失败调用参数：${JSON.stringify(signal.args)}`,
    signal.fixArgs === undefined ? undefined : `成功调用参数：${JSON.stringify(signal.fixArgs)}`,
    changed.length === 0 ? undefined : `实际改动：${change}`,
  ].filter((line): line is string => line !== undefined)
  const body = lines.join('\n')
  if (signal.kind === 'permission-denied') {
    const subagent = signal.context?.scope
    if (subagent !== undefined) {
      return {
        ...common,
        title: `${tool}：子智能体「${subagent}」无权调用`,
        summary: `委派的子智能体「${subagent}」工具白名单里没有 ${tool}（${code}：${reason}）；需要这一步时由主智能体自己调用，或改派带该工具的专家，不要在子智能体里重试。`,
        whenToUse: `给「${subagent}」派单之前`,
        category: 'rule',
        checks: [`「${subagent}」的工具白名单包含 ${tool}，否则这一步留给主智能体`],
        body,
      }
    }
    return {
      ...common,
      title: `${tool}：当前专家无权调用`,
      summary: `当前 preset 不能直接调用 ${tool}（${code}：${reason}）；按提示委派给有权限的专家，或改用允许的工具。`,
      whenToUse: `准备调用 ${tool} 之前`,
      category: 'rule',
      checks: ['委派目标专家具备该工具权限'],
      body,
    }
  }
  const missing = code.match(/^MISSING_(.+)$/u)?.[1]
  if (missing !== undefined) {
    // The required name comes from the message (exact casing); any other changed
    // path is an extra the retry also made, not a required parameter.
    const required = missingProperty(signal.detail) ?? missing.toLowerCase()
    const extras = changed.filter(path => path !== required)
    const extraNote = extras.length === 0 ? '' : `；同时改动 ${extras.join('、')}`
    return {
      ...common,
      title: `${tool}：必填参数 ${required} 不能省略`,
      summary: `调用 ${tool} 时漏了必填参数 ${required}（${reason}）；补上后成功${extraNote}。`,
      whenToUse: `每次调用 ${tool} 之前`,
      category: 'correction',
      checks: ['请求里带有全部必填参数'],
      body,
    }
  }
  if (invalid !== undefined) {
    return {
      ...common,
      title: `${tool}：参数 ${invalid.path} 不合法（${invalid.constraint}）`,
      summary: `调用 ${tool} 时参数 ${invalid.path} 未通过校验（${reason}）；${change}后成功。`,
      whenToUse: `每次调用 ${tool} 之前`,
      category: 'correction',
      checks: [`${invalid.path} ${invalid.constraint}`],
      body,
    }
  }
  return {
    ...common,
    title: changed.length === 0 ? `${tool}：${code} 后${signal.changedKeys === undefined ? '' : '原样'}重试即成功` : `${tool}：遇到 ${code} 时调整 ${changed.join('、')}`,
    summary: `调用 ${tool} 报 ${code}（${reason}）；${change}后成功。`,
    whenToUse: `调用 ${tool} 且返回 ${code} 时`,
    category: 'correction',
    checks: ['再次调用返回 ok:true'],
    body,
  }
}
