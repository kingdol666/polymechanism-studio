/** Same-origin API helpers for the SciBrain page. */

export type MindType = 'source' | 'paradigm' | 'experience' | 'concept' | 'skill'
export type MindStatus = 'candidate' | 'active' | 'rejected' | 'deprecated'
export type MindCategory = 'heuristic' | 'pitfall' | 'correction' | 'rule'
export type MindSignalKind = 'task' | 'tool-error' | 'tool-correction' | 'permission-denied' | 'gate-blocked' | 'hypothesis-settled' | 'gate-verdict' | 'qc-flag' | 'experience-harmful' | 'user-correction-cue'

/** One learning signal the brain captured while an expert worked. */
export interface MindSignal {
  readonly id: string
  readonly at: string
  readonly sessionId: string
  readonly kind: MindSignalKind
  readonly tool?: string
  readonly title: string
  readonly detail: string
  readonly errorCode?: string
  readonly args?: Readonly<Record<string, string | number | boolean>>
  readonly fixArgs?: Readonly<Record<string, string | number | boolean>>
  readonly changedKeys?: readonly string[]
  /** Value each changed path took in the successful call (`"factors[0]": "<object>"`). */
  readonly fixedValues?: Readonly<Record<string, string>>
  readonly preset?: string
  readonly callId?: string
  readonly context?: { readonly projectId?: string; readonly hypothesisId?: string; readonly hypothesisStatus?: string; readonly unitIds?: readonly string[]; readonly rules?: readonly string[]; readonly verdict?: string; readonly scope?: string }
  readonly resolvedBy?: string
  readonly reflected: boolean
  readonly unitIds?: readonly string[]
}

/** Per-session figures shown in the learning trace. */
export interface MindEpisodeSummary {
  readonly sessionId: string
  readonly task: string
  readonly signals: number
  readonly unreflected: number
  readonly autoLearned: number
  readonly byKind: Readonly<Record<string, number>>
  readonly firstAt: string
  readonly lastAt: string
}

/** Brain-wide learning figures. */
export interface MindLearningStats {
  readonly episodes: number
  readonly signals: number
  readonly unreflected: number
  readonly autoLearned: number
  readonly applied: number
  readonly helped: number
  readonly harmful: number
}

export interface MindUnitSummary {
  readonly id: string
  readonly type: MindType
  readonly title: string
  readonly summary: string
  readonly status: MindStatus
  readonly confidence: number
  readonly tags: readonly string[]
  readonly domains: readonly string[]
  readonly scope: string
  readonly whenToUse?: string
  readonly category?: MindCategory
  readonly slug?: string
  readonly steps?: readonly string[]
  readonly updatedAt: string
  readonly rev?: string
}

export interface MindSourceRef {
  readonly kind: string
  readonly ref: string
  readonly title?: string
  readonly locator?: string
}

export interface MindUnitFull {
  readonly id: string
  readonly type: MindType
  readonly title: string
  readonly summary: string
  readonly status: MindStatus
  readonly confidence: number
  readonly tags: readonly string[]
  readonly domains: readonly string[]
  readonly scope: string
  readonly whenToUse?: string
  readonly category?: MindCategory
  readonly steps?: readonly string[]
  readonly heuristics?: readonly string[]
  readonly pitfalls?: readonly string[]
  readonly checks?: readonly string[]
  readonly conditions?: readonly string[]
  readonly keyPoints?: readonly string[]
  readonly sourceRefs?: readonly MindSourceRef[]
  readonly derivedFrom?: readonly string[]
  readonly related?: ReadonlyArray<{ readonly to: string; readonly relation: string }>
  readonly composedOf?: readonly string[]
  readonly slug?: string
  readonly supersededBy?: string
  readonly review?: { readonly by: string; readonly at: string; readonly action: string; readonly note?: string }
  readonly author: string
  readonly createdAt: string
  readonly updatedAt: string
  readonly body: string
}

export interface MindUsage {
  readonly applied: number
  readonly helped: number
  readonly harmful: number
  readonly notApplicable: number
}

export interface MindHistoryEntry {
  readonly at: string
  readonly actor: string
  readonly action: string
  readonly unitId?: string
  readonly detail?: Readonly<Record<string, unknown>>
}

export interface MindCounts {
  readonly [type: string]: Readonly<Record<string, number>>
}

