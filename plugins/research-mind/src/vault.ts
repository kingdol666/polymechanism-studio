/** Markdown vault: the human-editable source of truth for SciBrain units.
 *
 * Every unit lives in `vault/<type-dir>/<ID>.md` with YAML-compatible
 * frontmatter and a free Markdown body. Reads always scan the directory so a
 * hand-edited file is picked up without any migration step; writes are atomic
 * and serialized per vault instance, and every mutation appends to the audit
 * log. No state is cached in memory.
 */

import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rm, writeFile, appendFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { replaceFile } from './atomic.ts'
import { parseDocument, serializeDocument } from './frontmatter.ts'
import { normalizeSlug } from './synthesize.ts'
import { similarity } from './search.ts'
import {
  APPLY_OUTCOMES, EXPERIENCE_CATEGORIES, RELATION_KINDS, SOURCE_KINDS, UNIT_STATUSES, UNIT_TYPES,
  type ApplyOutcome, type ExperienceCategory, type GraphEdge, type GraphNode, type HistoryEntry, type MindError,
  type MindGraph, type MindStats, type MindUnit, type MindUnitFile, type MindResult, type Relation, type RelationKind,
  type ReviewAction, type ReviewRecord, type SourceRef, type UnitDraft, type UnitPatch, type UnitStatus, type UnitSummary,
  type UnitType, type UsageEvent, type UsageStat,
} from './types.ts'

const TYPE_DIRS: Readonly<Record<UnitType, string>> = Object.freeze({
  source: 'sources',
  paradigm: 'paradigms',
  experience: 'experiences',
  concept: 'concepts',
  skill: 'skills',
})

const TYPE_PREFIX: Readonly<Record<UnitType, string>> = Object.freeze({
  source: 'SR',
  paradigm: 'PD',
  experience: 'EX',
  concept: 'CN',
  skill: 'SK',
})

/** Unit id grammar: `<PREFIX>-<ordinal>-<4..8 lowercase hex>` (e.g. `PD-1-7f2a`). */
export const UNIT_ID_PATTERN = /^(?:SR|PD|EX|CN|SK)-[0-9]+-[a-z0-9]{4,8}$/u

const DUPLICATE_THRESHOLD = 0.55
const SIMILAR_THRESHOLD = 0.3

function failure(code: string, message: string, hint?: string): { readonly ok: false; readonly error: MindError } {
  return hint === undefined
    ? { ok: false, error: { code, message } }
    : { ok: false, error: { code, message, hint } }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function asNullableString(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim() : undefined
}

function asStringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.filter((entry): entry is string => typeof entry === 'string').map(entry => entry.trim()).filter(entry => entry !== '')
}

function asConfidence(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  return Math.max(0, Math.min(1, value))
}

function isUnitType(value: unknown): value is UnitType {
  return typeof value === 'string' && (UNIT_TYPES as readonly string[]).includes(value)
}

function isUnitStatus(value: unknown): value is UnitStatus {
  return typeof value === 'string' && (UNIT_STATUSES as readonly string[]).includes(value)
}

function isRelationKind(value: unknown): value is RelationKind {
  return typeof value === 'string' && (RELATION_KINDS as readonly string[]).includes(value)
}

function isUnitId(value: unknown): value is string {
  return typeof value === 'string' && UNIT_ID_PATTERN.test(value)
}

function readSourceRefs(value: unknown): SourceRef[] | undefined {
  if (!Array.isArray(value)) return undefined
  const refs: SourceRef[] = []
  for (const entry of value) {
    if (!isRecord(entry)) continue
    const kind = asString(entry.kind) ?? 'other'
    const ref = asString(entry.ref)
    if (ref === undefined) continue
    const title = asString(entry.title)
    const locator = asString(entry.locator)
    refs.push({
      kind,
      ref,
      ...(title === undefined ? {} : { title }),
      ...(locator === undefined ? {} : { locator }),
    })
  }
  return refs
}

function readRelations(value: unknown): Relation[] | undefined {
  if (!Array.isArray(value)) return undefined
  const relations: Relation[] = []
  for (const entry of value) {
    if (!isRecord(entry)) continue
    const to = asString(entry.to)
    const relation = isRelationKind(entry.relation) ? entry.relation : 'related'
    if (to === undefined || !isUnitId(to)) continue
    relations.push({ to, relation })
  }
  return relations
}

function asScope(value: unknown): string {
  const scope = typeof value === 'string' && value.trim() !== '' ? value.trim() : 'global'
  return scope.slice(0, 120)
}

/**
 * Resolve the SciBrain data root.
 * @param config - optional explicit data dir / home override.
 * @returns absolute path to `<DSH_HOME>/research-mind`.
 */
export function resolveMindDataRoot(config: { readonly homeDir?: string; readonly dataDir?: string } = {}): string {
  const dataDir = asString(config.dataDir)
  if (dataDir !== undefined) return resolve(dataDir)
  const home = asString(config.homeDir) ?? asString(process.env.DSH_HOME) ?? join(homedir(), '.pmstudio')
  return join(resolve(home), 'research-mind')
}

