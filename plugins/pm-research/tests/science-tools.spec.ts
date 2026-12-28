/** Science tools: real Python analysis, evidence citation, permissions, path safety. */

import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { PmResearchEngine } from '../src/service.ts'
import { checkClaimSupport, registerScienceTools } from '../src/tools-science.ts'

interface RegisteredTool {
  readonly name: string
  execute(args: unknown, exec: unknown): Promise<unknown>
}

const roots: string[] = []

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'pm-science-tools-'))
  roots.push(root)
  return root
}

afterEach(async () => {
  const { rm } = await import('node:fs/promises')
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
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

function execFor(root: string, preset: string): unknown {
  return {
    agent: { session: { header: { cwd: root, agentPreset: preset } } },
    signal: new AbortController().signal,
  }
}

async function writeWaxs(root: string): Promise<string> {
  const dir = join(root, 'data')
  await mkdir(dir, { recursive: true })
  const lines = ['two_theta_deg,intensity']
  for (let i = 0; i < 160; i += 1) {
    const x = 10 + (25 * i) / 159
    const halo = 100 * Math.exp(-((x - 20) ** 2) / (4 * 25))
    const peak = 60 * Math.exp(-((x - 22.5) ** 2) / 4)
    lines.push(`${x.toFixed(4)},${(halo + peak).toFixed(4)}`)
  }
  const path = join(dir, 'waxs.csv')
  await writeFile(path, `${lines.join('\n')}\n`, 'utf8')
  return path
}

async function writeDsc(root: string): Promise<string> {
  const dir = join(root, 'data')
  await mkdir(dir, { recursive: true })
  const lines = ['temperature_C,heat_flow_mW']
  for (let i = 0; i < 400; i += 1) {
    const x = 20 + (200 * i) / 399
    const step = 0.3 / (1 + Math.exp(-(x - 80) / 6))
    const peak = 8 * Math.exp(-((x - 165) ** 2) / (2 * 3.5 ** 2))
    const drift = -0.01 * (x - 120)
    const noise = 0.01 * Math.sin(i * 2.399)
    lines.push(`${x.toFixed(4)},${(-(drift + step + peak) + noise).toFixed(6)}`)
  }
  const path = join(dir, 'dsc.csv')
  await writeFile(path, `${lines.join('\n')}\n`, 'utf8')
  return path
}

describe('science tools', () => {
  it('runs the real WAXS engine, archives the result, and cites evidence', async () => {
    const root = await tempRoot()
    const engine = PmResearchEngine.open(join(root, 'pm'))
    const project = await engine.createProject({ title: 'PVA 验收', question: '取向与结晶', domain: 'pva-optical-film' }, 'test')
    await writeWaxs(root)
    const tools = register(engine)
    const waxs = tools.get('pm_waxs_analyze')
    expect(waxs).toBeDefined()

    const result = await waxs!.execute({
      projectId: project.id,
      dataPath: 'data/waxs.csv',
    }, execFor(root, 'polymer-characterization')) as {
      ok: boolean
      data?: { analysis: { crystallinityIndex: number; peaks: { center2Theta: number }[] }; evidence: { id: string }; artifactPath: string }
    }
    expect(result.ok, JSON.stringify(result)).toBe(true)
    expect(result.data?.analysis.crystallinityIndex).toBeGreaterThan(0.05)
    expect(result.data?.analysis.crystallinityIndex).toBeLessThan(0.25)
    expect(result.data?.analysis.peaks.some(peak => Math.abs(peak.center2Theta - 22.5) < 0.2)).toBe(true)
    expect(result.data?.evidence.id).toMatch(/^EV-/u)
    const ledger = await engine.queryEvidence(project.id)
    expect(ledger).toHaveLength(1)
    expect(ledger[0]?.payload).toMatchObject({ analysis: 'pm_waxs_analyze' })
    const { access } = await import('node:fs/promises')
    await expect(access(result.data!.artifactPath)).resolves.toBeUndefined()
  }, 60_000)

  it('passes the DSC transitionGate override through to the engine', async () => {
    const root = await tempRoot()
    const engine = PmResearchEngine.open(join(root, 'pm'))
    const project = await engine.createProject({ title: 'DSC 判据', question: 'Tg 伪台阶', domain: 'generic-polymer' }, 'test')
    await writeDsc(root)
    const dsc = register(engine).get('pm_dsc_analyze')!
    const exec = execFor(root, 'polymer-characterization')
    const base = await dsc.execute({
      projectId: project.id,
      dataPath: 'data/dsc.csv',
      polymer: 'pla',
      heatingRateCPerMin: 10,
      sampleMassMg: 5,
    }, exec) as { ok: boolean; data?: { analysis: { glassTransition: { midpoint_c: number } | null } } }
    expect(base.ok, JSON.stringify(base)).toBe(true)
    expect(base.data?.analysis.glassTransition?.midpoint_c).toBeCloseTo(80, -0.5)

    const gated = await dsc.execute({
      projectId: project.id,
      dataPath: 'data/dsc.csv',
      polymer: 'pla',
      heatingRateCPerMin: 10,
      sampleMassMg: 5,
      transitionGate: { tgMinAmplitudeSpanFraction: 10 },
    }, exec) as { ok: boolean; data?: { analysis: { glassTransition: unknown } } }
    expect(gated.ok, JSON.stringify(gated)).toBe(true)
    expect(gated.data?.analysis.glassTransition).toBeNull()
  }, 60_000)

  it('uses the committed session preset over the model-supplied hint', async () => {
    const root = await tempRoot()
    const engine = PmResearchEngine.open(join(root, 'pm'))
    const project = await engine.createProject({ title: 't', question: 'q', domain: 'generic-polymer' }, 'test')
    await writeWaxs(root)
    const waxs = register(engine).get('pm_waxs_analyze')!
    const result = await waxs.execute({
      projectId: project.id,
      dataPath: 'data/waxs.csv',
      preset: 'polymer-characterization',
    }, execFor(root, 'polymer-physicist')) as { ok: boolean; error?: { code: string } }
    expect(result.ok).toBe(false)
    expect(result.error?.code).toBe('PERMISSION_DENIED')
  })

  it('rejects data paths outside the session workspace', async () => {
    const root = await tempRoot()
    const engine = PmResearchEngine.open(join(root, 'pm'))
    const project = await engine.createProject({ title: 't', question: 'q', domain: 'generic-polymer' }, 'test')
    const waxs = register(engine).get('pm_waxs_analyze')!
    const result = await waxs.execute({
      projectId: project.id,
      dataPath: '../../secret.csv',
    }, execFor(root, 'polymer-characterization')) as { ok: boolean; error?: { code: string } }
    expect(result.ok).toBe(false)
    expect(result.error?.code).toBe('DATA_OUTSIDE_WORKSPACE')
  })

  it('reads a workspace text source and records literature claims', async () => {
    const root = await tempRoot()
    const engine = PmResearchEngine.open(join(root, 'pm'))
    const project = await engine.createProject({ title: '文献验收', question: '取向', domain: 'pva-optical-film' }, 'test')
    await writeFile(join(root, 'paper.txt'), 'Stretching increases PVA birefringence and orientation.\n', 'utf8')
    const tools = register(engine)
    const read = await tools.get('pm_literature_read')!.execute({
      path: 'paper.txt',
    }, execFor(root, 'polymer-literature')) as { ok: boolean; data?: { text: string } }
    expect(read.ok).toBe(true)
    expect(read.data?.text).toContain('birefringence')

    const extracted = await tools.get('pm_literature_extract')!.execute({
      projectId: project.id,
      sourceType: 'doi',
      sourceRef: '10.1000/acceptance',
      title: 'Acceptance paper',
      claims: [
        { claim: 'Draw ratio raises orientation', polarity: 'supports', strength: 'moderate' },
        { claim: 'PVP compensates PVA birefringence', polarity: 'neutral', strength: 'weak' },
      ],
    }, execFor(root, 'polymer-literature')) as { ok: boolean; data?: { recorded: unknown[] } }
    expect(extracted.ok).toBe(true)
    expect(extracted.data?.recorded).toHaveLength(2)
    expect(await engine.queryEvidence(project.id)).toHaveLength(2)
  })

  it('analyzes isothermal Integral(%) data, preflights DSC mass, and infers TGA time units', async () => {
    const root = await tempRoot()
    const engine = PmResearchEngine.open(join(root, 'pm'))
    const project = await engine.createProject({ title: 'ISO', question: 't1/2', domain: 'generic-polymer' }, 'test')
    const dir = join(root, 'data')
    await mkdir(dir, { recursive: true })
    const isoLines = ['temperature_C,time_min,heat_flow_mW_per_mg,integral_pct']
    for (let i = 0; i < 181; i += 1) {
      const time = 30 + (90 * i) / 180
      const relSeconds = (time - 30) * 60 + 1
      const conversion = 100 * (1 - Math.exp(-(Math.LN2 / (15 * 60) ** 2.2) * relSeconds ** 2.2))
      isoLines.push(`${(135 + 0.01 * Math.sin(i)).toFixed(4)},${time.toFixed(4)},0.04,${conversion.toFixed(6)}`)
    }
    await writeFile(join(dir, 'iso.csv'), `${isoLines.join('\n')}\n`, 'utf8')
    const tools = register(engine)
    const exec = execFor(root, 'polymer-scientist')
    const iso = await tools.get('pm_isothermal_crystallization_analyze')!.execute({
      projectId: project.id,
      dataPath: 'data/iso.csv',
    }, exec) as { ok: boolean; data?: { analysis: { n: number; halfTimeMin: number; r2: number }; evidence: { id: string } } }
    expect(iso.ok, JSON.stringify(iso)).toBe(true)
    expect(iso.data?.analysis.halfTimeMin).toBeCloseTo(15, 0)
    expect(iso.data?.analysis.n).toBeCloseTo(2.2, 1)
    expect(iso.data?.analysis.r2).toBeGreaterThan(0.999)
    expect(iso.data?.evidence.id).toMatch(/^EV-/u)

    await writeDsc(root)
    const dscMissing = await tools.get('pm_dsc_analyze')!.execute({
      projectId: project.id,
      dataPath: 'data/dsc.csv',
      heatFlowUnit: 'mW/mg',
      heatingRateCPerMin: 10,
      polymer: 'pla',
    }, exec) as { ok: boolean; error?: { code: string; requiredExample?: { sampleMassMg: number } } }
    expect(dscMissing.ok).toBe(false)
    expect(dscMissing.error?.code).toBe('INVALID_ARGUMENT')
    expect(dscMissing.error?.requiredExample?.sampleMassMg).toBe(5)

    const tgaLines = ['temperature_C,mass_percent,time_min']
    for (let i = 0; i < 800; i += 1) {
      const temp = 30 + (700 * i) / 799
      const mass = 100 / (1 + Math.exp((temp - 400) / 12)) + 40
      tgaLines.push(`${temp.toFixed(3)},${mass.toFixed(4)},${((temp - 30) / 10).toFixed(4)}`)
    }
    await writeFile(join(dir, 'tga.csv'), `${tgaLines.join('\n')}\n`, 'utf8')
    const tga = await tools.get('pm_tga_analyze')!.execute({
      projectId: project.id,
      dataPath: 'data/tga.csv',
      temperatureColumn: 'temperature_C',
      massColumn: 'mass_percent',
      timeColumn: 'time_min',
      heatingRateCPerMin: 10,
    }, exec) as {
      ok: boolean
      data?: {
        analysis: {
          conditions: { timeUnit: string; timeUnitInferred: boolean; timeUnitSource: string }
          dtgPercentPerMin: number
        }
      }
    }
    expect(tga.ok, JSON.stringify(tga)).toBe(true)
    expect(tga.data?.analysis.conditions.timeUnit).toBe('min')
    expect(tga.data?.analysis.conditions.timeUnitInferred).toBe(true)
    expect(tga.data?.analysis.conditions.timeUnitSource).toBe('inferredFromColumn')
    expect(Math.abs((tga.data?.analysis.dtgPercentPerMin ?? 0) - 20.7)).toBeLessThan(2)
  }, 60_000)

  it('flags claimSupport numbers that do not match the analysis payload', () => {
    const result = { onsetC: 332.892, tdC: 369.996, steps: [{ lossPercent: 71.2 }] }
    expect(checkClaimSupport('TGA onset 332.9 °C, Td 370.0 °C', result).mismatchedTokens).toEqual([])
    expect(checkClaimSupport('TGA onset 345.0 °C, Td 380.0 °C', result).mismatchedTokens).toEqual(['345.0', '380.0'])
  })
})