export interface MindStats {
  readonly counts: MindCounts
  readonly total: number
  readonly pendingReview: readonly MindUnitSummary[]
  readonly topUsed: ReadonlyArray<{ readonly id: string; readonly title: string; readonly type: MindType; readonly usage: MindUsage }>
  readonly harmfulFlags: readonly string[]
  readonly domains: readonly string[]
  readonly skills: readonly MindUnitSummary[]
  readonly recent: readonly MindHistoryEntry[]
  readonly vaultPath: string
  readonly warnings: readonly string[]
}

export interface OverviewResponse {
  readonly ok: true
  readonly stats: MindStats
  readonly skills: readonly MindUnitSummary[]
  readonly reviewQueue: readonly MindUnitSummary[]
  readonly history: readonly MindHistoryEntry[]
  readonly learning?: MindLearningStats
}

export interface EpisodesResponse {
  readonly ok: true
  readonly episodes: readonly MindEpisodeSummary[]
  readonly learning: MindLearningStats
}

export interface EpisodeResponse {
  readonly ok: true
  readonly episode: MindEpisodeSummary
  readonly signals: readonly MindSignal[]
}

export interface UnitsResponse {
  readonly ok: true
  readonly units: readonly MindUnitSummary[]
  readonly total: number
}

export interface UnitDetailResponse {
  readonly ok: true
  readonly unit: MindUnitFull
  readonly rev: string
  readonly usage: MindUsage
  readonly neighbors: readonly MindUnitSummary[]
  readonly composed: readonly MindUnitSummary[]
  readonly preview?: string
}

export interface GraphResponse {
  readonly ok: true
  readonly nodes: ReadonlyArray<{ readonly id: string; readonly type: MindType; readonly title: string; readonly status: MindStatus; readonly confidence: number; readonly tags: readonly string[] }>
  readonly edges: ReadonlyArray<{ readonly from: string; readonly to: string; readonly relation: string }>
}

export interface UpdateResponse {
  readonly ok: true
  readonly unit: MindUnitFull
  readonly rev: string
  readonly refreshedSkills: readonly string[]
  readonly withdrawnSkills: readonly string[]
}

export interface ReviewResponse {
  readonly ok: true
  readonly unit: MindUnitFull
  readonly rev: string
  readonly published?: { readonly slug: string; readonly path: string; readonly registered: boolean }
  readonly unpublished?: { readonly slug: string }
  readonly refreshedSkills: readonly string[]
  readonly withdrawnSkills: readonly string[]
}

export interface SynthesizeResponse {
  readonly ok: true
  readonly skill: { readonly id: string; readonly slug: string; readonly status: MindStatus; readonly title: string; readonly composedOf: readonly string[]; readonly confidence: number }
  readonly rev: string
  readonly preview: string
  readonly warnings: readonly string[]
  readonly published?: { readonly slug: string; readonly path: string; readonly registered: boolean }
}

export interface UnitDraftPayload {
  readonly type: MindType
  readonly title: string
  readonly summary: string
  readonly confidence?: number
  readonly tags?: readonly string[]
  readonly domains?: readonly string[]
  readonly scope?: string
  readonly whenToUse?: string
  readonly category?: MindCategory
  readonly steps?: readonly string[]
  readonly heuristics?: readonly string[]
  readonly pitfalls?: readonly string[]
  readonly checks?: readonly string[]
  readonly conditions?: readonly string[]
  readonly body?: string
}

export interface UnitPatchPayload {
  readonly title?: string
  readonly summary?: string
  readonly confidence?: number
  readonly tags?: readonly string[]
  readonly domains?: readonly string[]
  readonly scope?: string
  readonly whenToUse?: string
  readonly category?: MindCategory
  readonly steps?: readonly string[]
  readonly heuristics?: readonly string[]
  readonly pitfalls?: readonly string[]
  readonly checks?: readonly string[]
  readonly conditions?: readonly string[]
  readonly body?: string
}

/** Structured error carrying the server's code, status and conflict revision. */
export class MindApiError extends Error {
  readonly code: string
  readonly status: number
  readonly hint?: string
  readonly currentRev?: string

  constructor(message: string, init: { readonly code: string; readonly status: number; readonly hint?: string; readonly currentRev?: string }) {
    super(message)
    this.name = 'MindApiError'
    this.code = init.code
    this.status = init.status
    if (init.hint !== undefined) this.hint = init.hint
    if (init.currentRev !== undefined) this.currentRev = init.currentRev
  }
}

