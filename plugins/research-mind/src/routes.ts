/** Authenticated /api/pm-mind/* routes consumed by the SciBrain page. */

import { summarizeEpisode } from './episodes.ts'
import type { ListFilter, MindService } from './service.ts'
import { UNIT_STATUSES, UNIT_TYPES, type MindError, type UnitStatus, type UnitType } from './types.ts'
import { normalizeUnitDraft, normalizeUnitPatch, UNIT_ID_PATTERN } from './vault.ts'

interface FetchRoute {
  readonly path: string
  readonly methods: ReadonlyArray<'GET' | 'POST'>
  readonly requestBody: 'buffered'
  readonly fetch: (request: Request) => Promise<Response>
}

interface ConnectionLike {
  readonly fetch?: {
    register(route: FetchRoute): () => Promise<void>
  }
}

const HUMAN_ACTOR = 'human'

/** Session ids accepted by the episode routes (UUID-like, no path characters). */
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/u

function response(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'cache-control': 'no-store',
      'content-type': 'application/json; charset=utf-8',
      'x-content-type-options': 'nosniff',
    },
  })
}

const STATUS_BY_CODE: Readonly<Record<string, number>> = Object.freeze({
  NOT_FOUND: 404,
  UNIT_NOT_FOUND: 404,
  SOURCE_NOT_FOUND: 404,
  EPISODE_NOT_FOUND: 404,
  REVISION_CONFLICT: 409,
  INVALID_TRANSITION: 409,
  DUPLICATE_UNIT: 409,
  SLUG_TAKEN: 409,
  NO_ACTIVE_UNITS: 409,
})

function failure(code: string, message: string, status = 400, hint?: string): Response {
  return response({ ok: false, error: { code, message, ...(hint === undefined ? {} : { hint }) } }, status)
}

