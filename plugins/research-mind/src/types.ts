/** Shared vocabulary and record shapes for the SciBrain knowledge network. */

/** Node kinds stored in the vault. Every unit is one Markdown file. */
export const UNIT_TYPES = Object.freeze(['source', 'paradigm', 'experience', 'concept', 'skill'] as const)

/** One knowledge node kind. */
export type UnitType = (typeof UNIT_TYPES)[number]

/** Unit lifecycle states (server-enforced state machine). */
export const UNIT_STATUSES = Object.freeze(['candidate', 'active', 'rejected', 'deprecated'] as const)

/** One unit lifecycle state. */
export type UnitStatus = (typeof UNIT_STATUSES)[number]

/** Experience sub-kind. */
export const EXPERIENCE_CATEGORIES = Object.freeze(['heuristic', 'pitfall', 'correction', 'rule'] as const)

/** One experience category. */
export type ExperienceCategory = (typeof EXPERIENCE_CATEGORIES)[number]

/** Learning-source kinds. */
export const SOURCE_KINDS = Object.freeze(['paper', 'review', 'task', 'human', 'web', 'other'] as const)

/** One learning-source kind. */
export type SourceKind = (typeof SOURCE_KINDS)[number]

/** Relation kinds allowed between units. */
export const RELATION_KINDS = Object.freeze(['related', 'refines', 'contradicts', 'supports', 'supersedes'] as const)

/** One relation kind. */
export type RelationKind = (typeof RELATION_KINDS)[number]

/** Review actions accepted by the state machine. */
export const REVIEW_ACTIONS = Object.freeze(['approve', 'reject', 'deprecate', 'reopen', 'supersede'] as const)

/** One review action. */
export type ReviewAction = (typeof REVIEW_ACTIONS)[number]

/** Outcome recorded by `mind_apply`. */
export const APPLY_OUTCOMES = Object.freeze(['used', 'helped', 'not-applicable', 'harmful'] as const)

/** One application outcome. */
export type ApplyOutcome = (typeof APPLY_OUTCOMES)[number]

/** Provenance reference carried by a unit. */
export interface SourceRef {
  readonly kind: string
  readonly ref: string
  readonly title?: string
  readonly locator?: string
}

/** One directed relation to another unit. */
export interface Relation {
  readonly to: string
  readonly relation: RelationKind
}

/** Last review receipt. */
export interface ReviewRecord {
  readonly by: string
  readonly at: string
  readonly action: ReviewAction
  readonly note?: string
}

/** One knowledge unit as stored in the vault. */
export interface MindUnit {
  readonly id: string
  readonly type: UnitType
  readonly title: string
  readonly summary: string
  readonly status: UnitStatus
  readonly confidence: number
  readonly tags: readonly string[]
  readonly domains: readonly string[]
  readonly scope: string
  readonly whenToUse?: string
  readonly category?: ExperienceCategory
  readonly steps?: readonly string[]
  readonly heuristics?: readonly string[]
  readonly pitfalls?: readonly string[]
  readonly checks?: readonly string[]
  readonly conditions?: readonly string[]
  readonly keyPoints?: readonly string[]
  readonly sourceRefs?: readonly SourceRef[]
  readonly derivedFrom?: readonly string[]
  readonly related?: readonly Relation[]
  readonly composedOf?: readonly string[]
  readonly slug?: string
  readonly supersededBy?: string
  readonly review?: ReviewRecord
  readonly author: string
  readonly createdAt: string
  readonly updatedAt: string
  readonly body: string
}

/** A unit plus its file revision hash and absolute path. */
export interface MindUnitFile {
  readonly unit: MindUnit
  readonly rev: string
  readonly path: string
}