/** Validate and normalize one raw unit draft (from a tool or route body). */
export function normalizeUnitDraft(raw: unknown): MindResult<{ readonly draft: UnitDraft }> {
  if (!isRecord(raw)) return failure('INVALID_ARGUMENT', 'unit must be an object')
  const type = raw.type
  if (!isUnitType(type)) return failure('INVALID_ARGUMENT', `unit.type must be one of ${UNIT_TYPES.join('/')}`)
  const title = asString(raw.title)
  if (title === undefined || title.length > 200) return failure('INVALID_ARGUMENT', 'unit.title is required and must be <= 200 chars')
  const summary = asString(raw.summary)
  if (summary === undefined || summary.length > 4000) return failure('INVALID_ARGUMENT', 'unit.summary is required and must be <= 4000 chars')
  const lists: Record<string, string[] | undefined> = {}
  for (const key of ['steps', 'heuristics', 'pitfalls', 'checks', 'conditions', 'keyPoints', 'tags', 'domains', 'derivedFrom', 'composedOf'] as const) {
    if (raw[key] !== undefined && !Array.isArray(raw[key])) return failure('INVALID_ARGUMENT', `unit.${key} must be an array of strings`)
    lists[key] = asStringList(raw[key])
  }
  const categoryRaw = raw.category
  let category: ExperienceCategory | undefined
  if (categoryRaw !== undefined) {
    if (typeof categoryRaw !== 'string' || !(EXPERIENCE_CATEGORIES as readonly string[]).includes(categoryRaw)) {
      return failure('INVALID_ARGUMENT', `unit.category must be one of ${EXPERIENCE_CATEGORIES.join('/')}`)
    }
    category = categoryRaw as ExperienceCategory
  }
  const scope = raw.scope === undefined ? undefined : asString(raw.scope)
  const whenToUse = asNullableString(raw.whenToUse)
  const body = asNullableString(raw.body) ?? ''
  const sourceRefs = readSourceRefs(raw.sourceRefs)
  if (raw.sourceRefs !== undefined && sourceRefs === undefined) return failure('INVALID_ARGUMENT', 'unit.sourceRefs must be an array')
  const related = readRelations(raw.related)
  if (raw.related !== undefined && related === undefined) return failure('INVALID_ARGUMENT', 'unit.related must be an array')
  let slug: string | undefined
  if (raw.slug !== undefined) {
    slug = normalizeSlug(typeof raw.slug === 'string' ? raw.slug : '')
    if (slug === undefined) return failure('INVALID_ARGUMENT', 'unit.slug must be kebab-case (3-48 chars, a-z0-9-)')
  }
  if (type === 'skill' && slug === undefined) return failure('INVALID_ARGUMENT', 'skill units require a kebab-case slug')
  const confidence = asConfidence(raw.confidence)
  const draft: UnitDraft = {
    type,
    title,
    summary,
    ...(category !== undefined ? { category } : type === 'experience' ? { category: 'heuristic' as const } : {}),
    ...(confidence !== undefined ? { confidence } : {}),
    ...(lists.tags !== undefined ? { tags: lists.tags } : {}),
    ...(lists.domains !== undefined ? { domains: lists.domains } : {}),
    ...(scope !== undefined ? { scope } : {}),
    ...(whenToUse !== undefined ? { whenToUse } : {}),
    ...(lists.steps !== undefined ? { steps: lists.steps } : {}),
    ...(lists.heuristics !== undefined ? { heuristics: lists.heuristics } : {}),
    ...(lists.pitfalls !== undefined ? { pitfalls: lists.pitfalls } : {}),
    ...(lists.checks !== undefined ? { checks: lists.checks } : {}),
    ...(lists.conditions !== undefined ? { conditions: lists.conditions } : {}),
    ...(lists.keyPoints !== undefined ? { keyPoints: lists.keyPoints } : {}),
    ...(sourceRefs !== undefined ? { sourceRefs } : {}),
    ...(lists.derivedFrom !== undefined ? { derivedFrom: lists.derivedFrom.filter(isUnitId) } : {}),
    ...(related !== undefined ? { related } : {}),
    ...(lists.composedOf !== undefined ? { composedOf: lists.composedOf.filter(isUnitId) } : {}),
    ...(slug !== undefined ? { slug } : {}),
    body,
  }
  return { ok: true, draft }
}

/**
 * Validate a raw patch object (tool/route payload) into a typed UnitPatch.
 * Status/id/type are rejected: status moves only through the review state machine.
 */
export function normalizeUnitPatch(raw: unknown): MindResult<{ readonly patch: UnitPatch }> {
  if (!isRecord(raw)) return failure('INVALID_ARGUMENT', 'patch must be an object')
  for (const forbidden of ['id', 'type', 'status', 'author', 'createdAt', 'updatedAt', 'review', 'supersededBy'] as const) {
    if (raw[forbidden] !== undefined) {
      return failure('INVALID_ARGUMENT', `patch.${forbidden} is not editable here`, forbidden === 'status' ? 'use mind_review to change status' : 'id/type/audit fields are immutable')
    }
  }
  const allowed = new Set(['title', 'summary', 'confidence', 'tags', 'domains', 'scope', 'whenToUse', 'category', 'steps', 'heuristics', 'pitfalls', 'checks', 'conditions', 'keyPoints', 'sourceRefs', 'derivedFrom', 'related', 'composedOf', 'slug', 'body'])
  const unknown = Object.keys(raw).filter(key => !allowed.has(key))
  if (unknown.length > 0) return failure('INVALID_ARGUMENT', `unknown patch fields: ${unknown.join(', ')}`)
  const stringFields = ['title', 'summary', 'whenToUse', 'scope', 'body', 'slug'] as const
  for (const field of stringFields) {
    if (raw[field] !== undefined && typeof raw[field] !== 'string') return failure('INVALID_ARGUMENT', `patch.${field} must be a string`)
  }
  if (raw.confidence !== undefined && asConfidence(raw.confidence) === undefined) return failure('INVALID_ARGUMENT', 'patch.confidence must be a number in [0,1]')
  if (raw.category !== undefined && (typeof raw.category !== 'string' || !(EXPERIENCE_CATEGORIES as readonly string[]).includes(raw.category))) {
    return failure('INVALID_ARGUMENT', `patch.category must be one of ${EXPERIENCE_CATEGORIES.join('/')}`)
  }
  const lists: Partial<Record<'tags' | 'domains' | 'steps' | 'heuristics' | 'pitfalls' | 'checks' | 'conditions' | 'keyPoints' | 'derivedFrom' | 'composedOf', readonly string[]>> = {}
  for (const field of ['tags', 'domains', 'steps', 'heuristics', 'pitfalls', 'checks', 'conditions', 'keyPoints', 'derivedFrom', 'composedOf'] as const) {
    if (raw[field] === undefined) continue
    if (!Array.isArray(raw[field])) return failure('INVALID_ARGUMENT', `patch.${field} must be an array of strings`)
    lists[field] = asStringList(raw[field]) ?? []
  }
  let sourceRefs: SourceRef[] | undefined
  if (raw.sourceRefs !== undefined) {
    if (!Array.isArray(raw.sourceRefs)) return failure('INVALID_ARGUMENT', 'patch.sourceRefs must be an array')
    sourceRefs = readSourceRefs(raw.sourceRefs) ?? []
  }
  let related: Relation[] | undefined
  if (raw.related !== undefined) {
    if (!Array.isArray(raw.related)) return failure('INVALID_ARGUMENT', 'patch.related must be an array')
    related = readRelations(raw.related) ?? []
  }
  const patch: UnitPatch = {
    ...(typeof raw.title === 'string' ? { title: raw.title } : {}),
    ...(typeof raw.summary === 'string' ? { summary: raw.summary } : {}),
    ...(raw.confidence !== undefined ? { confidence: asConfidence(raw.confidence) as number } : {}),
    ...(lists.tags !== undefined ? { tags: lists.tags } : {}),
    ...(lists.domains !== undefined ? { domains: lists.domains } : {}),
    ...(typeof raw.scope === 'string' ? { scope: raw.scope } : {}),
    ...(typeof raw.whenToUse === 'string' ? { whenToUse: raw.whenToUse } : {}),
    ...(typeof raw.category === 'string' ? { category: raw.category as ExperienceCategory } : {}),
    ...(lists.steps !== undefined ? { steps: lists.steps } : {}),
    ...(lists.heuristics !== undefined ? { heuristics: lists.heuristics } : {}),
    ...(lists.pitfalls !== undefined ? { pitfalls: lists.pitfalls } : {}),
    ...(lists.checks !== undefined ? { checks: lists.checks } : {}),
    ...(lists.conditions !== undefined ? { conditions: lists.conditions } : {}),
    ...(lists.keyPoints !== undefined ? { keyPoints: lists.keyPoints } : {}),
    ...(sourceRefs !== undefined ? { sourceRefs } : {}),
    ...(lists.derivedFrom !== undefined ? { derivedFrom: lists.derivedFrom } : {}),
    ...(related !== undefined ? { related } : {}),
    ...(lists.composedOf !== undefined ? { composedOf: lists.composedOf } : {}),
    ...(typeof raw.slug === 'string' ? { slug: raw.slug } : {}),
    ...(typeof raw.body === 'string' ? { body: raw.body } : {}),
  }
  return { ok: true, patch }
}

