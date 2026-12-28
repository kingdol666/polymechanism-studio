import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { registerMindRoutes } from '../src/routes.ts'
import { MindService } from '../src/service.ts'
import { MindVault } from '../src/vault.ts'

const roots: string[] = []

interface RegisteredRoute {
  readonly path: string
  readonly methods: readonly string[]
  readonly fetch: (request: Request) => Promise<Response>
}

async function fixture(): Promise<{ routes: RegisteredRoute[]; service: MindService; vault: MindVault }> {
  const root = await mkdtemp(join(tmpdir(), 'mind-routes-'))
  roots.push(root)
  const vault = new MindVault(join(root, 'research-mind'))
  const service = new MindService(vault, {
    refreshSkills: async () => ({ active: [], registered: [], withdrawn: [], skipped: [] }),
    listSkillNames: async () => [],
  })
  const routes: RegisteredRoute[] = []
  const connection = {
    fetch: {
      register(route: RegisteredRoute) {
        routes.push(route)
        return async () => {}
      },
    },
  }
  registerMindRoutes(connection, service)
  return { routes, service, vault }
}

function route(routes: RegisteredRoute[], path: string, method: string): RegisteredRoute {
  const found = routes.find(item => item.path === path && item.methods.includes(method))
  if (found === undefined) throw new Error(`missing route ${method} ${path}`)
  return found
}

