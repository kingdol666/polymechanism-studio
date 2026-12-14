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
})