function unitFromRecord(kind: UnitType, stem: string, data: Readonly<Record<string, unknown>>, body: string): { readonly unit?: MindUnit; readonly warning?: string } {
  if (!isUnitId(stem) || !stem.startsWith(`${TYPE_PREFIX[kind]}-`)) return { warning: `${stem}: filename is not a valid ${kind} id` }
  if (data.id !== undefined && data.id !== stem) return { warning: `${stem}: frontmatter id does not match filename; skipped` }
  if (data.type !== undefined && data.type !== kind) return { warning: `${stem}: frontmatter type does not match folder; skipped` }
  const title = asString(data.title)
  const summary = asString(data.summary)
  if (title === undefined || summary === undefined) return { warning: `${stem}: missing title or summary; skipped` }
  const status: UnitStatus = isUnitStatus(data.status) ? data.status : 'candidate'
  const category = typeof data.category === 'string' && (EXPERIENCE_CATEGORIES as readonly string[]).includes(data.category)
    ? data.category as ExperienceCategory
    : undefined
  const whenToUse = asNullableString(data.whenToUse)
  const slug = typeof data.slug === 'string' ? data.slug : undefined
  const reviewRaw = isRecord(data.review) ? data.review : undefined
  let review: ReviewRecord | undefined
  if (reviewRaw !== undefined) {
    const by = asString(reviewRaw.by)
    const at = asString(reviewRaw.at)
    const action = reviewRaw.action
    if (by !== undefined && at !== undefined && typeof action === 'string' && ['approve', 'reject', 'deprecate', 'reopen', 'supersede'].includes(action)) {
      const note = asNullableString(reviewRaw.note)
      review = { by, at, action: action as ReviewAction, ...(note !== undefined ? { note } : {}) }
    }
  }
  const steps = asStringList(data.steps)
  const heuristics = asStringList(data.heuristics)
  const pitfalls = asStringList(data.pitfalls)
  const checks = asStringList(data.checks)
  const conditions = asStringList(data.conditions)
  const keyPoints = asStringList(data.keyPoints)
  const sourceRefs = readSourceRefs(data.sourceRefs)
  const derivedFrom = asStringList(data.derivedFrom)?.filter(isUnitId)
  const related = readRelations(data.related)
  const composedOf = asStringList(data.composedOf)?.filter(isUnitId)
  const supersededBy = asString(data.supersededBy)
  const unit: MindUnit = {
    id: stem,
    type: kind,
    title,
    summary,
    status,
    confidence: asConfidence(data.confidence) ?? (kind === 'source' ? 1 : 0.5),
    tags: asStringList(data.tags) ?? [],
    domains: asStringList(data.domains) ?? [],
    scope: asScope(data.scope),
    ...(whenToUse !== undefined && whenToUse !== '' ? { whenToUse } : {}),
    ...(category !== undefined ? { category } : {}),
    ...(steps !== undefined && steps.length > 0 ? { steps } : {}),
    ...(heuristics !== undefined && heuristics.length > 0 ? { heuristics } : {}),
    ...(pitfalls !== undefined && pitfalls.length > 0 ? { pitfalls } : {}),
    ...(checks !== undefined && checks.length > 0 ? { checks } : {}),
    ...(conditions !== undefined && conditions.length > 0 ? { conditions } : {}),
    ...(keyPoints !== undefined && keyPoints.length > 0 ? { keyPoints } : {}),
    ...(sourceRefs !== undefined && sourceRefs.length > 0 ? { sourceRefs } : {}),
    ...(derivedFrom !== undefined && derivedFrom.length > 0 ? { derivedFrom } : {}),
    ...(related !== undefined && related.length > 0 ? { related } : {}),
    ...(composedOf !== undefined && composedOf.length > 0 ? { composedOf } : {}),
    ...(slug !== undefined && slug !== '' ? { slug } : {}),
    ...(supersededBy !== undefined ? { supersededBy } : {}),
    ...(review !== undefined ? { review } : {}),
    author: asString(data.author) ?? 'unknown',
    createdAt: asString(data.createdAt) ?? '1970-01-01T00:00:00.000Z',
    updatedAt: asString(data.updatedAt) ?? '1970-01-01T00:00:00.000Z',
    body,
  }
  return { unit }
}