function failureFromError(error: MindError, extra: Record<string, unknown> = {}): Response {
  const status = STATUS_BY_CODE[error.code] ?? 400
  return response({ ok: false, error, ...extra }, status)
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function readJsonBody(request: Request): Promise<Record<string, unknown> | undefined> {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return undefined
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return undefined
  return body as Record<string, unknown>
}

async function handleOverview(service: MindService): Promise<Response> {
  const [stats, learning] = await Promise.all([service.stats(), service.learningStats()])
  return response({
    ok: true,
    stats,
    skills: stats.skills,
    reviewQueue: stats.pendingReview,
    history: stats.recent,
    learning,
  })
}

/** Learning trace: recent episodes with per-kind counts plus brain-wide learning figures. */
async function handleEpisodes(service: MindService): Promise<Response> {
  const [episodes, learning] = await Promise.all([service.episodes.list(), service.learningStats()])
  return response({ ok: true, episodes: episodes.slice(0, 50), learning })
}

/** Signals of one episode, oldest first. */
async function handleEpisode(request: Request, service: MindService): Promise<Response> {
  const session = queryOf(request).get('session')?.trim() ?? ''
  if (!SESSION_ID_PATTERN.test(session)) return failure('INVALID_ARGUMENT', '缺少或非法的 session id')
  const signals = await service.episodes.read(session)
  if (signals.length === 0) return failure('EPISODE_NOT_FOUND', `no learning signals recorded for session ${session}`, 404)
  return response({ ok: true, episode: summarizeEpisode(session, signals), signals })
}

function queryOf(request: Request): URLSearchParams {
  return new URL(request.url).searchParams
}

async function handleUnits(request: Request, service: MindService): Promise<Response> {
  const query = queryOf(request)
  const typeRaw = query.get('type')?.trim() ?? ''
  const statusRaw = query.get('status')?.trim() ?? ''
  if (typeRaw !== '' && !(UNIT_TYPES as readonly string[]).includes(typeRaw)) return failure('INVALID_ARGUMENT', `unknown type: ${typeRaw}`)
  if (statusRaw !== '' && !(UNIT_STATUSES as readonly string[]).includes(statusRaw)) return failure('INVALID_ARGUMENT', `unknown status: ${statusRaw}`)
  const q = query.get('q')?.trim() ?? ''
  const tag = query.get('tag')?.trim() ?? ''
  const filter: ListFilter = {
    ...(q === '' ? {} : { q }),
    ...(typeRaw === '' ? {} : { type: typeRaw as UnitType }),
    ...(statusRaw === '' ? {} : { status: statusRaw as UnitStatus }),
    ...(tag === '' ? {} : { tag }),
  }
  const result = await service.list(filter)
  return response({ ok: true, units: result.units, total: result.total })
}

async function handleUnit(request: Request, service: MindService): Promise<Response> {
  const id = queryOf(request).get('id')?.trim() ?? ''
  if (!UNIT_ID_PATTERN.test(id)) return failure('INVALID_ID', '缺少或非法的节点 id')
  const result = await service.get(id)
  if (!result.ok) return failureFromError(result.error)
  return response(result)
}

async function handleCreate(request: Request, service: MindService): Promise<Response> {
  const body = await readJsonBody(request)
  if (body === undefined) return failure('INVALID_BODY', '请求体必须是 JSON 对象')
  const normalized = normalizeUnitDraft(body)
  if (!normalized.ok) return failureFromError(normalized.error)
  const created = await service.vault.createUnit(normalized.draft, HUMAN_ACTOR, {})
  if (!created.ok) {
    return failureFromError(created.error, created.duplicateOf === undefined ? {} : { duplicateOf: created.duplicateOf })
  }
  return response({ ok: true, unit: created.unit, rev: created.rev })
}

async function handleUpdate(request: Request, service: MindService): Promise<Response> {
  const body = await readJsonBody(request)
  if (body === undefined) return failure('INVALID_BODY', '请求体必须是 JSON 对象')
  const id = typeof body.id === 'string' ? body.id.trim() : ''
  if (!UNIT_ID_PATTERN.test(id)) return failure('INVALID_ID', '缺少或非法的节点 id')
  const expectedRev = typeof body.expectedRev === 'string' ? body.expectedRev.trim() : ''
  if (expectedRev === '') return failure('EXPECTED_REV_REQUIRED', '更新必须携带 expectedRev（读取节点时返回的 rev）')
  const parsed = normalizeUnitPatch(body.patch)
  if (!parsed.ok) return failureFromError(parsed.error)
  const updated = await service.update(id, parsed.patch, HUMAN_ACTOR, expectedRev)
  if (!updated.ok) {
    const extra = updated.currentRev === undefined ? {} : { currentRev: updated.currentRev }
    return failureFromError(updated.error, extra)
  }
  return response(updated)
}

async function handleReview(request: Request, service: MindService): Promise<Response> {
  const body = await readJsonBody(request)
  if (body === undefined) return failure('INVALID_BODY', '请求体必须是 JSON 对象')
  const id = typeof body.id === 'string' ? body.id.trim() : ''
  if (!UNIT_ID_PATTERN.test(id)) return failure('INVALID_ID', '缺少或非法的节点 id')
  const action = body.action
  if (action !== 'approve' && action !== 'reject' && action !== 'deprecate' && action !== 'reopen' && action !== 'supersede') {
    return failure('INVALID_ARGUMENT', 'action 必须是 approve|reject|deprecate|reopen|supersede')
  }
  const note = typeof body.note === 'string' ? body.note : undefined
  const supersededBy = typeof body.supersededBy === 'string' && body.supersededBy.trim() !== '' ? body.supersededBy.trim() : undefined
  if (action === 'supersede' && supersededBy === undefined) return failure('INVALID_ARGUMENT', 'supersede 需要 supersededBy')
  if (supersededBy !== undefined && !UNIT_ID_PATTERN.test(supersededBy)) return failure('INVALID_ID', '非法的 supersededBy id')
  const reviewed = await service.review(id, action, HUMAN_ACTOR, note, supersededBy)
  if (!reviewed.ok) return failureFromError(reviewed.error)
  return response(reviewed)
}

async function handleSynthesize(request: Request, service: MindService): Promise<Response> {
  const body = await readJsonBody(request)
  if (body === undefined) return failure('INVALID_BODY', '请求体必须是 JSON 对象')
  const title = typeof body.title === 'string' ? body.title : ''
  const unitIds = Array.isArray(body.unitIds)
    ? body.unitIds.filter((entry): entry is string => typeof entry === 'string' && entry.trim() !== '')
    : undefined
  const tags = Array.isArray(body.tags)
    ? body.tags.filter((entry): entry is string => typeof entry === 'string' && entry.trim() !== '')
    : undefined
  const synthesized = await service.synthesize({
    title,
    ...(typeof body.slug === 'string' ? { slug: body.slug } : {}),
    ...(typeof body.summary === 'string' ? { summary: body.summary } : {}),
    ...(typeof body.whenToUse === 'string' ? { whenToUse: body.whenToUse } : {}),
    ...(unitIds === undefined ? {} : { unitIds }),
    ...(typeof body.query === 'string' ? { query: body.query } : {}),
    ...(tags === undefined ? {} : { tags }),
    ...(typeof body.scope === 'string' ? { scope: body.scope } : {}),
    ...(body.autoApprove === true ? { autoApprove: true } : {}),
  }, HUMAN_ACTOR, { allowAutoApprove: true })
  if (!synthesized.ok) return failureFromError(synthesized.error)
  return response(synthesized)
}

async function handleGraph(service: MindService): Promise<Response> {
  const graph = await service.graph()
  return response({ ok: true, nodes: graph.nodes, edges: graph.edges })
}

/** Register all routes; returns an async disposer. */
export function registerMindRoutes(connection: ConnectionLike, service: MindService): () => Promise<void> {
  const register = connection.fetch?.register
  if (typeof register !== 'function') return async () => {}
  const safe = (handler: () => Promise<Response>): Promise<Response> => handler().catch(cause => failure('INTERNAL', errorText(cause), 500))
  const routes: FetchRoute[] = [
    { path: '/api/pm-mind/overview', methods: ['GET'], requestBody: 'buffered', fetch: () => safe(() => handleOverview(service)) },
    { path: '/api/pm-mind/units', methods: ['GET'], requestBody: 'buffered', fetch: request => safe(() => handleUnits(request, service)) },
    {
      path: '/api/pm-mind/unit',
      methods: ['GET', 'POST'],
      requestBody: 'buffered',
      fetch: request => safe(() => (request.method === 'POST' ? handleCreate(request, service) : handleUnit(request, service))),
    },
    { path: '/api/pm-mind/update', methods: ['POST'], requestBody: 'buffered', fetch: request => safe(() => handleUpdate(request, service)) },
    { path: '/api/pm-mind/review', methods: ['POST'], requestBody: 'buffered', fetch: request => safe(() => handleReview(request, service)) },
    { path: '/api/pm-mind/synthesize', methods: ['POST'], requestBody: 'buffered', fetch: request => safe(() => handleSynthesize(request, service)) },
    { path: '/api/pm-mind/graph', methods: ['GET'], requestBody: 'buffered', fetch: () => safe(() => handleGraph(service)) },
    { path: '/api/pm-mind/episodes', methods: ['GET'], requestBody: 'buffered', fetch: () => safe(() => handleEpisodes(service)) },
    { path: '/api/pm-mind/episode', methods: ['GET'], requestBody: 'buffered', fetch: request => safe(() => handleEpisode(request, service)) },
  ]
  const disposers: Array<() => Promise<void>> = []
  for (const route of routes) disposers.push(register(route))
  return async () => {
    await Promise.all(disposers.map(dispose => dispose()))
  }
}
