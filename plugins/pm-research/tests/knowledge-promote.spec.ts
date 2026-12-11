/** Approved knowledge cards must reach the KB with back-links and honest
 * degradation when dsh-kb-rag is absent. */

import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { PmResearchEngine } from '../src/service.ts'
import { registerKnowledgeTools } from '../src/tools-knowledge.ts'

interface RegisteredTool {
  execute(args: unknown, exec: unknown): Promise<unknown>
}

const roots: string[] = []

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'pm-knowledge-promote-'))
  roots.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of roots.splice(0)) await rm(dir, { recursive: true, force: true })
})

function register(engine: PmResearchEngine, kb?: (args: unknown, exec: unknown) => Promise<unknown>): Map<string, RegisteredTool> {
  const tools = new Map<string, RegisteredTool>()
  const ctx = {
    inject: (_names: string[], callback: (scope: unknown) => void) => {
      callback({
        tools: {
          register: (tool: RegisteredTool) => { tools.set(tool.name, tool); return () => {} },
          get: (name: string) => (name === 'kb_ingest' && kb !== undefined ? { execute: kb } : undefined),
        },
      })
    },
  } as unknown as Context
  registerKnowledgeTools(ctx, engine)
  return tools
}

function execFor(root: string, preset: string): unknown {
  return {
    agent: { session: { header: { cwd: root, agentPreset: preset } } },
    signal: new AbortController().signal,
  }
}

describe('knowledge promotion', () => {
  it('approve writes the card file, ingests it with back-link tags, and records the path', async () => {
    const dir = await tempDir()
    const engine = PmResearchEngine.open(join(dir, 'pm'))
    const project = await engine.createProject({ title: 'PLA 结晶', question: 'phSQ 如何成核？', domain: 'generic-polymer' }, 'preset:polymer-scientist')
    const calls: Array<Record<string, unknown>> = []
    const tools = register(engine, async args => {
      calls.push(args as Record<string, unknown>)
      return { ok: true, added: 1, chunks: 1 }
    })
    const proposed = await tools.get('pm_knowledge_propose')!.execute({
      scope: 'project',
      kind: 'decision',
      title: 'phSQ 异相成核主导',
      body: 't½ 降低 + Xc 提高而球晶生长速率不变，支持异相成核。',
      projectId: project.id,
      domain: 'generic-polymer',
      links: { evidenceIds: ['EV-1', 'EV-2'] },
    }, execFor(dir, 'polymer-scientist')) as { ok?: boolean; data?: { card?: { id?: string; projectId?: string; links?: { evidenceIds?: string[] } } } }
    expect(proposed.ok).toBe(true)
    const cardId = proposed.data?.card?.id
    expect(cardId).toBeTypeOf('string')
    expect(proposed.data?.card?.projectId).toBe(project.id)
    expect(proposed.data?.card?.links?.evidenceIds).toEqual(['EV-1', 'EV-2'])

    const reviewed = await tools.get('pm_knowledge_review')!.execute({
      cardId,
      decision: 'approve',
      rationale: '证据链完整',
    }, execFor(dir, 'polymer-reviewer')) as {
      ok?: boolean
      data?: { card?: { status?: string; kbPath?: string; promotedAt?: string; promotedError?: string }; promotion?: { ok?: boolean } }
    }
    expect(reviewed.ok).toBe(true)
    expect(reviewed.data?.card?.status).toBe('approved')
    expect(reviewed.data?.promotion?.ok).toBe(true)
    const kbPath = reviewed.data?.card?.kbPath
    expect(kbPath).toContain('knowledge-cards')
    expect(reviewed.data?.card?.promotedAt).toBeTypeOf('string')
    expect(reviewed.data?.card?.promotedError).toBeUndefined()
    const saved = await readFile(kbPath ?? '', 'utf8')
    expect(saved).toContain('phSQ 异相成核主导')
    expect(saved).toContain(`来源项目：${project.id}`)
    expect(saved).toContain('EV-1, EV-2')

    expect(calls[0]).toMatchObject({ paths: [kbPath] })
    const tags = calls[0]?.tags as string[]
    expect(tags).toContain('knowledge-card')
    expect(tags).toContain('kind:decision')
    expect(tags).toContain('scope:project')
    expect(tags).toContain(`project:${project.id}`)
    expect(tags).toContain('domain:generic-polymer')
  })

  it('keeps the approval when dsh-kb-rag is unavailable and records why', async () => {
    const dir = await tempDir()
    const engine = PmResearchEngine.open(join(dir, 'pm'))
    const tools = register(engine)
    const proposed = await tools.get('pm_knowledge_propose')!.execute({
      scope: 'global',
      kind: 'pitfall',
      title: 'TGA 时间列单位陷阱',
      body: '分钟列按秒解释会把 %/min 放大 60 倍。',
    }, execFor(dir, 'polymer-scientist')) as { data?: { card?: { id?: string } } }
    const cardId = proposed.data?.card?.id
    const reviewed = await tools.get('pm_knowledge_review')!.execute({
      cardId,
      decision: 'approve',
      rationale: '方法陷阱成立',
    }, execFor(dir, 'polymer-reviewer')) as {
      ok?: boolean
      data?: { card?: { status?: string; kbPath?: string; promotedError?: string }; promotion?: { ok?: boolean; skipped?: string } }
    }
    expect(reviewed.ok).toBe(true)
    expect(reviewed.data?.card?.status).toBe('approved')
    expect(reviewed.data?.promotion?.ok).toBe(false)
    expect(String(reviewed.data?.promotion?.skipped)).toContain('not installed')
    expect(reviewed.data?.card?.kbPath).toContain('knowledge-cards')
    expect(String(reviewed.data?.card?.promotedError)).toContain('not installed')
  })

  it('rejects a proposal whose project does not exist', async () => {
    const dir = await tempDir()
    const engine = PmResearchEngine.open(join(dir, 'pm'))
    const tools = register(engine)
    const refused = await tools.get('pm_knowledge_propose')!.execute({
      scope: 'project',
      kind: 'fact',
      title: 'x',
      body: 'y',
      projectId: 'PR-404',
    }, execFor(dir, 'polymer-scientist')) as { ok?: boolean; error?: { code?: string } }
    expect(refused.ok).toBe(false)
    expect(refused.error?.code).toBe('PROJECT_NOT_FOUND')
  })
})
