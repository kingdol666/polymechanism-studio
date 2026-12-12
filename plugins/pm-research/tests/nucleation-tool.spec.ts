/** pm_nucleation_analyze: grouped POM/SGR table -> mechanism verdicts. */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { PmResearchEngine } from '../src/service.ts'
import { registerScienceTools } from '../src/tools-science.ts'

interface RegisteredTool {
  readonly name: string
  execute(args: unknown, exec: unknown): Promise<unknown>
}

const roots: string[] = []

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'pm-nucleation-tool-'))
  roots.push(root)
  return root
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

function register(engine: PmResearchEngine): Map<string, RegisteredTool> {
  const tools = new Map<string, RegisteredTool>()
  const ctx = {
    inject: (_names: string[], callback: (scope: unknown) => void) => {
      callback({ tools: { register: (tool: RegisteredTool) => { tools.set(tool.name, tool); return () => {} } } })
    },
  } as unknown as Context
  registerScienceTools(ctx, engine)
  return tools
}

function execFor(root: string): unknown {
  return {
    agent: { session: { header: { cwd: root, agentPreset: 'polymer-characterization' } } },
    signal: new AbortController().signal,
  }
}

const POM_TABLE = [
  'sample,time_min,radius_um,density_per_mm2',
  'PLA,0,2.000,100',
  'PLA,2,10.000,100',
  'PLA,4,18.000,100',
  'PLA,6,26.000,100',
  'PLA,8,34.000,100',
  'PLA+phSQ,0,2.000,200',
  'PLA+phSQ,2,10.000,200',
  'PLA+phSQ,4,18.000,200',
  'PLA+phSQ,6,26.000,200',
  'PLA+phSQ,8,34.000,200',
  'PLA+plasticizer,0,2.000,100',
  'PLA+plasticizer,2,18.000,100',
  'PLA+plasticizer,4,34.000,100',
  'PLA+plasticizer,6,50.000,100',
  'PLA+plasticizer,8,66.000,100',
  '',
].join('\n')

describe('nucleation tool', () => {
  it('separates heterogeneous nucleation from growth acceleration', async () => {
    const root = await tempRoot()
    const engine = PmResearchEngine.open(join(root, 'pm'))
    const project = await engine.createProject({ title: '成核判别', question: 'phSQ 如何成核', domain: 'generic-polymer' }, 'test')
    await mkdir(join(root, 'data'), { recursive: true })
    await writeFile(join(root, 'data', 'pom.csv'), POM_TABLE, 'utf8')
    const tool = register(engine).get('pm_nucleation_analyze')
    expect(tool).toBeDefined()
    const result = await tool!.execute({
      projectId: project.id,
      dataPath: 'data/pom.csv',
      reference: 'PLA',
    }, execFor(root)) as {
      ok: boolean
      data?: {
        analysis: {
          comparisons: { sample: string; verdict: string }[]
          samples: { sample: string; growthRateUmPerMin: number }[]
          summary: { verdict: string }
        }
        evidence: { id: string } | null
      }
    }
    expect(result.ok, JSON.stringify(result)).toBe(true)
    const analysis = result.data?.analysis
    expect(analysis?.summary.verdict).toBe('mixed')
    expect(analysis?.comparisons.find(item => item.sample === 'PLA+phSQ')?.verdict)
      .toBe('heterogeneous-nucleation')
    expect(analysis?.comparisons.find(item => item.sample === 'PLA+plasticizer')?.verdict)
      .toBe('growth-dominated')
    expect(analysis?.samples.find(item => item.sample === 'PLA')?.growthRateUmPerMin).toBeCloseTo(4, 3)
    expect(result.data?.evidence?.id).toMatch(/^EV-/u)
  }, 60_000)

  it('refuses a density column that does not exist instead of pretending N was measured', async () => {
    const root = await tempRoot()
    const engine = PmResearchEngine.open(join(root, 'pm'))
    const project = await engine.createProject({ title: '成核判别', question: 'q', domain: 'generic-polymer' }, 'test')
    await mkdir(join(root, 'data'), { recursive: true })
    await writeFile(join(root, 'data', 'pom.csv'), POM_TABLE, 'utf8')
    const tool = register(engine).get('pm_nucleation_analyze')!
    const result = await tool.execute({
      projectId: project.id,
      dataPath: 'data/pom.csv',
      densityColumn: 'missing_column',
    }, execFor(root)) as { ok: boolean; error?: { code?: string } }
    expect(result.ok).toBe(false)
    expect(result.error?.code).toBe('INVALID_ARGUMENT')
  }, 60_000)
})
