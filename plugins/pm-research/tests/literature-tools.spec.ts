/** Literature tools: polymer rubric determinism, permissions, download path safety. */

import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { registerLiteratureTools } from '../src/tools-literature.ts'

interface RegisteredTool {
  readonly name: string
  execute(args: unknown, exec: unknown): Promise<unknown>
}

const roots: string[] = []

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'pm-literature-tools-'))
  roots.push(root)
  return root
}

afterEach(async () => {
  const { rm } = await import('node:fs/promises')
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

function register(
  kbIngest?: (args: unknown, exec: unknown) => Promise<unknown>,
  evidence?: (args: unknown, exec: unknown) => Promise<unknown>,
): Map<string, RegisteredTool> {
  const tools = new Map<string, RegisteredTool>()
  const ctx = {
    inject: (_names: string[], callback: (scope: unknown) => void) => {
      callback({
        tools: {
          register: (tool: RegisteredTool) => { tools.set(tool.name, tool); return () => {} },
          get: (name: string) => {
            if (name === 'kb_ingest' && kbIngest !== undefined) return { execute: kbIngest }
            if (name === 'pm_evidence_record' && evidence !== undefined) return { execute: evidence }
            return undefined
          },
        },
      })
    },
  } as unknown as Context
  registerLiteratureTools(ctx)
  return tools
}

function execFor(root: string, preset: string): unknown {
  return {
    agent: { session: { header: { cwd: root, agentPreset: preset } } },
    signal: new AbortController().signal,
  }
}

const POLYMER_PAPER = {
  doi: '10.1021/ma501634q',
  title: 'Biaxial stretching induced orientation and birefringence in PVA films',
  venue: 'Macromolecules',
  year: 2015,
  citedByCount: 48,
  oaStatus: 'closed',
  topics: ['Polymer science'],
}

describe('literature tool surface', () => {
  it('registers the three retrieval tools', () => {
    const tools = register()
    expect(tools.has('pm_literature_search')).toBe(true)
    expect(tools.has('pm_literature_screen')).toBe(true)
    expect(tools.has('pm_literature_download')).toBe(true)
  })

  it('denies a preset outside the permission matrix (denied-closed)', async () => {
    const tools = register()
    const root = await tempRoot()
    const result = await tools.get('pm_literature_screen')!.execute(
      { candidates: [POLYMER_PAPER] },
      execFor(root, 'polymer-reviewer'),
    )
    expect(result).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } })
  })

  it('denies an unattributed session (denied-closed)', async () => {
    const tools = register()
    const root = await tempRoot()
    const result = await tools.get('pm_literature_search')!.execute(
      { query: 'biaxial stretching PVA' },
      execFor(root, 'unknown-preset'),
    )
    expect(result).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } })
  })

  it('rejects an empty candidate list before reaching the engine', async () => {
    const tools = register()
    const root = await tempRoot()
    const result = await tools.get('pm_literature_screen')!.execute(
      { candidates: [] },
      execFor(root, 'polymer-literature'),
    )
    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_ARGUMENT' } })
  })

  it('rejects a download target outside the workspace fence', async () => {
    const tools = register()
    const root = await tempRoot()
    const result = await tools.get('pm_literature_download')!.execute(
      { doi: '10.1021/ma501634q', targetPath: join(root, 'outside', '..', '..', 'escaped') },
      execFor(root, 'polymer-literature'),
    )
    expect(result).toMatchObject({ ok: false })
    const error = (result as { error?: { code?: string } }).error
    expect(String(error?.code ?? error?.message ?? '')).toMatch(/DATA_OUTSIDE_WORKSPACE|PATH|ESCAPE|resolve/i)
  })

  it('scores the polymer rubric deterministically through the real science bridge', async () => {
    const tools = register()
    const root = await tempRoot()
    const exec = execFor(root, 'polymer-literature')
    const first = await tools.get('pm_literature_screen')!.execute({ candidates: [POLYMER_PAPER] }, exec)
    const second = await tools.get('pm_literature_screen')!.execute({ candidates: [POLYMER_PAPER] }, exec)
    expect(first).toMatchObject({ ok: true })
    expect(second).toEqual(first)
    const data = (first as { data?: { candidates?: { screen?: { total?: number; grade?: string; breakdown?: Record<string, number> }[] } } }).data
    const screen = data?.candidates?.[0]?.screen
    expect(screen?.grade).toBe('core')
    expect(screen?.total ?? 0).toBeGreaterThanOrEqual(70)
    expect(screen?.breakdown?.venue).toBe(35)
    expect(screen?.breakdown?.topic).toBe(15)
    expect(screen?.breakdown?.availability).toBeGreaterThanOrEqual(6)
  })

  it('ranks a domain paper far above an off-domain paper', async () => {
    const tools = register()
    const root = await tempRoot()
    const offDomain = {
      doi: '10.1000/off-domain',
      title: 'A random note about inorganic catalysts',
      venue: 'Unknown Journal',
      year: 1998,
      citedByCount: 0,
      topics: [],
    }
    const result = await tools.get('pm_literature_screen')!.execute(
      { candidates: [POLYMER_PAPER, offDomain] },
      execFor(root, 'polymer-scientist'),
    )
    const candidates = (result as { data?: { candidates?: { doi?: string; screen?: { total?: number; grade?: string } }[] } }).data?.candidates ?? []
    expect(candidates).toHaveLength(2)
    expect(candidates[0]?.doi).toBe(POLYMER_PAPER.doi)
    expect(candidates[0]?.screen?.grade).toBe('core')
    expect(candidates[1]?.screen?.grade).toBe('reference')
  })

  it('scores identically to the shipped polymer profile config (config-driven rubric)', async () => {
    const tools = register()
    const root = await tempRoot()
    const exec = execFor(root, 'polymer-literature')
    const result = await tools.get('pm_literature_screen')!.execute({ candidates: [POLYMER_PAPER] }, exec)
    const screen = (result as { data?: { candidates?: { screen?: { total?: number; breakdown?: Record<string, number>; reasons?: string[] } }[] } }).data?.candidates?.[0]?.screen
    // The shipped config/literature-profile.polymer.yml mirrors the built-in
    // tables, so the breakdown must match the documented rubric exactly.
    expect(screen?.breakdown).toEqual({ venue: 35, topic: 15, lexicon: 30, quality: 10, freshness: 2, availability: 6 })
    expect(screen?.total).toBe(98)
    expect(screen?.reasons?.join(' ')).toContain('tier=a')
  })

  it('pm_kb_note saves the note and reports DOMAIN_REQUIRED as a skip, not a failure', async () => {
    const tools = register(async () => ({
      ok: false, code: 'DOMAIN_REQUIRED', message: '缺少 domain 或 kb_root', available: [],
    }))
    const root = await tempRoot()
    const result = await tools.get('pm_kb_note')!.execute(
      { text: 'C10 t1/2 = 830 min; 机理为晶体完善而非结晶度增长。', title: 'vitrimer 锚点' },
      execFor(root, 'polymer-literature'),
    )
    expect(result).toMatchObject({ ok: true })
    const data = (result as { data?: { path?: string; kbIngest?: { ok?: boolean; skipped?: string } } }).data
    expect(data?.path).toContain(join('literature', 'notes'))
    expect(data?.kbIngest?.ok).toBe(false)
    expect(String(data?.kbIngest?.skipped)).toContain('DOMAIN_REQUIRED')
    const { readFile } = await import('node:fs/promises')
    const saved = await readFile(data?.path ?? '', 'utf8')
    expect(saved).toContain('t1/2 = 830 min')
  })

  it('pm_kb_note reports an indexed note when kb_ingest accepts the file', async () => {
    const tools = register(async () => ({ ok: true, added: 1, chunks: 2 }))
    const root = await tempRoot()
    const result = await tools.get('pm_kb_note')!.execute(
      { text: 'WAXS 量程判据 q∈[0.05,60] nm⁻¹。' },
      execFor(root, 'polymer-literature'),
    )
    expect(result).toMatchObject({ ok: true })
    const kbIngest = (result as { data?: { kbIngest?: { ok?: boolean } } }).data?.kbIngest
    expect(kbIngest?.ok).toBe(true)
  })

  it('passes tags and kbRoot to kb_ingest and records project evidence when asked', async () => {
    const ingestCalls: Array<Record<string, unknown>> = []
    const evidenceCalls: Array<Record<string, unknown>> = []
    const tools = register(
      async args => {
        ingestCalls.push(args as Record<string, unknown>)
        return { ok: true, added: 1, chunks: 1 }
      },
      async args => {
        evidenceCalls.push(args as Record<string, unknown>)
        return { ok: true, data: { evidence: { id: 'EV-9' }, deduped: false } }
      },
    )
    const root = await tempRoot()
    const result = await tools.get('pm_kb_note')!.execute(
      {
        text: 'C10 vitrimer t1/2 = 830 min，热定型后晶体完善。',
        title: 'vitrimer 锚点',
        tags: ['vitrimer', 'kinetics'],
        kbRoot: '.kb-papers',
        projectId: 'PR-9',
      },
      execFor(root, 'polymer-literature'),
    )
    expect(result).toMatchObject({
      ok: true,
      data: {
        tags: ['vitrimer', 'kinetics'],
        projectId: 'PR-9',
        evidence: { ok: true, evidenceId: 'EV-9' },
      },
    })
    expect(ingestCalls[0]).toMatchObject({
      paths: [expect.stringMatching(/literature[\\/]notes/u)],
      tags: ['vitrimer', 'kinetics'],
      kb_root: '.kb-papers',
    })
    expect(evidenceCalls[0]).toMatchObject({
      projectId: 'PR-9',
      polarity: 'neutral',
      strength: 'weak',
      sourceType: 'file',
    })
    expect(String(evidenceCalls[0]?.claimSupport)).toContain('vitrimer 锚点')
  })

  it('keeps the note when evidence recording is unavailable or denied', async () => {
    const tools = register(async () => ({ ok: true, added: 1, chunks: 1 }))
    const root = await tempRoot()
    const result = await tools.get('pm_kb_note')!.execute(
      { text: 'PLA 结晶度 24.8%。', title: 'PLA 锚点', projectId: 'PR-9' },
      execFor(root, 'polymer-scientist'),
    )
    expect(result).toMatchObject({ ok: true })
    const evidence = (result as { data?: { evidence?: { ok?: boolean; skipped?: string } } }).data?.evidence
    expect(evidence?.ok).toBe(false)
    expect(String(evidence?.skipped)).toContain('pm_evidence_record')
  })
})