function serializeUnit(unit: MindUnit): string {
  const fields: Array<readonly [string, unknown]> = [
    ['id', unit.id],
    ['type', unit.type],
    ['title', unit.title],
    ['summary', unit.summary],
    ['status', unit.status],
    ['confidence', unit.confidence],
    ['tags', unit.tags],
    ['domains', unit.domains],
    ['scope', unit.scope],
    ['whenToUse', unit.whenToUse],
    ['category', unit.category],
    ['steps', unit.steps],
    ['heuristics', unit.heuristics],
    ['pitfalls', unit.pitfalls],
    ['checks', unit.checks],
    ['conditions', unit.conditions],
    ['keyPoints', unit.keyPoints],
    ['sourceRefs', unit.sourceRefs],
    ['derivedFrom', unit.derivedFrom],
    ['related', unit.related],
    ['composedOf', unit.composedOf],
    ['slug', unit.slug],
    ['supersededBy', unit.supersededBy],
    ['review', unit.review],
    ['author', unit.author],
    ['createdAt', unit.createdAt],
    ['updatedAt', unit.updatedAt],
  ]
  return serializeDocument(fields, unit.body)
}

function revOf(content: string): string {
  return createHash('sha256').update(content).digest('hex').slice(0, 16)
}

function summaryOf(file: MindUnitFile): UnitSummary {
  const unit = file.unit
  return {
    id: unit.id,
    type: unit.type,
    title: unit.title,
    summary: unit.summary,
    status: unit.status,
    confidence: unit.confidence,
    tags: unit.tags,
    domains: unit.domains,
    scope: unit.scope,
    ...(unit.whenToUse !== undefined ? { whenToUse: unit.whenToUse } : {}),
    ...(unit.category !== undefined ? { category: unit.category } : {}),
    ...(unit.slug !== undefined ? { slug: unit.slug } : {}),
    ...(unit.steps !== undefined && unit.steps.length > 0 ? { steps: unit.steps } : {}),
    updatedAt: unit.updatedAt,
    rev: file.rev,
  }
}

/** Convert a unit file into its compact list projection. */
export function toUnitSummary(file: MindUnitFile): UnitSummary {
  return summaryOf(file)
}

/** The vault: all disk I/O for SciBrain units, usage and audit logs. */
export class MindVault {
  /** Root directory (`<DSH_HOME>/research-mind`). */
  readonly root: string
  /** Unit directory (`<root>/vault`). */
  readonly vaultDir: string
  /** Exported SKILL.md directory (`<root>/exports/skills`). */
  readonly exportsDir: string
  /** Audit log (`<root>/history.jsonl`). */
  readonly historyPath: string
  /** Usage feedback log (`<root>/usage.jsonl`). */
  readonly usagePath: string
  private queue: Promise<unknown> = Promise.resolve()