interface ErrorPayload {
  readonly ok?: boolean
  readonly error?: { readonly code?: string; readonly message?: string; readonly hint?: string }
  readonly currentRev?: string
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' }
  if (init?.body !== undefined) headers['content-type'] = 'application/json'
  const response = await fetch(path, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...init,
    headers,
  })
  const payload = await response.json().catch(() => undefined) as (T & ErrorPayload) | undefined
  if (!response.ok || payload === undefined || payload.ok === false) {
    const error = payload?.error
    throw new MindApiError(error?.message ?? `HTTP ${String(response.status)}`, {
      code: error?.code ?? 'HTTP_ERROR',
      status: response.status,
      ...(error?.hint === undefined ? {} : { hint: error.hint }),
      ...(payload?.currentRev === undefined ? {} : { currentRev: payload.currentRev }),
    })
  }
  return payload
}

/** Load overview stats, skills, review queue and recent audit. */
export function fetchOverview(): Promise<OverviewResponse> {
  return request<OverviewResponse>('/api/pm-mind/overview')
}

/** List unit summaries with optional filters. */
export function fetchUnits(filter: { readonly q?: string; readonly type?: string; readonly status?: string }): Promise<UnitsResponse> {
  const params = new URLSearchParams()
  if (filter.q !== undefined && filter.q.trim() !== '') params.set('q', filter.q.trim())
  if (filter.type !== undefined && filter.type !== '') params.set('type', filter.type)
  if (filter.status !== undefined && filter.status !== '') params.set('status', filter.status)
  const query = params.toString()
  return request<UnitsResponse>(`/api/pm-mind/units${query === '' ? '' : `?${query}`}`)
}

/** Load one unit with revision, usage, neighbors and skill preview. */
export function fetchUnit(id: string): Promise<UnitDetailResponse> {
  return request<UnitDetailResponse>(`/api/pm-mind/unit?id=${encodeURIComponent(id)}`)
}

/** Create one human-authored unit. */
export function createUnit(payload: UnitDraftPayload): Promise<{ readonly ok: true; readonly unit: MindUnitFull; readonly rev: string }> {
  return request('/api/pm-mind/unit', { method: 'POST', body: JSON.stringify(payload) })
}

/** Patch one unit with optimistic revision checking. */
export function updateUnit(id: string, expectedRev: string, patch: UnitPatchPayload): Promise<UpdateResponse> {
  return request<UpdateResponse>('/api/pm-mind/update', { method: 'POST', body: JSON.stringify({ id, expectedRev, patch }) })
}

/** Apply a review-state transition. */
export function reviewUnit(id: string, action: 'approve' | 'reject' | 'deprecate' | 'reopen' | 'supersede', note?: string, supersededBy?: string): Promise<ReviewResponse> {
  return request<ReviewResponse>('/api/pm-mind/review', {
    method: 'POST',
    body: JSON.stringify({
      id,
      action,
      ...(note === undefined ? {} : { note }),
      ...(supersededBy === undefined ? {} : { supersededBy }),
    }),
  })
}

/** Compile units into a skill (draft or immediately published). */
export function synthesizeSkill(payload: {
  readonly title: string
  readonly slug?: string
  readonly summary?: string
  readonly whenToUse?: string
  readonly unitIds: readonly string[]
  readonly tags?: readonly string[]
  readonly autoApprove?: boolean
}): Promise<SynthesizeResponse> {
  return request<SynthesizeResponse>('/api/pm-mind/synthesize', { method: 'POST', body: JSON.stringify(payload) })
}

/** Load the derived node/edge graph. */
export function fetchGraph(): Promise<GraphResponse> {
  return request<GraphResponse>('/api/pm-mind/graph')
}

/** List recent learning-trace episodes (sessions) with learning figures. */
export function fetchEpisodes(): Promise<EpisodesResponse> {
  return request<EpisodesResponse>('/api/pm-mind/episodes')
}

/** Load the learning signals of one episode, oldest first. */
export function fetchEpisode(sessionId: string): Promise<EpisodeResponse> {
  return request<EpisodeResponse>(`/api/pm-mind/episode?session=${encodeURIComponent(sessionId)}`)
}