/** Fields a client or agent may submit when creating a unit. */
export interface UnitDraft {
  readonly type: UnitType
  readonly title: string
  readonly summary: string
  readonly confidence?: number
  readonly tags?: readonly string[]
  readonly domains?: readonly string[]
  readonly scope?: string
  readonly whenToUse?: string
  readonly category?: ExperienceCategory
  readonly steps?: readonly string[]
  readonly heuristics?: readonly string[]
  readonly pitfalls?: readonly string[]
  readonly checks?: readonly string[]
  readonly conditions?: readonly string[]
  readonly keyPoints?: readonly string[]
  readonly sourceRefs?: readonly SourceRef[]
  readonly derivedFrom?: readonly string[]
  readonly related?: readonly Relation[]
  readonly composedOf?: readonly string[]
  readonly slug?: string
  readonly body?: string
}

/** Fields a client or agent may edit on an existing unit (status is review-only). */
export interface UnitPatch {
  readonly title?: string
  readonly summary?: string
  readonly confidence?: number
  readonly tags?: readonly string[]
  readonly domains?: readonly string[]
  readonly scope?: string
  readonly whenToUse?: string
  readonly category?: ExperienceCategory
  readonly steps?: readonly string[]
  readonly heuristics?: readonly string[]
  readonly pitfalls?: readonly string[]
  readonly checks?: readonly string[]
  readonly conditions?: readonly string[]
  readonly keyPoints?: readonly string[]
  readonly sourceRefs?: readonly SourceRef[]
  readonly derivedFrom?: readonly string[]
  readonly related?: readonly Relation[]
  readonly composedOf?: readonly string[]
  readonly slug?: string
  readonly body?: string
}

/** Structured error envelope shared by vault, service, tools and routes. */
export interface MindError {
  readonly code: string
  readonly message: string
  readonly hint?: string
}

/** Discriminated success/failure envelope. */
export type MindResult<T> = { readonly ok: true } & T | { readonly ok: false; readonly error: MindError }

/** Aggregated application feedback for one unit. */
export interface UsageStat {
  readonly applied: number
  readonly helped: number
  readonly harmful: number
  readonly notApplicable: number
}

/** One append-only usage event. */
export interface UsageEvent {
  readonly at: string
  readonly unitIds: readonly string[]
  readonly outcome: ApplyOutcome
  readonly context?: string
  readonly note?: string
  readonly actor: string
}

/** One append-only audit event. */
export interface HistoryEntry {
  readonly at: string
  readonly actor: string
  readonly action: string
  readonly unitId?: string
  readonly detail?: Record<string, unknown>
}

/** Compact list projection of one unit (UI lists and recall results). */
export interface UnitSummary {
  readonly id: string
  readonly type: UnitType
  readonly title: string
  readonly summary: string
  readonly status: UnitStatus
  readonly confidence: number
  readonly tags: readonly string[]
  readonly domains: readonly string[]
  readonly scope: string
  readonly whenToUse?: string
  readonly category?: ExperienceCategory
  readonly slug?: string
  readonly steps?: readonly string[]
  readonly updatedAt: string
  readonly rev?: string
}

/** One node of the derived graph projection. */
export interface GraphNode {
  readonly id: string
  readonly type: UnitType
  readonly title: string
  readonly status: UnitStatus
  readonly confidence: number
  readonly tags: readonly string[]
}

/** One edge of the derived graph projection. */
export interface GraphEdge {
  readonly from: string
  readonly to: string
  readonly relation: string
}

/** Graph projection returned by `mind_stats` routes and UI. */
export interface MindGraph {
  readonly nodes: readonly GraphNode[]
  readonly edges: readonly GraphEdge[]
}

/** Overview statistics for the UI and `mind_stats`. */
export interface MindStats {
  readonly counts: Readonly<Record<UnitType, Readonly<Record<UnitStatus, number>>>>
  readonly total: number
  readonly pendingReview: readonly UnitSummary[]
  readonly topUsed: ReadonlyArray<{ readonly id: string; readonly title: string; readonly type: UnitType; readonly usage: UsageStat }>
  readonly harmfulFlags: readonly string[]
  readonly domains: readonly string[]
  readonly skills: readonly UnitSummary[]
  readonly recent: readonly HistoryEntry[]
  readonly vaultPath: string
  readonly warnings: readonly string[]
}