  constructor(root: string) {
    this.root = resolve(root)
    this.vaultDir = join(this.root, 'vault')
    this.exportsDir = join(this.root, 'exports', 'skills')
    this.historyPath = join(this.root, 'history.jsonl')
    this.usagePath = join(this.root, 'usage.jsonl')
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task)
    this.queue = run.then(() => undefined, () => undefined)
    return run
  }

  private unitPath(type: UnitType, id: string): string {
    return join(this.vaultDir, TYPE_DIRS[type], `${id}.md`)
  }

  private async writeAtomic(path: string, content: string): Promise<void> {
    await mkdir(dirname(path), { recursive: true })
    const temp = join(dirname(path), `.${basename(path)}.${process.pid}.${randomUUID()}.tmp`)
    await writeFile(temp, content, 'utf8')
    await replaceFile(temp, path)
  }

  private async appendJsonLine(path: string, value: unknown): Promise<void> {
    await mkdir(dirname(path), { recursive: true })
    await appendFile(path, `${JSON.stringify(value)}\n`, 'utf8')
  }

  /**
   * Scan every vault file. Never throws for a malformed unit: it is reported in `warnings`.
   * @returns parsed units (newest first) plus warnings.
   */
  async scan(): Promise<{ readonly units: readonly MindUnitFile[]; readonly warnings: readonly string[] }> {
    const files: MindUnitFile[] = []
    const warnings: string[] = []
    for (const type of UNIT_TYPES) {
      const dir = join(this.vaultDir, TYPE_DIRS[type])
      let names: string[] = []
      try {
        names = await readdir(dir)
      } catch {
        continue
      }
      for (const name of names) {
        if (!name.endsWith('.md')) continue
        const stem = name.slice(0, -3)
        const path = join(dir, name)
        try {
          const raw = await readFile(path, 'utf8')
          const doc = parseDocument(raw)
          if (doc === undefined) {
            warnings.push(`${name}: missing frontmatter; skipped`)
            continue
          }
          for (const warning of doc.warnings) warnings.push(`${name}: ${warning}`)
          const parsed = unitFromRecord(type, stem, doc.data, doc.body)
          if (parsed.unit === undefined) {
            warnings.push(parsed.warning ?? `${name}: invalid unit; skipped`)
            continue
          }
          files.push({ unit: parsed.unit, rev: revOf(raw), path })
        } catch (cause) {
          warnings.push(`${name}: unreadable (${cause instanceof Error ? cause.message : String(cause)})`)
        }
      }
    }
    files.sort((left, right) => right.unit.updatedAt.localeCompare(left.unit.updatedAt) || left.unit.id.localeCompare(right.unit.id))
    return { units: files, warnings }
  }

  /** Read one unit by id (validated before touching the filesystem). */
  async getUnit(id: string): Promise<MindUnitFile | undefined> {
    if (!isUnitId(id)) return undefined
    const { units } = await this.scan()
    return units.find(file => file.unit.id === id)
  }

  private allocateId(type: UnitType, existing: readonly MindUnitFile[]): string {
    const prefix = `${TYPE_PREFIX[type]}-`
    let max = 0
    for (const file of existing) {
      if (!file.unit.id.startsWith(prefix)) continue
      const seq = Number(file.unit.id.slice(prefix.length).split('-')[0])
      if (Number.isFinite(seq) && seq > max) max = seq
    }
    return `${prefix}${max + 1}-${randomBytes(2).toString('hex')}`
  }

  /**
   * Find existing units of the same type whose title+summary overlap the candidate.
   * @returns up to three candidates with similarity >= 0.3, best first.
   */
  async findSimilar(type: UnitType, title: string, summary: string): Promise<Array<{ readonly id: string; readonly title: string; readonly score: number }>> {
    const { units } = await this.scan()
    const text = `${title} ${summary}`
    const results = units
      .filter(file => file.unit.type === type)
      .map(file => ({ id: file.unit.id, title: file.unit.title, score: Math.round(similarity(text, `${file.unit.title} ${file.unit.summary}`) * 100) / 100 }))
      .filter(item => item.score >= SIMILAR_THRESHOLD)
      .sort((left, right) => right.score - left.score)
      .slice(0, 3)
    return results
  }

  /**
   * Create one unit (candidate by default; sources start active). Insertion is deduplicated
   * against same-type units unless `allowDuplicate` is set. `initialStatus` is reserved for
   * prior-knowledge seeds, which enter as reviewed `active` units.
   */
  async createUnit(draft: UnitDraft, actor: string, options: { readonly allowDuplicate?: boolean; readonly initialStatus?: UnitStatus } = {}): Promise<
    MindResult<{ readonly unit: MindUnit; readonly rev: string }> & { readonly duplicateOf?: { readonly id: string; readonly title: string; readonly score: number } }
  > {
    return await this.enqueue(() => this.createUnitUnlocked(draft, actor, options))
  }

  private async createUnitUnlocked(draft: UnitDraft, actor: string, options: { readonly allowDuplicate?: boolean; readonly initialStatus?: UnitStatus } = {}): Promise<
    MindResult<{ readonly unit: MindUnit; readonly rev: string }> & { readonly duplicateOf?: { readonly id: string; readonly title: string; readonly score: number } }
  > {
    {
      const { units: existing } = await this.scan()
      if (options.allowDuplicate !== true) {
        const candidateText = `${draft.title} ${draft.summary}`
        const normalizedTitle = draft.title.trim().toLowerCase()
        for (const file of existing) {
          if (file.unit.type !== draft.type) continue
          const score = file.unit.title.trim().toLowerCase() === normalizedTitle
            ? 1
            : similarity(candidateText, `${file.unit.title} ${file.unit.summary}`)
          if (score >= DUPLICATE_THRESHOLD) {
            return {
              ok: false as const,
              error: { code: 'DUPLICATE_UNIT', message: `similar ${draft.type} already exists: ${file.unit.title}`, hint: 'update the existing unit or pass allowDuplicate=true' },
              duplicateOf: { id: file.unit.id, title: file.unit.title, score: Math.round(score * 100) / 100 },
            }
          }
        }
      }
      if (draft.type === 'skill') {
        const slug = draft.slug
        if (slug === undefined || normalizeSlug(slug) === undefined) return failure('INVALID_ARGUMENT', 'skill units require a valid slug')
        const clash = existing.find(file => file.unit.type === 'skill' && file.unit.slug === slug && file.unit.status !== 'rejected')
        if (clash !== undefined) return failure('SLUG_TAKEN', `skill slug "${slug}" already used by ${clash.unit.id}`, 'pick another slug or update the existing skill')
      }
      const now = new Date().toISOString()
      const id = this.allocateId(draft.type, existing)
      const unit: MindUnit = {
        id,
        type: draft.type,
        title: draft.title.trim(),
        summary: draft.summary.trim(),
        status: options.initialStatus !== undefined && isUnitStatus(options.initialStatus) ? options.initialStatus : draft.type === 'source' ? 'active' : 'candidate',
        confidence: draft.confidence ?? (draft.type === 'source' ? 1 : 0.5),
        tags: draft.tags ?? [],
        domains: draft.domains ?? [],
        scope: asScope(draft.scope),
        ...(draft.whenToUse !== undefined && draft.whenToUse !== '' ? { whenToUse: draft.whenToUse } : {}),
        ...(draft.category !== undefined ? { category: draft.category } : {}),
        ...(draft.steps !== undefined && draft.steps.length > 0 ? { steps: draft.steps } : {}),
        ...(draft.heuristics !== undefined && draft.heuristics.length > 0 ? { heuristics: draft.heuristics } : {}),
        ...(draft.pitfalls !== undefined && draft.pitfalls.length > 0 ? { pitfalls: draft.pitfalls } : {}),
        ...(draft.checks !== undefined && draft.checks.length > 0 ? { checks: draft.checks } : {}),
        ...(draft.conditions !== undefined && draft.conditions.length > 0 ? { conditions: draft.conditions } : {}),
        ...(draft.keyPoints !== undefined && draft.keyPoints.length > 0 ? { keyPoints: draft.keyPoints } : {}),
        ...(draft.sourceRefs !== undefined && draft.sourceRefs.length > 0 ? { sourceRefs: draft.sourceRefs } : {}),
        ...(draft.derivedFrom !== undefined && draft.derivedFrom.length > 0 ? { derivedFrom: draft.derivedFrom } : {}),
        ...(draft.related !== undefined && draft.related.length > 0 ? { related: draft.related } : {}),
        ...(draft.composedOf !== undefined && draft.composedOf.length > 0 ? { composedOf: draft.composedOf } : {}),
        ...(draft.slug !== undefined ? { slug: draft.slug } : {}),
        author: actor,
        createdAt: now,
        updatedAt: now,
        body: draft.body ?? '',
      }
      const content = serializeUnit(unit)
      await this.writeAtomic(this.unitPath(unit.type, unit.id), content)
      await this.appendJsonLine(this.historyPath, {
        at: now, actor, action: 'create', unitId: unit.id, detail: { type: unit.type, title: unit.title },
      } satisfies HistoryEntry)
      return { ok: true as const, unit, rev: revOf(content) }
    }
  }

  /**
   * Patch an existing unit. `expectedRev` enables optimistic concurrency for human UI edits.
   * Status, id, type and authorship are immutable here (status changes go through `reviewUnit`).
   */
  async updateUnit(id: string, patch: UnitPatch, actor: string, expectedRev?: string): Promise<
    MindResult<{ readonly unit: MindUnit; readonly rev: string }> & { readonly currentRev?: string; readonly currentUnit?: MindUnitFile }
  > {
    return await this.enqueue(async () => {
      const current = await this.getUnit(id)
      if (current === undefined) return failure('NOT_FOUND', `unit not found: ${id}`)
      if (expectedRev !== undefined && expectedRev !== current.rev) {
        return { ...failure('REVISION_CONFLICT', 'unit was modified by someone else', 'reload the unit and re-apply your edit'), currentRev: current.rev, currentUnit: current }
      }
      const unit = current.unit
      const nextTitle = patch.title === undefined ? unit.title : asString(patch.title)
      const nextSummary = patch.summary === undefined ? unit.summary : asString(patch.summary)
      if (nextTitle === undefined || nextTitle.length > 200) return failure('INVALID_ARGUMENT', 'title must be 1-200 chars')
      if (nextSummary === undefined || nextSummary.length > 4000) return failure('INVALID_ARGUMENT', 'summary must be 1-4000 chars')
      let nextSlug = unit.slug
      if (patch.slug !== undefined) {
        nextSlug = normalizeSlug(patch.slug)
        if (nextSlug === undefined) return failure('INVALID_ARGUMENT', 'slug must be kebab-case (3-48 chars, a-z0-9-)')
        if (unit.type === 'skill') {
          const { units } = await this.scan()
          const clash = units.find(file => file.unit.type === 'skill' && file.unit.id !== id && file.unit.slug === nextSlug && file.unit.status !== 'rejected')
          if (clash !== undefined) return failure('SLUG_TAKEN', `skill slug "${nextSlug}" already used by ${clash.unit.id}`)
        }
      }
      if (patch.confidence !== undefined && asConfidence(patch.confidence) === undefined) return failure('INVALID_ARGUMENT', 'confidence must be a number in [0,1]')
      if (patch.category !== undefined && !(EXPERIENCE_CATEGORIES as readonly string[]).includes(patch.category)) {
        return failure('INVALID_ARGUMENT', `category must be one of ${EXPERIENCE_CATEGORIES.join('/')}`)
      }
      const now = new Date().toISOString()
      const next: MindUnit = {
        ...unit,
        title: nextTitle,
        summary: nextSummary,
        ...(patch.confidence === undefined ? {} : { confidence: asConfidence(patch.confidence) ?? unit.confidence }),
        ...(patch.tags !== undefined ? { tags: patch.tags.map(tag => tag.trim()).filter(tag => tag !== '') } : {}),
        ...(patch.domains !== undefined ? { domains: patch.domains.map(domain => domain.trim()).filter(domain => domain !== '') } : {}),
        ...(patch.scope !== undefined ? { scope: asScope(patch.scope) } : {}),
        ...(patch.whenToUse !== undefined ? { whenToUse: patch.whenToUse } : {}),
        ...(patch.category !== undefined ? { category: patch.category } : {}),
        ...(patch.steps !== undefined ? { steps: patch.steps } : {}),
        ...(patch.heuristics !== undefined ? { heuristics: patch.heuristics } : {}),
        ...(patch.pitfalls !== undefined ? { pitfalls: patch.pitfalls } : {}),
        ...(patch.checks !== undefined ? { checks: patch.checks } : {}),
        ...(patch.conditions !== undefined ? { conditions: patch.conditions } : {}),
        ...(patch.keyPoints !== undefined ? { keyPoints: patch.keyPoints } : {}),
        ...(patch.sourceRefs !== undefined ? { sourceRefs: patch.sourceRefs } : {}),
        ...(patch.derivedFrom !== undefined ? { derivedFrom: patch.derivedFrom.filter(isUnitId) } : {}),
        ...(patch.related !== undefined ? { related: patch.related.filter(relation => isUnitId(relation.to)) } : {}),
        ...(patch.composedOf !== undefined ? { composedOf: patch.composedOf.filter(isUnitId) } : {}),
        ...(nextSlug !== undefined ? { slug: nextSlug } : {}),
        ...(patch.body !== undefined ? { body: patch.body } : {}),
        updatedAt: now,
      }
      const content = serializeUnit(next)
      await this.writeAtomic(current.path, content)
      const changed = Object.keys(patch).filter(key => (patch as Record<string, unknown>)[key] !== undefined)
      await this.appendJsonLine(this.historyPath, {
        at: now, actor, action: 'update', unitId: id, detail: { changed },
      } satisfies HistoryEntry)
      return { ok: true as const, unit: next, rev: revOf(content) }
    })
  }

  /**
   * Apply a review-state transition (approve/reject/deprecate/reopen/supersede).
   * Reject/deprecate/supersede require a note; supersede requires a valid target id.
   */
  async reviewUnit(id: string, action: ReviewAction, actor: string, note?: string, supersededBy?: string): Promise<MindResult<{ readonly unit: MindUnit; readonly rev: string; readonly changed: boolean }>> {
    return await this.enqueue(async () => {
      const current = await this.getUnit(id)
      if (current === undefined) return failure('NOT_FOUND', `unit not found: ${id}`)
      const unit = current.unit
      const trimmedNote = note === undefined ? '' : note.trim()
      if ((action === 'reject' || action === 'deprecate' || action === 'supersede') && trimmedNote === '') {
        return failure('NOTE_REQUIRED', `${action} requires a note explaining the decision`)
      }
      let nextStatus: UnitStatus
      let nextSupersededBy = unit.supersededBy
      switch (action) {
        case 'approve':
          if (unit.status !== 'candidate' && unit.status !== 'rejected') return failure('INVALID_TRANSITION', `cannot approve a ${unit.status} unit`, 'only candidate/rejected units can be approved')
          nextStatus = 'active'
          break
        case 'reject':
          if (unit.status !== 'candidate') return failure('INVALID_TRANSITION', `cannot reject a ${unit.status} unit`, 'only candidate units can be rejected; use deprecate for active units')
          nextStatus = 'rejected'
          break
        case 'deprecate':
          if (unit.status !== 'active') return failure('INVALID_TRANSITION', `cannot deprecate a ${unit.status} unit`, 'only active units can be deprecated')
          nextStatus = 'deprecated'
          break
        case 'reopen':
          if (unit.status !== 'rejected' && unit.status !== 'deprecated') return failure('INVALID_TRANSITION', `cannot reopen a ${unit.status} unit`, 'only rejected/deprecated units can be reopened')
          nextStatus = 'candidate'
          if (supersededBy === undefined) nextSupersededBy = undefined
          break
        case 'supersede': {
          if (unit.status !== 'active') return failure('INVALID_TRANSITION', `cannot supersede a ${unit.status} unit`, 'only active units can be superseded')
          const target = supersededBy === undefined ? undefined : await this.getUnit(supersededBy)
          if (supersededBy === undefined || target === undefined || supersededBy === id) {
            return failure('INVALID_ARGUMENT', 'supersede requires supersededBy pointing to another existing unit')
          }
          nextStatus = 'deprecated'
          nextSupersededBy = supersededBy
          break
        }
        default:
          return failure('INVALID_ARGUMENT', `unknown review action: ${String(action)}`)
      }
      const now = new Date().toISOString()
      const review: ReviewRecord = { by: actor, at: now, action, ...(trimmedNote === '' ? {} : { note: trimmedNote }) }
      // Reopen clears a stale supersededBy pointer; rebuild without the key in that case.
      const { supersededBy: _oldSupersededBy, ...unitWithoutSuperseded } = unit
      void _oldSupersededBy
      const next: MindUnit = nextSupersededBy === undefined
        ? { ...unitWithoutSuperseded, status: nextStatus, review, updatedAt: now }
        : { ...unit, status: nextStatus, supersededBy: nextSupersededBy, review, updatedAt: now }
      const content = serializeUnit(next)
      await this.writeAtomic(current.path, content)
      await this.appendJsonLine(this.historyPath, { at: now, actor, action: 'review', unitId: id, detail: { action, ...(trimmedNote === '' ? {} : { note: trimmedNote }) } } satisfies HistoryEntry)
      return { ok: true as const, unit: next, rev: revOf(content), changed: true }
    })
  }

  /**
   * Register or refresh one learning source (deduplicated by kind+ref, or kind+title when ref is absent).
   * @returns the source unit and whether it was created or updated.
   */
  async upsertSource(input: {
    readonly kind?: string
    readonly title: string
    readonly ref?: string
    readonly summary?: string
    readonly keyPoints?: readonly string[]
    readonly tags?: readonly string[]
    readonly domains?: readonly string[]
    readonly scope?: string
  }, actor: string): Promise<MindResult<{ readonly source: MindUnit; readonly created: boolean; readonly updated: boolean; readonly rev: string }>> {
    const kind = typeof input.kind === 'string' && (SOURCE_KINDS as readonly string[]).includes(input.kind) ? input.kind : 'other'
    const title = input.title.trim()
    if (title === '') return failure('INVALID_ARGUMENT', 'source.title is required')
    const ref = input.ref === undefined ? '' : input.ref.trim()
    return await this.enqueue(async () => {
      const { units } = await this.scan()
      const sources = units.filter(file => file.unit.type === 'source')
      const key = `${kind}|${ref !== '' ? ref.toLowerCase() : title.toLowerCase()}`
      const existing = sources.find(file => {
        const own = file.unit.sourceRefs?.[0]
        const ownKind = own?.kind ?? 'other'
        const ownKey = `${ownKind}|${(own?.ref ?? '').trim() !== '' ? (own?.ref ?? '').trim().toLowerCase() : file.unit.title.toLowerCase()}`
        return ownKey === key
      })
      const now = new Date().toISOString()
      if (existing !== undefined) {
        const unit = existing.unit
        const mergedPoints = [...new Set([...(unit.keyPoints ?? []), ...(input.keyPoints ?? []).map(point => point.trim()).filter(point => point !== '')])]
        const mergedTags = [...new Set([...unit.tags, ...(input.tags ?? [])])]
        const mergedDomains = [...new Set([...unit.domains, ...(input.domains ?? [])])]
        const next: MindUnit = {
          ...unit,
          ...(input.summary !== undefined && input.summary.trim() !== '' ? { summary: input.summary.trim() } : {}),
          ...(mergedPoints.length > 0 ? { keyPoints: mergedPoints } : {}),
          tags: mergedTags,
          domains: mergedDomains,
          updatedAt: now,
        }
        const content = serializeUnit(next)
        await this.writeAtomic(existing.path, content)
        await this.appendJsonLine(this.historyPath, { at: now, actor, action: 'source-update', unitId: unit.id, detail: { key } } satisfies HistoryEntry)
        return { ok: true as const, source: next, created: false, updated: true, rev: revOf(content) }
      }
      const draft: UnitDraft = {
        type: 'source',
        title,
        summary: input.summary !== undefined && input.summary.trim() !== '' ? input.summary.trim() : `学习来源：${title}`,
        confidence: 1,
        ...(input.tags !== undefined ? { tags: input.tags } : {}),
        ...(input.domains !== undefined ? { domains: input.domains } : {}),
        ...(input.scope !== undefined ? { scope: input.scope } : {}),
        ...(input.keyPoints !== undefined ? { keyPoints: input.keyPoints } : {}),
        sourceRefs: [{ kind, ref: ref !== '' ? ref : title, title }],
      }
      const created = await this.createUnitUnlocked(draft, actor, { allowDuplicate: true })
      if (!created.ok) return created
      return { ok: true as const, source: created.unit, created: true, updated: false, rev: created.rev }
    })
  }

  /** Append one usage feedback event for existing units. */
  async recordUsage(unitIds: readonly string[], outcome: ApplyOutcome, actor: string, context?: string, note?: string): Promise<MindResult<{ readonly recorded: number }>> {
    return await this.enqueue(async () => {
      const { units } = await this.scan()
      const known = new Set(units.map(file => file.unit.id))
      const missing = unitIds.filter(id => !known.has(id))
      if (missing.length > 0) return failure('NOT_FOUND', `unknown unit ids: ${missing.join(', ')}`)
      const event: UsageEvent = {
        at: new Date().toISOString(),
        unitIds: [...unitIds],
        outcome,
        ...(context !== undefined && context.trim() !== '' ? { context: context.trim() } : {}),
        ...(note !== undefined && note.trim() !== '' ? { note: note.trim() } : {}),
        actor,
      }
      await this.appendJsonLine(this.usagePath, event)
      return { ok: true as const, recorded: unitIds.length }
    })
  }

  /** Aggregate append-only usage events into per-unit counters. */
  async usageStats(): Promise<Map<string, UsageStat>> {
    const stats = new Map<string, MutableUsage>()
    let raw = ''
    try {
      raw = await readFile(this.usagePath, 'utf8')
    } catch {
      return stats
    }
    for (const line of raw.split('\n')) {
      if (line.trim() === '') continue
      try {
        const parsed = JSON.parse(line) as unknown
        if (!isRecord(parsed) || !Array.isArray(parsed.unitIds)) continue
        const outcome = typeof parsed.outcome === 'string' && (APPLY_OUTCOMES as readonly string[]).includes(parsed.outcome) ? parsed.outcome as ApplyOutcome : 'used'
        for (const id of parsed.unitIds) {
          if (typeof id !== 'string') continue
          const current = stats.get(id) ?? { applied: 0, helped: 0, harmful: 0, notApplicable: 0 }
          current.applied += 1
          if (outcome === 'helped') current.helped += 1
          else if (outcome === 'harmful') current.harmful += 1
          else if (outcome === 'not-applicable') current.notApplicable += 1
          stats.set(id, current)
        }
      } catch {
        // A malformed usage line is ignored; the log stays append-only.
      }
    }
    return new Map(stats)
  }

  /** Read the most recent audit entries (oldest→newest order preserved). */
  async recentHistory(limit = 20): Promise<HistoryEntry[]> {
    let raw = ''
    try {
      raw = await readFile(this.historyPath, 'utf8')
    } catch {
      return []
    }
    const lines = raw.split('\n').filter(line => line.trim() !== '')
    const slice = lines.slice(-Math.max(1, limit))
    const entries: HistoryEntry[] = []
    for (const line of slice) {
      try {
        const parsed = JSON.parse(line) as unknown
        if (!isRecord(parsed) || typeof parsed.at !== 'string' || typeof parsed.action !== 'string') continue
        entries.push({
          at: parsed.at,
          actor: typeof parsed.actor === 'string' ? parsed.actor : 'unknown',
          action: parsed.action,
          ...(typeof parsed.unitId === 'string' ? { unitId: parsed.unitId } : {}),
          ...(isRecord(parsed.detail) ? { detail: parsed.detail } : {}),
        })
      } catch {
        // skip malformed line
      }
    }
    return entries
  }

  /** Compute overview statistics (counts, review queue, usage leaders, skills, warnings). */
  async stats(): Promise<MindStats> {
    const { units, warnings } = await this.scan()
    const usage = await this.usageStats()
    const counts = {} as Record<UnitType, Record<UnitStatus, number>>
    for (const type of UNIT_TYPES) {
      counts[type] = { candidate: 0, active: 0, rejected: 0, deprecated: 0 }
    }
    for (const file of units) counts[file.unit.type][file.unit.status] += 1
    const pendingReview = units.filter(file => file.unit.status === 'candidate').map(summaryOf).slice(0, 50)
    const topUsed = [...usage.entries()]
      .sort((left, right) => (right[1].helped - left[1].helped) || (right[1].applied - left[1].applied))
      .slice(0, 6)
      .map(([id, stat]) => {
        const file = units.find(entry => entry.unit.id === id)
        return file === undefined
          ? undefined
          : { id, title: file.unit.title, type: file.unit.type, usage: stat }
      })
      .filter((entry): entry is { readonly id: string; readonly title: string; readonly type: UnitType; readonly usage: UsageStat } => entry !== undefined)
    const harmfulFlags = [...usage.entries()].filter(([, stat]) => stat.harmful > 0).map(([id]) => id)
    const domains = [...new Set(units.flatMap(file => file.unit.domains))].sort()
    const skills = units.filter(file => file.unit.type === 'skill').map(summaryOf)
    const recent = (await this.recentHistory(15)).reverse()
    return {
      counts,
      total: units.length,
      pendingReview,
      topUsed,
      harmfulFlags,
      domains,
      skills,
      recent,
      vaultPath: this.vaultDir,
      warnings,
    }
  }

  /** Derive the node/edge graph projection from unit references. */
  async graph(): Promise<MindGraph> {
    const { units } = await this.scan()
    const nodes: GraphNode[] = units.map(file => ({
      id: file.unit.id,
      type: file.unit.type,
      title: file.unit.title,
      status: file.unit.status,
      confidence: file.unit.confidence,
      tags: file.unit.tags,
    }))
    const known = new Set(nodes.map(node => node.id))
    const edges: GraphEdge[] = []
    for (const file of units) {
      const unit = file.unit
      for (const ref of unit.derivedFrom ?? []) if (known.has(ref)) edges.push({ from: unit.id, to: ref, relation: 'derivedFrom' })
      for (const rel of unit.related ?? []) if (known.has(rel.to)) edges.push({ from: unit.id, to: rel.to, relation: rel.relation })
      for (const ref of unit.composedOf ?? []) if (known.has(ref)) edges.push({ from: unit.id, to: ref, relation: 'composedOf' })
      if (unit.supersededBy !== undefined && known.has(unit.supersededBy)) edges.push({ from: unit.id, to: unit.supersededBy, relation: 'supersededBy' })
    }
    return { nodes, edges }
  }

  /** Absolute path of a published skill's SKILL.md (slug must be valid). */
  skillExportPath(slug: string): string {
    const normalized = normalizeSlug(slug)
    if (normalized === undefined) throw new Error('invalid skill slug')
    return join(this.exportsDir, normalized, 'SKILL.md')
  }

  /** Write one exported SKILL.md atomically. */
  async writeSkillExport(slug: string, markdown: string): Promise<string> {
    const path = this.skillExportPath(slug)
    await this.writeAtomic(path, markdown)
    return path
  }

  /** Remove one generated skill export directory. */
  async removeSkillExport(slug: string): Promise<void> {
    const normalized = normalizeSlug(slug)
    if (normalized === undefined) return
    await rm(join(this.exportsDir, normalized), { recursive: true, force: true })
  }
}

interface MutableUsage {
  applied: number
  helped: number
  harmful: number
  notApplicable: number
}
