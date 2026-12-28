/** Core pm tools: project-domain registry validation and evidence pagination.
 * Both behaviours were acceptance findings (T4 domain enum mismatch, T17
 * oversized evidence responses) and must stay pinned. */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { PmResearchEngine } from '../src/service.ts'
import { registerPmTools } from '../src/tools.ts'

interface RegisteredTool {
  execute(args: unknown, exec: unknown): Promise<unknown>
}

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

function registerCore(engine: PmResearchEngine): Map<string, RegisteredTool> {
  const tools = new Map<string, RegisteredTool>()
  const ctx = {
    inject: (_names: string[], callback: (scope: unknown) => void) => {
      callback({ tools: { register: (tool: RegisteredTool) => { tools.set(tool.name, tool); return () => {} } } })
    },
  } as unknown as Context
  registerPmTools(ctx, engine)
  return tools
}

function parse(value: unknown): Record<string, unknown> {
  return typeof value === 'string' ? JSON.parse(value) : value as Record<string, unknown>
}

function execFor(root: string): unknown {
  return {
    agent: { session: { header: { cwd: root, agentPreset: 'polymer-scientist' } } },
    signal: new AbortController().signal,
  }
}

describe('pm core tool contract', () => {
  it('accepts a workspace-registered domain and rejects an unknown one', async () => {
    const root = await mkdtemp(join(tmpdir(), 'pm-core-tools-'))
    roots.push(root)
    const home = join(root, 'home')
    const workspace = join(root, 'ws')
    await mkdir(home, { recursive: true })
    await mkdir(join(workspace, 'domains', 'pla-phsq'), { recursive: true })
    await writeFile(join(workspace, 'domains', 'pla-phsq', 'domain.json'), JSON.stringify({
      id: 'pla-phsq', name: 'PLA/phSQ 结晶', kbRoot: '.kb-papers-pla',
    }), 'utf8')
    const engine = PmResearchEngine.open(home)
    const tools = registerCore(engine)
    const create = tools.get('pm_project_create')
    if (create === undefined) throw new Error('pm_project_create not registered')

    // Registered domain binds the project to the same id the router uses.
    const created = parse(await create.execute({
      title: 'PLA/phSQ 结晶动力学', question: 'phSQ 是否通过异相成核加速结晶',
      domain: 'pla-phsq', actor: 'polymer-scientist', preset: 'polymer-scientist',
    }, execFor(workspace)))
    expect((created.data as Record<string, unknown>).project).toMatchObject({ domain: 'pla-phsq' })

    // Unknown domain in a populated registry is refused with the usable list.
    const refused = parse(await create.execute({
      title: 'x', question: 'y', domain: 'unregistered-domain',
      actor: 'polymer-scientist', preset: 'polymer-scientist',
    }, execFor(workspace)))
    expect((refused.error as Record<string, unknown>).code).toBe('DOMAIN_NOT_REGISTERED')
    expect(String((refused.error as Record<string, unknown>).hint)).toContain('pla-phsq')

    // A workspace without a registry keeps the built-in ids working.
    const plain = join(root, 'plain')
    await mkdir(plain, { recursive: true })
    const builtin = parse(await create.execute({
      title: 'generic', question: 'q', domain: 'generic-polymer',
      actor: 'polymer-scientist', preset: 'polymer-scientist',
    }, execFor(plain)))
    expect((builtin.data as Record<string, unknown>).project).toMatchObject({ domain: 'generic-polymer' })

    // Malformed ids fail fast.
    const malformed = parse(await create.execute({
      title: 'bad', question: 'q', domain: 'Not A Domain',
      actor: 'polymer-scientist', preset: 'polymer-scientist',
    }, execFor(plain)))
    expect((malformed.error as Record<string, unknown>).code).toBe('INVALID_ARGUMENT')
  })

  it('pages the evidence ledger and reads selected ids without dropping payloads', async () => {
    const root = await mkdtemp(join(tmpdir(), 'pm-core-ev-'))
    roots.push(root)
    const home = join(root, 'home')
    const workspace = join(root, 'ws')
    await mkdir(home, { recursive: true })
    await mkdir(workspace, { recursive: true })
    const engine = PmResearchEngine.open(home)
    const tools = registerCore(engine)
    const query = tools.get('pm_evidence_query')
    if (query === undefined) throw new Error('pm_evidence_query not registered')

    const project = await engine.createProject({
      title: '分页用例', question: 'q', domain: 'generic-polymer',
    }, 'human:pi')
    const ids: string[] = []
    for (let index = 0; index < 5; index += 1) {
      const record = await engine.recordEvidence(project.id, {
        claimSupport: `claim ${index}`,
        polarity: 'supports',
        strength: 'moderate',
        sourceRef: { type: 'file', ref: `run/${index}.csv` },
        payload: { index, big: 'x'.repeat(200) },
        recordedBy: 'preset:polymer-characterization',
      })
      ids.push((record as { evidence: { id: string } }).evidence.id)
    }

    const page = parse(await query.execute({
      projectId: project.id, limit: 2, offset: 1,
      actor: 'polymer-scientist', preset: 'polymer-scientist',
    }, execFor(workspace)))
    const data = page.data as Record<string, unknown>
    expect(data.total).toBe(5)
    expect(data.returned).toBe(2)
    expect(data.offset).toBe(1)
    expect((data.items as unknown[]).length).toBe(2)

    const byIds = parse(await query.execute({
      projectId: project.id, ids: [ids[3], ids[0]],
      actor: 'polymer-scientist', preset: 'polymer-scientist',
    }, execFor(workspace)))
    const picked = (byIds.data as Record<string, unknown>).items as Array<Record<string, unknown>>
    expect(picked.map(item => item.id).sort()).toEqual([ids[0], ids[3]].sort())
    expect(new Set(picked.map(item => JSON.stringify(item.payload))).size).toBe(2)
  })

  it('rejects unknown evidence IDs in propose, transition and gate checks', async () => {
    const root = await mkdtemp(join(tmpdir(), 'pm-core-bad-ev-'))
    roots.push(root)
    const home = join(root, 'home')
    const workspace = join(root, 'ws')
    await mkdir(home, { recursive: true })
    await mkdir(workspace, { recursive: true })
    const engine = PmResearchEngine.open(home)
    const tools = registerCore(engine)
    const project = await engine.createProject({
      title: '证据 ID 校验', question: 'q', domain: 'generic-polymer',
    }, 'human:pi')
    const ghost = 'EV-6-dead'

    const propose = parse(await tools.get('pm_hypothesis_propose')!.execute({
      projectId: project.id,
      statement: '带有幻觉证据 ID 的假设',
      competitors: [],
      mechanismEdgeIds: [],
      evidenceIds: [ghost],
      preset: 'polymer-scientist',
    }, execFor(workspace))) as { error?: { code?: string; message?: string } }
    expect(propose.error?.code).toBe('INVALID_EVIDENCE_ID')
    expect(propose.error?.message).toContain(ghost)

    const hypothesis = await engine.proposeHypothesis(project.id, {
      statement: '无证据假设', competitors: [], mechanismEdgeIds: [], evidenceIds: [],
    }, 'preset:polymer-scientist')
    const transition = parse(await tools.get('pm_hypothesis_transition')!.execute({
      projectId: project.id,
      hypothesisId: hypothesis.id,
      to: 'conditional',
      rationale: '进入 conditional',
      evidenceIds: [ghost],
      preset: 'polymer-scientist',
    }, execFor(workspace))) as { error?: { code?: string; message?: string } }
    expect(transition.error?.code).toBe('INVALID_EVIDENCE_ID')
    expect(transition.error?.message).toContain(ghost)

    const gate = parse(await tools.get('pm_gate_check')!.execute({
      projectId: project.id,
      kind: 'claim',
      claim: 'x',
      evidenceIds: [ghost],
      preset: 'polymer-scientist',
    }, execFor(workspace))) as { error?: { code?: string; message?: string } }
    expect(gate.error?.code).toBe('INVALID_EVIDENCE_ID')
    expect(gate.error?.message).toContain(ghost)
  })

  it('lists hypotheses with a status filter and counts via pm_hypothesis_query', async () => {
    const root = await mkdtemp(join(tmpdir(), 'pm-core-hyp-query-'))
    roots.push(root)
    const home = join(root, 'home')
    const workspace = join(root, 'ws')
    await mkdir(home, { recursive: true })
    await mkdir(workspace, { recursive: true })
    const engine = PmResearchEngine.open(home)
    const tools = registerCore(engine)
    const project = await engine.createProject({ title: '假设查询', question: 'q', domain: 'generic-polymer' }, 'human:pi')
    await engine.proposeHypothesis(project.id, { statement: '假设一', competitors: [], mechanismEdgeIds: [], evidenceIds: [] }, 'preset:polymer-scientist')
    await engine.proposeHypothesis(project.id, { statement: '假设二', competitors: [], mechanismEdgeIds: [], evidenceIds: [] }, 'preset:polymer-scientist')
    const query = tools.get('pm_hypothesis_query')!
    const all = parse(await query.execute({ projectId: project.id, preset: 'polymer-scientist' }, execFor(workspace))) as {
      ok: boolean; data?: { items: unknown[]; total: number; byStatus: Record<string, number> }
    }
    expect(all.ok).toBe(true)
    expect(all.data?.total).toBe(2)
    expect(all.data?.items).toHaveLength(2)
    expect(all.data?.byStatus.proposed).toBe(2)
    const filtered = parse(await query.execute({ projectId: project.id, status: 'supported', preset: 'polymer-scientist' }, execFor(workspace))) as {
      ok: boolean; data?: { items: unknown[]; total: number }
    }
    expect(filtered.ok).toBe(true)
    expect(filtered.data?.total).toBe(0)
    const missing = parse(await query.execute({ projectId: 'PR-404-nope', preset: 'polymer-scientist' }, execFor(workspace))) as { error?: { code?: string } }
    expect(missing.error?.code).toBe('NOT_FOUND')
    const deniedExec = { agent: { session: { header: { cwd: workspace, agentPreset: 'nobody' } } }, signal: new AbortController().signal }
    const denied = parse(await query.execute({ projectId: project.id }, deniedExec)) as { error?: { code?: string } }
    expect(denied.error?.code).toBe('PERMISSION_DENIED')
  })

  it('pm_knowledge_query filters cards by projectId and domain', async () => {
    const root = await mkdtemp(join(tmpdir(), 'pm-core-kq-'))
    roots.push(root)
    const home = join(root, 'home')
    const workspace = join(root, 'ws')
    await mkdir(home, { recursive: true })
    await mkdir(workspace, { recursive: true })
    const engine = PmResearchEngine.open(home)
    const tools = registerCore(engine)
    const query = tools.get('pm_knowledge_query')!
    await engine.knowledge().propose({ scope: 'project', kind: 'fact', title: '项目卡', body: 'b1', projectId: 'PR-1-aaaa', domain: 'pla-phsq' }, 'test')
    await engine.knowledge().propose({ scope: 'project', kind: 'fact', title: '他项目卡', body: 'b2', projectId: 'PR-2-bbbb', domain: 'pla-phsq' }, 'test')
    await engine.knowledge().propose({ scope: 'project', kind: 'fact', title: '他域卡', body: 'b3', projectId: 'PR-1-aaaa', domain: 'pva' }, 'test')
    const byProject = parse(await query.execute({ projectId: 'PR-1-aaaa', preset: 'polymer-scientist' }, execFor(workspace))) as {
      ok: boolean; data?: { items: Array<{ title: string }>; total: number }
    }
    expect(byProject.ok).toBe(true)
    expect(byProject.data?.total).toBe(2)
    expect((byProject.data?.items ?? []).map(card => card.title).sort()).toEqual(['他域卡', '项目卡'].sort())
    const byDomain = parse(await query.execute({ domain: 'pla-phsq', preset: 'polymer-reviewer' }, execFor(workspace))) as {
      ok: boolean; data?: { items: Array<{ title: string }>; total: number }
    }
    expect(byDomain.ok).toBe(true)
    expect(byDomain.data?.total).toBe(2)
    expect((byDomain.data?.items ?? []).map(card => card.title).sort()).toEqual(['他项目卡', '项目卡'].sort())
  })
})