async function call(routes: RegisteredRoute[], path: string, method: 'GET' | 'POST', body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const url = `http://127.0.0.1${path}`
  const request = new Request(url, {
    method,
    ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  })
  const response = await route(routes, path.split('?')[0] ?? path, method).fetch(request)
  return { status: response.status, body: await response.json() as Record<string, unknown> }
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

describe('/api/pm-mind routes', () => {
  it('creates, lists, reads, updates (with revision), reviews, synthesizes and graphs', async () => {
    const { routes, service } = await fixture()
    expect(routes.map(item => `${item.methods.join(',')} ${item.path}`).sort()).toEqual([
      'GET /api/pm-mind/episode',
      'GET /api/pm-mind/episodes',
      'GET /api/pm-mind/graph',
      'GET /api/pm-mind/overview',
      'GET /api/pm-mind/units',
      'GET,POST /api/pm-mind/unit',
      'POST /api/pm-mind/review',
      'POST /api/pm-mind/synthesize',
      'POST /api/pm-mind/update',
    ])

    const created = await call(routes, '/api/pm-mind/unit', 'POST', {
      type: 'paradigm', title: '竞争假设判别', summary: '结论前排除竞争假设', steps: ['列出竞争假设'], tags: ['mechanism'],
    })
    expect(created.status).toBe(200)
    expect(created.body.ok).toBe(true)
    const unit = created.body.unit as { id: string }
    const rev = created.body.rev as string
    expect(unit.id).toMatch(/^PD-/u)

    const duplicate = await call(routes, '/api/pm-mind/unit', 'POST', {
      type: 'paradigm', title: '竞争假设判别', summary: '结论前排除竞争假设',
    })
    expect(duplicate.status).toBe(409)
    expect((duplicate.body.error as { code: string }).code).toBe('DUPLICATE_UNIT')

    const listed = await call(routes, '/api/pm-mind/units?type=paradigm&status=candidate', 'GET')
    expect(listed.status).toBe(200)
    expect((listed.body.units as unknown[]).length).toBe(1)
    const badFilter = await call(routes, '/api/pm-mind/units?type=bogus', 'GET')
    expect(badFilter.status).toBe(400)

    const read = await call(routes, `/api/pm-mind/unit?id=${unit.id}`, 'GET')
    expect(read.status).toBe(200)
    expect(read.body.rev).toBe(rev)
    expect((read.body.unit as { title: string }).title).toBe('竞争假设判别')
    const badId = await call(routes, '/api/pm-mind/unit?id=../etc/passwd', 'GET')
    expect(badId.status).toBe(400)
    expect((badId.body.error as { code: string }).code).toBe('INVALID_ID')

    const stale = await call(routes, '/api/pm-mind/update', 'POST', { id: unit.id, expectedRev: '0000000000000000', patch: { title: '新标题' } })
    expect(stale.status).toBe(409)
    expect((stale.body.error as { code: string }).code).toBe('REVISION_CONFLICT')
    expect(stale.body.currentRev).toBe(rev)
    const noRev = await call(routes, '/api/pm-mind/update', 'POST', { id: unit.id, patch: { title: '新标题' } })
    expect(noRev.status).toBe(400)

    const updated = await call(routes, '/api/pm-mind/update', 'POST', { id: unit.id, expectedRev: rev, patch: { title: '新标题', checks: ['是否声明 excludedCompetitors'] } })
    expect(updated.status).toBe(200)
    const newRev = updated.body.rev as string
    expect(newRev).not.toBe(rev)

    const rejectWithoutNote = await call(routes, '/api/pm-mind/review', 'POST', { id: unit.id, action: 'reject' })
    expect(rejectWithoutNote.status).toBe(400)
    const approved = await call(routes, '/api/pm-mind/review', 'POST', { id: unit.id, action: 'approve' })
    expect(approved.status).toBe(200)
    expect((approved.body.unit as { status: string }).status).toBe('active')

    const synthesized = await call(routes, '/api/pm-mind/synthesize', 'POST', {
      title: '竞争假设检查流程', slug: 'mind-competing-check', unitIds: [unit.id], autoApprove: true,
    })
    expect(synthesized.status).toBe(200)
    expect((synthesized.body.skill as { status: string }).status).toBe('active')
    expect(synthesized.body.preview as string).toContain('# 竞争假设检查流程')

    const overview = await call(routes, '/api/pm-mind/overview', 'GET')
    expect(overview.status).toBe(200)
    const stats = overview.body.stats as { total: number; counts: { skill: { active: number } } }
    expect(stats.total).toBe(2)
    expect(stats.counts.skill.active).toBe(1)
    expect(overview.body.learning).toMatchObject({ episodes: 0, signals: 0, unreflected: 0, autoLearned: 0, applied: 0 })

    // Learning trace: episodes list, per-episode signals, validation.
    expect((await call(routes, '/api/pm-mind/episodes', 'GET')).status).toBe(200)
    expect((await call(routes, '/api/pm-mind/episode?session=none-1', 'GET')).status).toBe(404)
    expect((await call(routes, '/api/pm-mind/episode?session=../etc', 'GET')).status).toBe(400)
    await service.episodes.append('sess-1', { kind: 'qc-flag', tool: 'pm_data_qc', title: 'QC WARN', detail: 'gap' })
    const episode = await call(routes, '/api/pm-mind/episode?session=sess-1', 'GET')
    expect(episode.status).toBe(200)
    expect(episode.body.episode).toMatchObject({ sessionId: 'sess-1', unreflected: 1, byKind: { 'qc-flag': 1 } })
    expect((episode.body.signals as Array<{ id: string; kind: string }>)[0]).toMatchObject({ kind: 'qc-flag', sessionId: 'sess-1' })
    expect((await call(routes, '/api/pm-mind/episodes', 'GET')).body.learning).toMatchObject({ episodes: 1, signals: 1, unreflected: 1 })

    const graph = await call(routes, '/api/pm-mind/graph', 'GET')
    expect(graph.status).toBe(200)
    expect((graph.body.nodes as unknown[]).length).toBe(2)
    const edges = graph.body.edges as Array<{ from: string; to: string; relation: string }>
    expect(edges).toContainEqual(expect.objectContaining({ relation: 'composedOf', to: unit.id }))

    const badBody = await call(routes, '/api/pm-mind/update', 'POST', 'not-an-object' as unknown)
    expect(badBody.status).toBe(400)
  })
})
