/** Characterization and literature tools backed by the real science engine. */

import { defineTool, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { Context } from '@deepseek-ai/cordis'
import type { PmResearchEngine } from './service.ts'
import { actingPreset, canUseTool, type PresetResolver } from './permissions.ts'
import { renderJson as render, toToolJson } from './tool-json.ts'
import {
  readCsvColumns,
  readCsvSeries,
  resolveDataPath,
  runScience,
  ScienceFailure,
  ScienceUnavailable,
  sessionWorkspace,
  type ScienceTool,
} from './science.ts'

/** Shared optional authorization fields. */
interface ScienceArgs {
  readonly projectId: string
  readonly preset?: string
  readonly actor?: string
  readonly claimSupport?: string
  readonly polarity?: 'supports' | 'refutes' | 'neutral'
  readonly strength?: 'strong' | 'moderate' | 'weak'
  readonly record?: boolean
}

/** Resolved identity for one authorized call. */
interface Auth {
  readonly ok: true
  readonly preset: string
  readonly actor: string
}

/** Permission refusal envelope. */
interface Denial {
  readonly ok: false
  readonly error: { readonly code: string; readonly message: string; readonly hint?: string }
}

/** Authorize or return the denial envelope, plus the resolved actor. */
function authorize(
  tool: string,
  args: Pick<ScienceArgs, 'preset' | 'actor'>,
  exec: ToolRunContext,
  resolve?: PresetResolver,
): Auth | Denial {
  const preset = actingPreset(args, exec, resolve)
  if (preset === undefined || !canUseTool(tool, preset)) {
    return {
      ok: false,
      error: {
        code: 'PERMISSION_DENIED',
        message: `preset ${preset ?? '(unattributed)'} may not call ${tool}`,
        hint: 'allowed presets: docs/polymechanism/09-API与工具契约.md §6',
      },
    }
  }
  return { ok: true, preset, actor: args.actor ?? `preset:${preset}` }
}

function failure(cause: unknown): Record<string, unknown> {
  if (cause instanceof ScienceUnavailable || cause instanceof ScienceFailure) {
    return { ok: false, error: { code: cause.code, message: cause.message } }
  }
  return { ok: false, error: { code: 'TOOL_FAILED', message: cause instanceof Error ? cause.message : String(cause) } }
}

/** Collect numeric leaves from an analysis result for claimSupport checks. */
function numericLeaves(value: unknown, out: number[] = [], depth = 0): number[] {
  if (depth > 6 || out.length > 3000) return out
  if (typeof value === 'number' && Number.isFinite(value)) {
    out.push(value)
    return out
  }
  if (Array.isArray(value)) {
    for (const item of value) numericLeaves(item, out, depth + 1)
    return out
  }
  if (value !== null && typeof value === 'object') {
    for (const item of Object.values(value as Record<string, unknown>)) numericLeaves(item, out, depth + 1)
  }
  return out
}

/**
 * Cross-check numbers in a caller-provided claimSupport against the analysis
 * payload. Numbers that match no numeric leaf (tolerance max(0.2, 0.5%)) are
 * returned as mismatchedTokens so prose claims cannot silently drift from the
 * computed result.
 */
export function checkClaimSupport(text: string, result: unknown): { mismatchedTokens: string[] } {
  const tokens = text.match(/(?<![A-Za-z0-9_.-])\d+(?:\.\d+)?(?![A-Za-z0-9_])/gu) ?? []
  const leaves = numericLeaves(result)
  const mismatched: string[] = []
  for (const token of tokens) {
    const value = Number(token)
    if (!Number.isFinite(value)) continue
    if (token.length === 4 && /^(19|20)\d\d$/u.test(token)) continue
    const matched = leaves.some((leaf) => {
      // Physical quantities use a 0.2-unit floor; tiny quantities such as R²
      // or p-values use a relative 0.5% tolerance instead.
      const tolerance = Math.abs(leaf) < 1 || Math.abs(value) < 1
        ? Math.max(0.0005, Math.abs(leaf) * 0.005)
        : Math.max(0.2, Math.abs(leaf) * 0.001)
      return Math.abs(leaf - value) <= tolerance || Math.abs(Math.abs(leaf) - Math.abs(value)) <= tolerance
    })
    if (!matched) mismatched.push(token)
  }
  return { mismatchedTokens: mismatched }
}

/** Optional claimSupportCheck field for a tool's data envelope. */
function claimCheckField(args: { readonly claimSupport?: string }, result: unknown): Record<string, unknown> {
  if (args.claimSupport === undefined || args.claimSupport.trim() === '') return {}
  const check = checkClaimSupport(args.claimSupport, result)
  return check.mismatchedTokens.length > 0 ? { claimSupportCheck: check } : {}
}

/** Infer a TGA time unit from a column name such as Time/min or time_s. */
function inferTimeUnitFromColumn(column: string | undefined): 'min' | 's' | undefined {
  if (column === undefined || column.trim() === '') return undefined
  const name = column.toLowerCase()
  if (name.includes('分钟') || /(^|[^a-z])(min|mins|minute|minutes)([^a-z]|$)/u.test(name)) return 'min'
  if (/(^|[^a-z])(sec|secs|second|seconds|s)([^a-z]|$)/u.test(name)) return 's'
  return undefined
}

/**
 * Per-session memo of identical failed analysis calls. A repeated call with
 * the exact same arguments inside 120 s returns the previous error instead of
 * re-running the engine (prevents 5x batch failures when one argument is
 * missing).
 */
const failedCallMemo = new WeakMap<object, Map<string, { at: number; envelope: Record<string, unknown> }>>()

function failedCallKey(tool: string, args: unknown): string {
  try {
    return `${tool}|${JSON.stringify(args)}`
  } catch {
    return `${tool}|${String(args)}`
  }
}

function takeMemoizedFailure(exec: ToolRunContext, key: string): Record<string, unknown> | undefined {
  const agent = exec.agent as object | undefined
  if (agent === undefined) return undefined
  const entry = failedCallMemo.get(agent)?.get(key)
  if (entry === undefined || Date.now() - entry.at > 120_000) return undefined
  return {
    ...entry.envelope,
    error: {
      ...(entry.envelope.error as Record<string, unknown> | undefined),
      duplicateSuppressed: true,
      hint: `${String((entry.envelope.error as { hint?: unknown } | undefined)?.hint ?? '')} (identical call already failed in this session; fix the arguments instead of retrying)`.trim(),
    },
  }
}

function rememberFailure(exec: ToolRunContext, key: string, envelope: Record<string, unknown>): void {
  const agent = exec.agent as object | undefined
  if (agent === undefined) return
  let sessionMap = failedCallMemo.get(agent)
  if (sessionMap === undefined) {
    sessionMap = new Map()
    failedCallMemo.set(agent, sessionMap)
  }
  sessionMap.set(key, { at: Date.now(), envelope })
}

/** One CSV-backed analysis tool body. */
async function analyze(
  tool: string,
  scienceTool: ScienceTool,
  args: ScienceArgs & {
    readonly dataPath: string
    readonly xColumn?: string | undefined
    readonly yColumn?: string | undefined
    readonly zColumn?: string | undefined
    readonly wColumn?: string | undefined
  },
  exec: ToolRunContext,
  engine: PmResearchEngine,
  toRequest: (series: Awaited<ReturnType<typeof readCsvSeries>>) => Record<string, unknown>,
  describe: (result: Record<string, unknown>) => string,
  resolvePreset?: PresetResolver,
): Promise<Record<string, never>> {
  const auth = authorize(tool, args, exec, resolvePreset)
  if (!auth.ok) return toToolJson(auth)
  const memoKey = failedCallKey(tool, args)
  const memoized = takeMemoizedFailure(exec, memoKey)
  if (memoized !== undefined) return toToolJson(memoized)
  try {
    const root = sessionWorkspace(exec.agent)
    const path = resolveDataPath(args.dataPath, root)
    const series = await readCsvSeries(path, {
      ...(args.xColumn === undefined ? {} : { x: args.xColumn }),
      ...(args.yColumn === undefined ? {} : { y: args.yColumn }),
      ...(args.zColumn === undefined ? {} : { z: args.zColumn }),
      ...(args.wColumn === undefined ? {} : { w: args.wColumn }),
    })
    const result = await runScience(scienceTool, toRequest(series), { signal: exec.signal })
    const claimCheck = claimCheckField(args, result)
    if (args.record === false) {
      return toToolJson({ ok: true, data: { analysis: result, evidence: null, ...claimCheck } })
    }
    const recorded = await engine.recordAnalysis(args.projectId, {
      tool,
      result,
      dataPath: path,
      claimSupport: args.claimSupport ?? describe(result),
      ...(args.polarity === undefined ? {} : { polarity: args.polarity }),
      ...(args.strength === undefined ? {} : { strength: args.strength }),
      recordedBy: auth.actor,
    })
    return toToolJson({
      ok: true,
      data: {
        analysis: result,
        evidence: recorded.evidence,
        artifactPath: recorded.artifactPath,
        deduped: recorded.deduped,
        ...claimCheck,
      },
    })
  } catch (cause) {
    const envelope = failure(cause)
    if (envelope.ok === false) rememberFailure(exec, memoKey, envelope)
    return toToolJson(envelope)
  }
}

const STRENGTH = { type: 'string', enum: ['strong', 'moderate', 'weak'] } as const
const POLARITY = { type: 'string', enum: ['supports', 'refutes', 'neutral'] } as const

function commonParameters(): Record<string, unknown> {
  return {
    projectId: { type: 'string', required: true },
    claimSupport: { type: 'string' },
    polarity: POLARITY,
    strength: STRENGTH,
    record: { type: 'boolean' },
    preset: { type: 'string' },
    actor: { type: 'string' },
  }
}

/**
 * Register the characterization and literature tools.
 * @param ctx - Host context providing `tools`.
 * @param engine - research engine facade.
 */
export function registerScienceTools(ctx: Context, engine: PmResearchEngine, resolvePreset?: PresetResolver): void {
  ctx.inject(['tools'], (scope) => {
    scope.tools.register(defineTool({
      name: 'pm_waxs_analyze',
      description: 'WAXS 1-D 分析：非晶晕+结晶峰分解，返回结晶度/峰表/拟合质量，并登记证据',
      parameters: {
        ...commonParameters(),
        dataPath: { type: 'string', required: true },
        xColumn: { type: 'string' },
        yColumn: { type: 'string' },
        haloCenter: { type: 'number' },
        peakCenters: { type: 'array', items: { type: 'number' } },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args: ScienceArgs & { dataPath: string; xColumn?: string; yColumn?: string; haloCenter?: number; peakCenters?: number[] }, exec) {
        return analyze('pm_waxs_analyze', 'waxs', args, exec, engine, series => ({
          twoTheta: series.x,
          intensity: series.y,
          ...(args.haloCenter === undefined ? {} : { haloCenter: args.haloCenter }),
          ...(args.peakCenters === undefined ? {} : { peakCenters: args.peakCenters }),
        }), result => `WAXS: crystallinity index ${String(result.crystallinityIndex)}; 2θ peaks ${JSON.stringify(result.peaks)}`, resolvePreset)
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_ftir_analyze',
      description: 'FTIR 峰分解：伪 Voigt 拟合，返回峰表/氢键指数/羰基指数/拟合质量，并登记证据',
      parameters: {
        ...commonParameters(),
        dataPath: { type: 'string', required: true },
        xColumn: { type: 'string' },
        yColumn: { type: 'string' },
        peakCenters: { type: 'array', items: { type: 'number' } },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args: ScienceArgs & { dataPath: string; xColumn?: string; yColumn?: string; peakCenters?: number[] }, exec) {
        return analyze('pm_ftir_analyze', 'ftir', args, exec, engine, series => ({
          wavenumber: series.x,
          absorbance: series.y,
          ...(args.peakCenters === undefined ? {} : { peakCenters: args.peakCenters }),
        }), result => `FTIR: H-bond index ${String(result.hbondIndex)}; carbonyl index ${String(result.carbonylIndex)}; peaks ${JSON.stringify(result.peaks)}`, resolvePreset)
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_saxs_analyze',
      description: 'SAXS 1-D 归约：Guinier Rg + Porod 斜率（可带背景列），并登记证据',
      parameters: {
        ...commonParameters(),
        dataPath: { type: 'string', required: true },
        xColumn: { type: 'string' },
        yColumn: { type: 'string' },
        backgroundColumn: { type: 'string' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args: ScienceArgs & { dataPath: string; xColumn?: string; yColumn?: string; backgroundColumn?: string }, exec) {
        return analyze('pm_saxs_analyze', 'saxs', {
          ...args,
          zColumn: args.backgroundColumn,
        }, exec, engine, series => ({
          q: series.x,
          intensity: series.y,
          ...(series.z === undefined ? {} : { background: series.z }),
        }), result => `SAXS: Guinier ${JSON.stringify(result.guinier)}; Porod ${JSON.stringify(result.porod)}`, resolvePreset)
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_hermans_analyze',
      description: '方位角扫描 → Hermans 取向因子 f（含峰位/展宽），并登记证据',
      parameters: {
        ...commonParameters(),
        dataPath: { type: 'string', required: true },
        azimuthColumn: { type: 'string' },
        intensityColumn: { type: 'string' },
        baseline: { type: 'number' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args: ScienceArgs & { dataPath: string; azimuthColumn?: string; intensityColumn?: string; baseline?: number }, exec) {
        return analyze('pm_hermans_analyze', 'hermans', {
          ...args,
          xColumn: args.azimuthColumn,
          yColumn: args.intensityColumn,
        }, exec, engine, series => ({
          azimuth: series.x,
          intensity: series.y,
          ...(args.baseline === undefined ? {} : { baseline: args.baseline }),
        }), result => `Hermans orientation f=${String(result.hermansFactor)} at ${String(result.angleOfMaxDeg)}°`, resolvePreset)
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_model_fit',
      description: '应力/取向松弛拟合：Maxwell 或 KWW（τ、β、rmse、r²），并登记证据',
      parameters: {
        ...commonParameters(),
        dataPath: { type: 'string', required: true },
        timeColumn: { type: 'string' },
        signalColumn: { type: 'string' },
        model: { type: 'string', enum: ['maxwell', 'kww'], required: true },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args: ScienceArgs & { dataPath: string; timeColumn?: string; signalColumn?: string; model: 'maxwell' | 'kww' }, exec) {
        return analyze('pm_model_fit', 'relax', {
          ...args,
          xColumn: args.timeColumn,
          yColumn: args.signalColumn,
        }, exec, engine, series => ({
          time: series.x,
          signal: series.y,
          model: args.model,
        }), result => `${args.model.toUpperCase()} fit: params ${JSON.stringify(result.params)}; r² ${String((result.fit as { r2?: unknown } | undefined)?.r2)}`, resolvePreset)
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_mechanism_screen',
      description: [
        '竞争机理高通量筛选：对全部候选机理按数据集逐响应拟合（linear/interaction/quadratic/log/power/exp_saturation/exp_decay/arrhenius），输出量化排名、淘汰原因、逐对判别实验建议与缺口清单。每个机理必须给出科学依据（rationale）并覆盖 requiredResponses；只有全部响应都达到拟合与方向判据的机理才算解释得通。',
        'hypotheses 每项：{id,name,rationale,terms:[{response,form,factors,coefficient_signs?}],predictions?:[{response,direction,factor}],weight?}。',
        'predictions[].direction 取值 up | down | flat（也接受 +/-）；up 要求 Spearman rho >= directionMinRho，down 要求 rho <= -directionMinRho，flat 要求 |rho| <= directionFlatMaxRho（默认同 directionMinRho）。',
        'coefficient_signs 合法写法：{"b1": ">0"}（推荐）、["b1>0"]、[{"coefficient":"b1","sign":">"}]；无系数名的裸 ["+"] 会报 INVALID_HYPOTHESES。',
        '返回含 directionChecks 独立区块、rankingPolicy（说明方向判据已计入排名）与顶层 warnings。',
      ].join('\n'),
      parameters: {
        ...commonParameters(),
        dataPath: { type: 'string', required: true, description: '工作区内正交实验 CSV（列=条件因子+测量响应）' },
        hypotheses: { type: 'string', required: true, description: 'JSON 数组字符串：每项 {id,name,rationale,terms:[{response,form,factors,coefficient_signs?}],predictions?:[{response,direction:"up"|"down"|"flat",factor}],weight?}；coefficient_signs 示例 {"b1":">0"} 或 ["b1>0"] 或 [{"coefficient":"b1","sign":">"}]' },
        requiredResponses: { type: 'array', items: { type: 'string' }, description: '每个机理必须解释的响应列；缺失即判为未覆盖' },
        uncertaintyColumn: { type: 'string', description: '可选不确定度列（标准差），用于加权最小二乘' },
        minR2: { type: 'number', description: '单响应最低 R²（默认 0.8）' },
        minAdjR2: { type: 'number', description: '单响应最低调整 R²（默认 0.6；小样本 n≤6 时建议降到 0.2-0.3，否则任何机理都无法存活）' },
        directionMinRho: { type: 'number', description: '方向判据最小 |rho|（默认 0.25）；flat 最大 |rho| 默认同此值' },
        directionFlatMaxRho: { type: 'number', description: 'flat 预测允许的最大 |rho|（默认 = directionMinRho）' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args: ScienceArgs & {
        dataPath: string
        hypotheses: string
        requiredResponses?: string[]
        uncertaintyColumn?: string
        minR2?: number
        minAdjR2?: number
        directionMinRho?: number
        directionFlatMaxRho?: number
      }, exec) {
        const auth = authorize('pm_mechanism_screen', args, exec, resolvePreset)
        if (!auth.ok) return toToolJson(auth)
        try {
          let hypotheses: unknown
          try {
            hypotheses = JSON.parse(args.hypotheses)
          } catch {
            return toToolJson({
              ok: false,
              error: { code: 'INVALID_HYPOTHESES', message: 'hypotheses must be a JSON array string' },
            })
          }
          if (!Array.isArray(hypotheses) || hypotheses.length === 0) {
            return toToolJson({
              ok: false,
              error: { code: 'INVALID_HYPOTHESES', message: 'hypotheses must be a non-empty JSON array' },
            })
          }
          const root = sessionWorkspace(exec.agent)
          const path = resolveDataPath(args.dataPath, root)
          const dataset = await readCsvColumns(path)
          const options: Record<string, unknown> = {}
          if (args.requiredResponses !== undefined) options.requiredResponses = args.requiredResponses
          if (args.uncertaintyColumn !== undefined) options.uncertaintyColumn = args.uncertaintyColumn
          if (args.minR2 !== undefined) options.minR2 = args.minR2
          if (args.minAdjR2 !== undefined) options.minAdjR2 = args.minAdjR2
          if (args.directionMinRho !== undefined) options.directionMinRho = args.directionMinRho
          if (args.directionFlatMaxRho !== undefined) options.directionFlatMaxRho = args.directionFlatMaxRho
          const result = await runScience('mechanism_screen', {
            columns: dataset.columns,
            rows: dataset.rows,
            hypotheses,
            options,
          }, { signal: exec.signal })
          const ranking = Array.isArray(result.ranking) ? result.ranking : []
          const survivors = Array.isArray(result.survivors) ? result.survivors : []
          const claimSupport = args.claimSupport
            ?? `机理筛选：最优 ${String(result.best ?? '(none)')}；存活 ${String(survivors.length)}/${String(ranking.length)}`
          const claimCheck = claimCheckField(args, result)
          if (args.record === false) {
            return toToolJson({ ok: true, data: { analysis: result, evidence: null, ...claimCheck } })
          }
          const recorded = await engine.recordAnalysis(args.projectId, {
            tool: 'pm_mechanism_screen',
            result,
            dataPath: path,
            claimSupport,
            ...(args.polarity === undefined ? {} : { polarity: args.polarity }),
            ...(args.strength === undefined ? {} : { strength: args.strength }),
            recordedBy: auth.actor,
          })
          return toToolJson({
            ok: true,
            data: {
              analysis: result,
              evidence: recorded.evidence,
              artifactPath: recorded.artifactPath,
              deduped: recorded.deduped,
              ...claimCheck,
            },
          })
        } catch (cause) {
          return toToolJson(failure(cause))
        }
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_dsc_analyze',
      description: [
        'DSC 热分析：Tg（台阶中点）/Tm（熔融峰）/冷结晶峰识别，ΔHm 与结晶度（按聚合物 ΔHm0 表，可覆盖），并登记证据。',
        '条件必填：heatFlowUnit 为 mW/mg 或 W/g 时必须给 sampleMassMg（mg）；换算 ΔHm(J/g) 还需 heatingRateCPerMin（°C/min）。',
        '积分口径可显式覆写：meltingWindowC / coldCrystallizationWindowC（[低,高] °C 峰搜索与积分窗）、baselineMode（robust_quadratic 默认 / linear）。',
        '自动识别扫描方向：降温段（温度轴递减）的放热峰记为 melt_crystallization（熔体结晶 Tc），写入 meltCrystallization / deltaHcJg，不再误标为 cold_crystallization；结果带 scanDirection。',
        '返回 windowsUsed（实际窗口/积分边界）、baselineUsed 与 baselineSensitivity（线性 vs 二次基线 ΔHm 差 %，>5% 触发 warning）。',
        '返回 windowsUsed（实际窗口/积分边界）、baselineUsed 与 baselineSensitivity（线性 vs 二次基线 ΔHm 差 %，>5% 触发 warning）。',
      ].join('\n'),
      parameters: {
        ...commonParameters(),
        dataPath: { type: 'string', required: true },
        temperatureColumn: { type: 'string', description: '温度列（°C）' },
        heatFlowColumn: { type: 'string', description: '热流列（mW 或 mW/mg/W/g，配合 heatFlowUnit）' },
        polymer: { type: 'string', description: '聚合物键（pe/pp/pet/pla/pva/pa6/pcl/pvdf/...），用于 ΔHm0 查表' },
        deltaH0Jg: { type: 'number', description: '覆盖 100% 结晶熔融焓（J/g）' },
        endothermSign: { type: 'integer', description: '吸热峰方向：-1 向下（常见），+1 向上' },
        heatingRateCPerMin: { type: 'number', description: '升温速率（°C/min），换算 J/g 必需' },
        sampleMassMg: { type: 'number', description: '样品质量（mg）；heatFlowUnit=mW/mg 或 W/g 时必需，换算 J/g 也必需' },
        heatFlowUnit: { type: 'string', enum: ['mW', 'mW/mg', 'W/g'], description: '热流单位（默认 mW）；mW/mg 或 W/g 时需 sampleMassMg' },
        tgRangeC: { type: 'array', items: { type: 'number' }, description: '可选 Tg 搜索窗口 [低, 高] °C' },
        meltingWindowC: { type: 'array', items: { type: 'number' }, description: '可选熔融峰搜索+积分窗 [低, 高] °C（显式宽窗可复现文献口径）' },
        coldCrystallizationWindowC: { type: 'array', items: { type: 'number' }, description: '可选冷结晶峰搜索+积分窗 [低, 高] °C' },
        baselineMode: { type: 'string', enum: ['robust_quadratic', 'linear'], description: '基线模式（默认 robust_quadratic）' },
        transitionGate: {
          type: 'object',
          additionalProperties: false,
          description: '转变判据覆盖（回滚开关，默认值见 dsc.TRANSITION_GATES）：tgMinAmplitudeNoiseFactor / tgMinAmplitudeSpanFraction / tgMaxWidthC / tgMaxMidShiftC / tgMaxBaselineCurvature / coldMeltingSeparationC',
          properties: {
            tgMinAmplitudeNoiseFactor: { type: 'number' },
            tgMinAmplitudeSpanFraction: { type: 'number' },
            tgMaxWidthC: { type: 'number' },
            tgMaxMidShiftC: { type: 'number' },
            tgMaxBaselineCurvature: { type: 'number' },
            coldMeltingSeparationC: { type: 'number' },
          },
        },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args: ScienceArgs & {
        dataPath: string; temperatureColumn?: string; heatFlowColumn?: string; polymer?: string
        deltaH0Jg?: number; endothermSign?: number; heatingRateCPerMin?: number; sampleMassMg?: number
        heatFlowUnit?: 'mW' | 'mW/mg' | 'W/g'; tgRangeC?: number[]
        meltingWindowC?: number[]; coldCrystallizationWindowC?: number[]; baselineMode?: 'robust_quadratic' | 'linear'
        transitionGate?: Record<string, number>
      }, exec) {
        const unit = args.heatFlowUnit
        if ((unit === 'mW/mg' || unit === 'W/g') && !(typeof args.sampleMassMg === 'number' && args.sampleMassMg > 0)) {
          const example = { sampleMassMg: 5, heatingRateCPerMin: args.heatingRateCPerMin ?? 10, heatFlowUnit: unit }
          return toToolJson({
            ok: false,
            error: {
              code: 'INVALID_ARGUMENT',
              message: `heatFlowUnit ${unit} requires sampleMassMg (mg): heat flow in ${unit} cannot be converted to J/g without the sample mass`,
              hint: 'add sampleMassMg (mg) and heatingRateCPerMin (°C/min) to the call; sampleMassMg is also required for ΔHm/Xc',
              requiredExample: example,
            },
          })
        }
        if ((args.meltingWindowC !== undefined && args.meltingWindowC.length !== 2)
          || (args.coldCrystallizationWindowC !== undefined && args.coldCrystallizationWindowC.length !== 2)) {
          return toToolJson({
            ok: false,
            error: {
              code: 'INVALID_ARGUMENT',
              message: 'meltingWindowC and coldCrystallizationWindowC must be [low, high] pairs',
            },
          })
        }
        return analyze('pm_dsc_analyze', 'dsc', {
          ...args,
          xColumn: args.temperatureColumn,
          yColumn: args.heatFlowColumn,
        }, exec, engine, series => ({
          temperature: series.x,
          heatFlow: series.y,
          ...(args.polymer === undefined ? {} : { polymer: args.polymer }),
          ...(args.deltaH0Jg === undefined ? {} : { deltaH0Jg: args.deltaH0Jg }),
          ...(args.endothermSign === undefined ? {} : { endothermSign: args.endothermSign }),
          ...(args.heatingRateCPerMin === undefined ? {} : { heatingRateCPerMin: args.heatingRateCPerMin }),
          ...(args.sampleMassMg === undefined ? {} : { sampleMassMg: args.sampleMassMg }),
          ...(args.heatFlowUnit === undefined ? {} : { heatFlowUnit: args.heatFlowUnit }),
          ...(args.tgRangeC === undefined ? {} : { tgRangeC: args.tgRangeC }),
          ...(args.meltingWindowC === undefined ? {} : { meltingWindowC: args.meltingWindowC }),
          ...(args.coldCrystallizationWindowC === undefined ? {} : { coldCrystallizationWindowC: args.coldCrystallizationWindowC }),
          ...(args.baselineMode === undefined ? {} : { baselineMode: args.baselineMode }),
          ...(args.transitionGate === undefined ? {} : { transitionGate: args.transitionGate }),
        }), result => `DSC: Tg ${String((result.glassTransition as { midpoint_c?: unknown } | null)?.midpoint_c)} °C; Tm ${String((result.melting as { peak_c?: unknown } | null)?.peak_c)} °C; ΔHm ${String(result.deltaHmJg)} J/g; Xc ${String(result.crystallinityPercent)} %`, resolvePreset)
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_isothermal_crystallization_analyze',
      description: [
        '等温结晶动力学（ISO DSC）：直接消费仪器导出的累积转化率 Integral(%)/conversion 列（或 tidy CSV 的 integral_pct），',
        '自动识别 Time/min 与 Integral/conversion/degree/crystallinity 列，输出 onset、t½（Avrami 拟合主值 + 50% 交点）、n、K、R²、有效点数与 warnings。',
        'Integral 列是仪器自动归一累积结晶度 X(t)，不要因为热流峰前被裁切就断言 t½/Avrami 缺失；先逐列核验 Integral/conversion 列。',
        '列可显式指定 timeColumn / conversionColumn；未指定时按列名自动检测。',
      ].join('\n'),
      parameters: {
        ...commonParameters(),
        dataPath: { type: 'string', required: true, description: '工作区内 ISO tidy CSV（含 Time/min 与 Integral/conversion 列）' },
        timeColumn: { type: 'string', description: '时间列名；省略时自动匹配 time/min 列' },
        conversionColumn: { type: 'string', description: '转化率列名；省略时自动匹配 Integral/conversion/degree/crystallinity 列' },
        timeUnit: { type: 'string', enum: ['min', 's'], description: '时间单位（默认 min；s 会自动换算为 min 输出）' },
        conversionUnit: { type: 'string', enum: ['percent', 'fraction'], description: '转化率单位（默认自动：最大值 >1.5 视为 percent）' },
        fitMin: { type: 'number', description: 'Avrami 拟合下界 X（默认 0.05）' },
        fitMax: { type: 'number', description: 'Avrami 拟合上界 X（默认 0.8）' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args: ScienceArgs & {
        dataPath: string
        timeColumn?: string
        conversionColumn?: string
        timeUnit?: 'min' | 's'
        conversionUnit?: 'percent' | 'fraction'
        fitMin?: number
        fitMax?: number
      }, exec) {
        const auth = authorize('pm_isothermal_crystallization_analyze', args, exec, resolvePreset)
        if (!auth.ok) return toToolJson(auth)
        try {
          const root = sessionWorkspace(exec.agent)
          const path = resolveDataPath(args.dataPath, root)
          const dataset = await readCsvColumns(path, 6)
          const findColumn = (explicit: string | undefined, pattern: RegExp, label: string): number => {
            if (explicit !== undefined) {
              const found = dataset.columns.findIndex(name => name.trim().toLowerCase() === explicit.trim().toLowerCase())
              if (found >= 0) return found
              throw new ScienceFailure('DATA_COLUMN_NOT_FOUND', `${label} column "${explicit}" not found; columns: ${dataset.columns.join(', ')}`)
            }
            const found = dataset.columns.findIndex(name => pattern.test(name))
            if (found >= 0) return found
            throw new ScienceFailure('DATA_COLUMN_NOT_FOUND', `${label} column not auto-detected; columns: ${dataset.columns.join(', ')}; pass ${label === 'time' ? 'timeColumn' : 'conversionColumn'}`)
          }
          const timeIndex = findColumn(args.timeColumn, /(^|[^a-z])(time|min)([^a-z]|$)|时间/iu, 'time')
          const convIndex = findColumn(args.conversionColumn, /integral|conversion|converted|crystallin|degree|relative|^x$/iu, 'conversion')
          const time: number[] = []
          const conversion: number[] = []
          for (const row of dataset.rows) {
            const timeText = (row[timeIndex] ?? '').trim()
            const convText = (row[convIndex] ?? '').trim()
            if (timeText === '' || convText === '') continue
            const t = Number(timeText)
            const x = Number(convText)
            if (!Number.isFinite(t) || !Number.isFinite(x)) continue
            time.push(t)
            conversion.push(x)
          }
          if (time.length < 8) {
            return toToolJson({
              ok: false,
              error: {
                code: 'DATA_TOO_SHORT',
                message: `${path} has only ${String(time.length)} numeric time/conversion rows`,
                hint: `columns: ${dataset.columns.join(', ')}`,
              },
            })
          }
          const result = await runScience('iso_crystallization', {
            time,
            conversion,
            timeUnit: args.timeUnit ?? 'min',
            fitMin: args.fitMin ?? 0.05,
            fitMax: args.fitMax ?? 0.8,
            ...(args.conversionUnit === undefined ? {} : { conversionUnit: args.conversionUnit }),
          }, { signal: exec.signal })
          const claimSupport = args.claimSupport
            ?? `等温结晶: t½=${String(result.halfTimeMin)} min (${String(result.halfTimeSource)}); n=${String(result.n)}; R²=${String(result.r2)}; onset=${String(result.onsetMin)} min`
          const claimCheck = claimCheckField(args, result)
          if (args.record === false) {
            return toToolJson({ ok: true, data: { analysis: result, evidence: null, ...claimCheck } })
          }
          const recorded = await engine.recordAnalysis(args.projectId, {
            tool: 'pm_isothermal_crystallization_analyze',
            result,
            dataPath: path,
            claimSupport,
            ...(args.polarity === undefined ? {} : { polarity: args.polarity }),
            ...(args.strength === undefined ? {} : { strength: args.strength }),
            recordedBy: auth.actor,
          })
          return toToolJson({
            ok: true,
            data: {
              analysis: result,
              evidence: recorded.evidence,
              artifactPath: recorded.artifactPath,
              deduped: recorded.deduped,
              ...claimCheck,
            },
          })
        } catch (cause) {
          return toToolJson(failure(cause))
        }
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_tensile_analyze',
      description: '拉伸应力-应变曲线：弹性模量（最强线性窗）/0.2% 屈服/UTS/断裂伸长/韧性与 Hollomon 硬化指数，并登记证据',
      parameters: {
        ...commonParameters(),
        dataPath: { type: 'string', required: true },
        strainColumn: { type: 'string', description: '工程应变列（mm/mm）' },
        stressColumn: { type: 'string', description: '工程应力列（MPa）' },
        elasticWindow: { type: 'array', items: { type: 'number' }, description: '可选模量拟合窗口 [低, 高] 应变' },
        yieldOffset: { type: 'number', description: '屈服偏置应变（默认 0.002）' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args: ScienceArgs & {
        dataPath: string; strainColumn?: string; stressColumn?: string; elasticWindow?: number[]; yieldOffset?: number
      }, exec) {
        return analyze('pm_tensile_analyze', 'tensile', {
          ...args,
          xColumn: args.strainColumn,
          yColumn: args.stressColumn,
        }, exec, engine, series => ({
          strain: series.x,
          stress: series.y,
          ...(args.elasticWindow === undefined ? {} : { elasticWindow: args.elasticWindow }),
          ...(args.yieldOffset === undefined ? {} : { yieldOffset: args.yieldOffset }),
        }), result => `Tensile: E ${String(result.modulusMpa)} MPa; yield ${String(result.yieldStrengthMpa)} MPa; UTS ${String(result.utsMpa)} MPa; break ${String(result.elongationPercent)} %; toughness ${String(result.toughnessMJm3)} MJ/m³`, resolvePreset)
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_rheology_analyze',
      description: 'SAOS 流变：频率扫描（终端斜率/交点/Cross 零剪切黏度）、应变扫描（线性黏弹上限）、多温度 TTS+WLF 移位，并登记证据',
      parameters: {
        ...commonParameters(),
        dataPath: { type: 'string', required: true },
        omegaColumn: { type: 'string', description: '角频率列（rad/s）；应变扫描时省略' },
        storageColumn: { type: 'string', required: true, description: '储能模量 G′（Pa）' },
        lossColumn: { type: 'string', description: '损耗模量 G″（Pa）；频率扫描必需' },
        strainColumn: { type: 'string', description: '应变振幅列（%）；应变扫描必需' },
        temperatureColumn: { type: 'string', description: '温度列（°C）；出现多温度时启用 TTS+WLF' },
        referenceTemperatureC: { type: 'number', description: 'TTS 参考温度 °C（默认取中位温度档）' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args: ScienceArgs & {
        dataPath: string; omegaColumn?: string; storageColumn: string; lossColumn?: string
        strainColumn?: string; temperatureColumn?: string; referenceTemperatureC?: number
      }, exec) {
        const auth = authorize('pm_rheology_analyze', args, exec, resolvePreset)
        if (!auth.ok) return toToolJson(auth)
        try {
          const root = sessionWorkspace(exec.agent)
          const path = resolveDataPath(args.dataPath, root)
          const dataset = await readCsvColumns(path, 3)
          const index = (name: string): number => {
            const found = dataset.columns.indexOf(name)
            if (found < 0) throw new ScienceFailure('COLUMN_NOT_FOUND', `${path} has no column ${name}: ${dataset.columns.join(', ')}`)
            return found
          }
          const numeric = (name: string): number[] => {
            const column = index(name)
            return dataset.rows.map((row) => {
              const value = Number(row[column])
              if (!Number.isFinite(value)) throw new ScienceFailure('INVALID_CELL', `column ${name} contains a non-numeric cell`)
              return value
            })
          }
          const request: Record<string, unknown> = { storage: numeric(args.storageColumn) }
          if (args.omegaColumn !== undefined) request.omega = numeric(args.omegaColumn)
          if (args.lossColumn !== undefined) request.loss = numeric(args.lossColumn)
          if (args.strainColumn !== undefined) request.strain = numeric(args.strainColumn)
          if (args.temperatureColumn !== undefined) request.temperature = numeric(args.temperatureColumn)
          if (args.referenceTemperatureC !== undefined) request.referenceTemperatureC = args.referenceTemperatureC
          const result = await runScience('rheology', request, { signal: exec.signal })
          if (args.record === false) return toToolJson({ ok: true, data: { analysis: result, evidence: null } })
          const recorded = await engine.recordAnalysis(args.projectId, {
            tool: 'pm_rheology_analyze',
            result,
            dataPath: path,
            claimSupport: args.claimSupport ?? `流变(${String(result.mode)}): ${JSON.stringify({
              crossover: result.crossover, eta0: (result.crossModel as { eta0PaS?: unknown } | null)?.eta0PaS,
              lve: (result.strainSweep as { lveLimitPercent?: unknown } | undefined)?.lveLimitPercent,
            })}`,
            ...(args.polarity === undefined ? {} : { polarity: args.polarity }),
            ...(args.strength === undefined ? {} : { strength: args.strength }),
            recordedBy: auth.actor,
          })
          return toToolJson({
            ok: true,
            data: { analysis: result, evidence: recorded.evidence, artifactPath: recorded.artifactPath, deduped: recorded.deduped },
          })
        } catch (cause) {
          return toToolJson(failure(cause))
        }
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_tga_analyze',
      description: [
        'TGA 热重：起始失重温度/DTG 峰温/残余质量/分步失重，并登记证据。',
        'timeUnit 未指定时自动推断：时间列名含 min/minute → min，含 s/sec → s；否则用时间跨度与 (Tmax−Tmin)/heatingRateCPerMin 的比值判断（≈1 为 min，≈60 为 s）；仍无法判断才默认 s 并给 warning。',
        '若传入 dtgColumn（仪器自带 DTG 列，如 dtg_percent_per_min），会与数值微分幅度做交叉校验；比值≈60 时返回 dtgUnitCrossCheck.status=suspected_time_unit_60x 与 warning，避免把分钟数据当秒。',
      ].join('\n'),
      parameters: {
        ...commonParameters(),
        dataPath: { type: 'string', required: true },
        temperatureColumn: { type: 'string', description: '温度列（°C）' },
        massColumn: { type: 'string', description: '质量列（% 或 mg）' },
        massUnit: { type: 'string', enum: ['percent', 'mg'], description: '质量单位（默认 percent）' },
        timeColumn: { type: 'string', description: '时间列，有等温段时必须给；DTG 用 dm/dt' },
        timeUnit: { type: 'string', enum: ['s', 'min'], description: '时间列单位；省略时从列名/跨度自动推断（推断结果写入 conditions.timeUnitSource/timeUnitInferred）' },
        dtgColumn: { type: 'string', description: '可选：仪器自带 DTG 列（%/min），用于 60× 单位交叉校验' },
        heatingRateCPerMin: { type: 'number', description: '升温速率（°C/min），用于 DTG %/min 与时间单位跨度推断' },
        onsetFraction: { type: 'number', description: '起始失重判据占总失重比例（默认 0.05）' },
        atmosphere: { type: 'string', description: '气氛标签（N2/air/…）' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args: ScienceArgs & {
        dataPath: string; temperatureColumn?: string; massColumn?: string; massUnit?: 'percent' | 'mg'
        timeColumn?: string; timeUnit?: 's' | 'min'; dtgColumn?: string
        heatingRateCPerMin?: number; onsetFraction?: number; atmosphere?: string
      }, exec) {
        return analyze('pm_tga_analyze', 'tga', {
          ...args,
          xColumn: args.temperatureColumn,
          yColumn: args.massColumn,
          zColumn: args.timeColumn,
          wColumn: args.dtgColumn,
        }, exec, engine, series => {
          let timeUnit: 's' | 'min' = 's'
          let timeSource = 'explicit'
          let inferred = false
          if (series.z !== undefined) {
            if (args.timeUnit !== undefined) {
              timeUnit = args.timeUnit
              timeSource = 'explicit'
            } else {
              const named = inferTimeUnitFromColumn(args.timeColumn)
              if (named !== undefined) {
                timeUnit = named
                timeSource = 'inferredFromColumn'
                inferred = true
              } else {
                const rate = args.heatingRateCPerMin
                if (rate !== undefined && rate > 0 && series.x.length > 1 && series.z.length > 1) {
                  const expectedMin = (series.x[series.x.length - 1]! - series.x[0]!) / rate
                  const span = series.z[series.z.length - 1]! - series.z[0]!
                  if (expectedMin > 0 && span > 0) {
                    const ratio = span / expectedMin
                    if (ratio >= 0.5 && ratio <= 2) {
                      timeUnit = 'min'
                      timeSource = 'inferredFromSpan'
                      inferred = true
                    } else if (ratio >= 20 && ratio <= 180) {
                      timeUnit = 's'
                      timeSource = 'inferredFromSpan'
                      inferred = true
                    }
                  }
                }
                if (timeSource !== 'inferredFromSpan') timeSource = 'default'
              }
            }
          }
          return {
            temperature: series.x,
            mass: series.y,
            ...(series.z === undefined ? {} : { time: series.z }),
            ...(series.w === undefined ? {} : { dtg: series.w }),
            ...(args.massUnit === undefined ? {} : { massUnit: args.massUnit }),
            timeUnit,
            timeUnitInferred: inferred,
            timeUnitSource: timeSource,
            ...(args.heatingRateCPerMin === undefined ? {} : { heatingRateCPerMin: args.heatingRateCPerMin }),
            ...(args.onsetFraction === undefined ? {} : { onsetFraction: args.onsetFraction }),
            ...(args.atmosphere === undefined ? {} : { atmosphere: args.atmosphere }),
          }
        }, result => `TGA: onset ${String(result.onsetC)} °C; Td ${String(result.tdC)} °C; DTG ${String(result.dtgPercentPerMin)} %/min; residue ${String(result.residuePercent)} %`, resolvePreset)
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_dma_analyze',
      description: [
        'DMA 温度扫描：tanδ 峰 Tg、橡胶平台 E′、交联密度（可选 Mc）、参考温度插值 E′，并登记证据。',
        'QC 始终在去重后的唯一温度轴上计算（仪器多周期导出常在同一温度重复 2–5 行，属正常采样，不再误报 sampling FAIL）；返回 quality.duplicateTemperatureRows。',
        '分析默认保留原始重复行（duplicatePolicy=none）；可设 mean|max|first 聚合。',
        '橡胶平台默认忽略 E′ 已塌陷到 max(E′)×plateauMinFractionOfMax（默认 1%）以下的流动区点；返回 plateauMethod/plateauPointsUsed。',
        'storageModulusAtReferenceC 默认插值 25/40/60/80/100 °C；crosslinkDensity 只对交联网络有物理意义，热塑性塑料请在报告中说明。',
      ].join('\n'),
      parameters: {
        ...commonParameters(),
        dataPath: { type: 'string', required: true },
        temperatureColumn: { type: 'string', description: '温度列（°C）' },
        storageColumn: { type: 'string', required: true, description: '储能模量 E′（MPa）' },
        lossColumn: { type: 'string', description: '损耗模量 E″（MPa），可选' },
        tanDeltaColumn: { type: 'string', description: 'tanδ 列（可选；无 E″ 时直接用它取峰）' },
        plateauRangeC: { type: 'array', items: { type: 'number' }, description: '橡胶平台温度窗 [低, 高] °C' },
        tanDeltaPeakRangeC: { type: 'array', items: { type: 'number' }, description: 'tanδ 峰搜索窗 [低, 高] °C（可选）。高于流动点时 E′ 塌陷会让 tanδ=E″/E′ 发散出数值伪峰（PLA 114 °C/7.4，而 Tm=178 °C），用此窗把 Tg 峰限定在固态区间；全局峰会同时返回（tanDeltaGlobalPeakC）供审计' },
        densityKgM3: { type: 'number', description: '密度（kg/m³），给出时计算 Mc' },
        duplicatePolicy: { type: 'string', enum: ['none', 'mean', 'max', 'first'], description: '重复温度行处理策略（默认 none=保留原始采样；QC 始终用唯一温度轴）' },
        plateauMinFractionOfMax: { type: 'number', description: '平台统计排除 E′ < max(E′)×该比例的点（默认 0.01，排除流动塌陷区）' },
        referenceTemperaturesC: { type: 'array', items: { type: 'number' }, description: '参考温度列表（默认 25/40/60/80/100 °C）' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args: ScienceArgs & {
        dataPath: string; temperatureColumn?: string; storageColumn: string; lossColumn?: string
        tanDeltaColumn?: string; plateauRangeC?: number[]; tanDeltaPeakRangeC?: number[]; densityKgM3?: number
        duplicatePolicy?: 'none' | 'mean' | 'max' | 'first'
        plateauMinFractionOfMax?: number
        referenceTemperaturesC?: number[]
      }, exec) {
        return analyze('pm_dma_analyze', 'dma', {
          ...args,
          xColumn: args.temperatureColumn,
          yColumn: args.storageColumn,
          zColumn: args.lossColumn,
          wColumn: args.tanDeltaColumn,
        }, exec, engine, series => ({
          temperature: series.x,
          storage: series.y,
          ...(series.z === undefined ? {} : { loss: series.z }),
          ...(series.w === undefined ? {} : { tanDelta: series.w }),
          ...(args.plateauRangeC === undefined ? {} : { plateauRangeC: args.plateauRangeC }),
          ...(args.tanDeltaPeakRangeC === undefined ? {} : { tanDeltaPeakRangeC: args.tanDeltaPeakRangeC }),
          ...(args.densityKgM3 === undefined ? {} : { densityKgM3: args.densityKgM3 }),
          ...(args.duplicatePolicy === undefined ? {} : { duplicatePolicy: args.duplicatePolicy }),
          ...(args.plateauMinFractionOfMax === undefined ? {} : { plateauMinFractionOfMax: args.plateauMinFractionOfMax }),
          ...(args.referenceTemperaturesC === undefined ? {} : { referenceTemperaturesC: args.referenceTemperaturesC }),
        }), result => `DMA: tanδ Tg ${String(result.tanDeltaPeakC)} °C; plateau ${String(result.rubberyPlateauMPa)} MPa; E'@80C ${String((result.storageModulusAtReferenceC as Record<string, unknown> | undefined)?.['80'])} MPa`, resolvePreset)
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_nucleation_analyze',
      description: '成核密度 vs 球晶生长速率联合判别（POM/SGR 表）。输入 CSV：sample,time,radiusUm[,densityPerMm2]；每个样品做 R(t) 线性回归得 G（含标准误/R²/p），N 给均值与 dN/dt；与 reference 对比：N↑≥25% 且 G 不变=异相成核，G 变化≥10% 且 N 不变=生长主导，二者同时=混合；缺少 N 列时明确判为 insufficient-nucleation-density，不猜机理。阈值可用 growthChangeFraction（默认 0.10）与 nucleationChangeFraction（默认 0.25）覆写；p 值同时给数值与 pValueFormatted（<1e-6 可读），summary.significantButWithinThreshold 列出统计显著但效应量低于阈值的样品。',
      parameters: {
        ...commonParameters(),
        dataPath: { type: 'string', required: true, description: '工作区内 CSV：至少 sample/time/radius 三列' },
        sampleColumn: { type: 'string', description: '样品/条件列（默认第 1 列）' },
        timeColumn: { type: 'string', description: '时间列（默认第 2 列）' },
        radiusColumn: { type: 'string', description: '球晶半径 µm 列（默认第 3 列）' },
        densityColumn: { type: 'string', description: '成核密度 N（mm⁻²）列；省略=未直测' },
        timeUnit: { type: 'string', enum: ['min', 's'], description: '时间单位（默认 min；s 会换算）' },
        reference: { type: 'string', description: '参照样品标签（默认第一个出现的样品）' },
        growthChangeFraction: { type: 'number', description: 'G 判定“变化”的相对阈值（默认 0.10）' },
        nucleationChangeFraction: { type: 'number', description: 'N 判定“上升”的相对阈值（默认 0.25）' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args: ScienceArgs & {
        dataPath: string
        sampleColumn?: string
        timeColumn?: string
        radiusColumn?: string
        densityColumn?: string
        timeUnit?: 'min' | 's'
        reference?: string
        growthChangeFraction?: number
        nucleationChangeFraction?: number
      }, exec) {
        const auth = authorize('pm_nucleation_analyze', args, exec, resolvePreset)
        if (!auth.ok) return toToolJson(auth)
        try {
          const root = sessionWorkspace(exec.agent)
          const path = resolveDataPath(args.dataPath, root)
          const dataset = await readCsvColumns(path, 4)
          const columnIndex = (name: string | undefined, fallback: number): number =>
            name === undefined ? fallback : dataset.columns.indexOf(name)
          const sampleIndex = columnIndex(args.sampleColumn, 0)
          const timeIndex = columnIndex(args.timeColumn, 1)
          const radiusIndex = columnIndex(args.radiusColumn, 2)
          const densityIndex = args.densityColumn === undefined
            ? dataset.columns.findIndex(name => /density|nuclei|nucleation|per_mm2/iu.test(name))
            : dataset.columns.indexOf(args.densityColumn)
          if (sampleIndex < 0 || timeIndex < 0 || radiusIndex < 0) {
            return toToolJson({
              ok: false,
              error: {
                code: 'INVALID_ARGUMENT',
                message: `sample/time/radius column not found; header: ${dataset.columns.join(', ')}`,
              },
            })
          }
          if (args.densityColumn !== undefined && densityIndex < 0) {
            return toToolJson({
              ok: false,
              error: {
                code: 'INVALID_ARGUMENT',
                message: `density column ${args.densityColumn} not found; header: ${dataset.columns.join(', ')}`,
                hint: 'omit densityColumn when nucleus density was not measured; the verdict will say so',
              },
            })
          }
          const samples: string[] = []
          const times: number[] = []
          const radii: number[] = []
          const density: Array<number | null> = []
          for (const row of dataset.rows) {
            const time = Number(row[timeIndex])
            const radius = Number(row[radiusIndex])
            if (!Number.isFinite(time) || !Number.isFinite(radius)) continue
            samples.push((row[sampleIndex] ?? '').trim() || 'sample')
            times.push(time)
            radii.push(radius)
            if (densityIndex >= 0) {
              const value = Number(row[densityIndex])
              density.push(Number.isFinite(value) ? value : null)
            }
          }
          if (times.length < 4) {
            return toToolJson({
              ok: false,
              error: { code: 'DATA_TOO_SHORT', message: `${path} has fewer than 4 numeric time/radius rows` },
            })
          }
          const result = await runScience('nucleation', {
            sample: samples,
            time: times,
            radiusUm: radii,
            ...(densityIndex < 0 ? {} : { density }),
            timeUnit: args.timeUnit ?? 'min',
            ...(args.reference === undefined ? {} : { reference: args.reference }),
            ...(args.growthChangeFraction === undefined ? {} : { growthChangeFraction: args.growthChangeFraction }),
            ...(args.nucleationChangeFraction === undefined ? {} : { nucleationChangeFraction: args.nucleationChangeFraction }),
          }, { signal: exec.signal })
          const summary = result.summary as { verdict?: unknown } | undefined
          const claimSupport = args.claimSupport
            ?? `成核/生长判别：${String(summary?.verdict ?? 'unknown')}`
          const claimCheck = claimCheckField(args, result)
          if (args.record === false) {
            return toToolJson({ ok: true, data: { analysis: result, evidence: null, ...claimCheck } })
          }
          const recorded = await engine.recordAnalysis(args.projectId, {
            tool: 'pm_nucleation_analyze',
            result,
            dataPath: path,
            claimSupport,
            ...(args.polarity === undefined ? {} : { polarity: args.polarity }),
            ...(args.strength === undefined ? {} : { strength: args.strength }),
            recordedBy: auth.actor,
          })
          return toToolJson({
            ok: true,
            data: {
              analysis: result,
              evidence: recorded.evidence,
              artifactPath: recorded.artifactPath,
              deduped: recorded.deduped,
              ...claimCheck,
            },
          })
        } catch (cause) {
          return toToolJson(failure(cause))
        }
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_arrhenius_fit',
      description: 'Arrhenius 拟合：ln(value) vs 1/T，返回活化能 Ea、指前因子与 R²（松弛/黏度/扩散）',
      parameters: {
        ...commonParameters(),
        dataPath: { type: 'string', required: true },
        temperatureColumn: { type: 'string', description: '温度列（°C 或 K）' },
        valueColumn: { type: 'string', description: '正值列（松弛时间 s / 黏度 / 速率）' },
        temperatureUnit: { type: 'string', enum: ['C', 'K'], description: '温度单位（默认 C）' },
        valueName: { type: 'string', description: '被拟合量的标签（默认 relaxation time）' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args: ScienceArgs & {
        dataPath: string; temperatureColumn?: string; valueColumn?: string
        temperatureUnit?: 'C' | 'K'; valueName?: string
      }, exec) {
        return analyze('pm_arrhenius_fit', 'arrhenius', {
          ...args,
          xColumn: args.temperatureColumn,
          yColumn: args.valueColumn,
        }, exec, engine, series => ({
          temperature: series.x,
          value: series.y,
          ...(args.temperatureUnit === undefined ? {} : { temperatureUnit: args.temperatureUnit }),
          ...(args.valueName === undefined ? {} : { valueName: args.valueName }),
        }), result => `Arrhenius: Ea ${String(result.activationEnergyKJmol)} kJ/mol; R² ${String(result.r2)}`, resolvePreset)
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_waxs_index',
      description: 'WAXS 峰位候选晶型索引：把 q 峰与 PE/PP/PLA/PET/PA6 常见晶型 d-spacing 匹配，返回候选与未匹配峰（只给候选，不做唯一相判定）',
      parameters: {
        qPeaks: { type: 'array', items: { type: 'number' }, required: true, description: '观测峰 q（nm⁻¹）' },
        polymer: { type: 'string', description: '可选聚合物提示（pe/pp/pla/pet/pa6）' },
        toleranceNmInv: { type: 'number', description: 'q 匹配容差（默认 0.75 nm⁻¹）' },
        minMatches: { type: 'integer', description: '候选最少匹配峰数（默认 2）' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args: { qPeaks: number[]; polymer?: string; toleranceNmInv?: number; minMatches?: number }, exec) {
        try {
          const request: Record<string, unknown> = { qPeaks: args.qPeaks }
          if (args.polymer !== undefined) request.polymer = args.polymer
          if (args.toleranceNmInv !== undefined) request.toleranceNmInv = args.toleranceNmInv
          if (args.minMatches !== undefined) request.minMatches = args.minMatches
          return toToolJson({ ok: true, data: await runScience('waxs_index', request, { signal: exec.signal }) })
        } catch (cause) {
          return toToolJson(failure(cause))
        }
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_import_instrument',
      description: [
        '把仪器原始导出转换为 tidy CSV + provenance（源文件 SHA-256、编码、分隔符、列映射、单位、换算公式、QC、anomalies）。',
        '支持：netzsch_dsc（##Temp. 表头/制表符/德式小数/多段扫描，默认取第二段升温）、netzsch_dsc_iso（带 Integral(...)/% 累积转化率列，输出 integral_pct 与 suggestedArgs.isothermalCrystallization）、ta_dsc（Temperature + Heat Flow，W/g 或 mW）、',
        'netzsch_dma / ta_dma（温度 + E′ + E″/tanδ，模量 GPa/kPa/Pa 自动归一到 MPa；.dm8d 二进制请先在 Proteus 导出 ASCII/TXT）、',
        'zwick_tensile（testXpert III，; 分隔，伸长 mm + 力 N）、instron_tensile（Extension mm + Load N）、rheology_csv（频率/应变 + G′/G″，Hz 自动换 rad/s）、tga_csv（温度 + mass/weight；有 Time/DTG 列则保留为 time_min/dtg_percent_per_min，仅 2 列缺 Time/DTG 时按 heatingRateCPerMin 合成并在 derivedColumns 标注）、sgr_table（POM 球晶半径表 → sample,time_min,radius_um，损坏的 Excel 时间串记入 anomalies）、ftir_csv / saxs_csv / generic_csv。',
        '复杂导出：同名多列（如 3 个 DSC/(mW/mg)）全部保留为 _1.._N 并写 allHeatFlowColumns，绝不静默丢列；windows-1252/latin-1 编码、德式小数逗号、缺失单元格、损坏单元格逐项写入 anomalies；preamble 的 #SAMPLE MASS /mg 自动提入 suggestedArgs.sampleMassMg。',
        'Excel：.xlsx/.xlsm 自动读取（zip+XML，禁止 DTD/实体，工作表名可指定，provenance 记录用到的页签与全部页签）；旧版 .xls 需另存为 xlsx/csv。',
        'Zwick/Instron 的力/位移导出必须给 gaugeLengthMm 与 areaMm2；不给就报错，绝不猜截面。',
        '热流单位原样保留（mW / mW/mg / W/g），在 provenance.suggestedArgs.heatFlowUnit 里交给 pm_dsc_analyze，不静默换算。',
        '流程纪律：先 pm_import_instrument(kind:"auto")；只有返回 UNSUPPORTED/无法解析时才写自定义 parser，并在报告/证据里注明原因。',
      ].join('\n'),
      parameters: {
        ...commonParameters(),
        dataPath: { type: 'string', required: true, description: '仪器原始导出文件' },
        kind: {
          type: 'string',
          description: '格式：auto（默认，按表头嗅探）/ netzsch_dsc / netzsch_dsc_iso / ta_dsc / netzsch_dma / ta_dma / zwick_tensile / instron_tensile / tga_csv / sgr_table / ftir_csv / saxs_csv / generic_csv',
        },
        gaugeLengthMm: { type: 'number', description: '拉伸标距（mm），力/位移导出必需' },
        areaMm2: { type: 'number', description: '拉伸截面积（mm²），力导出必需' },
        sampleMassMg: { type: 'number', description: 'DSC 样品质量（mg），记录到 provenance 并用于单位归一' },
        heatingRateCPerMin: { type: 'number', description: 'TGA 升温速率（°C/min）；2 列缺 Time/DTG 的 TGA 用其合成时间与数值 DTG（省略时尝试从文件名如 10oCmin 推断）' },
        xColumn: { type: 'string', description: '显式指定 x 列表头（覆盖别名嗅探）' },
        yColumn: { type: 'string', description: '显式指定 y 列表头' },
        sheetName: { type: 'string', description: '.xlsx/.xlsm 工作表名（默认第一个；错误会列出全部页签）' },
        outputDir: { type: 'string', required: true, description: '输出目录（工作区内，写 <name>_tidy.csv 与 <name>_import.json）' },
        name: { type: 'string', description: '输出文件基名（默认源文件名）' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args: ScienceArgs & {
        dataPath: string; kind?: string; gaugeLengthMm?: number; areaMm2?: number
        sampleMassMg?: number; heatingRateCPerMin?: number; xColumn?: string; yColumn?: string; sheetName?: string
        outputDir: string; name?: string
      }, exec) {
        const auth = authorize('pm_import_instrument', args, exec, resolvePreset)
        if (!auth.ok) return toToolJson(auth)
        try {
          const root = sessionWorkspace(exec.agent)
          const path = resolveDataPath(args.dataPath, root)
          const outDir = resolveDataPath(args.outputDir, root)
          const request: Record<string, unknown> = { path, outputDir: outDir }
          for (const key of ['kind', 'gaugeLengthMm', 'areaMm2', 'sampleMassMg', 'heatingRateCPerMin', 'xColumn', 'yColumn', 'sheetName', 'name'] as const) {
            if (args[key] !== undefined) request[key] = args[key]
          }
          const result = await runScience('import' as ScienceTool, request, { signal: exec.signal })
          return toToolJson({ ok: true, data: result })
        } catch (cause) {
          return toToolJson(failure(cause))
        }
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_data_qc',
      description: '数据质量门：采样步长/间隙/重复点、单调性、单位合理范围、信噪比、基线漂移、削顶/饱和、正模量；生成 QC 报告并登记证据（status=PASS/WARN/FAIL，逐项给出阈值与说明）',
      parameters: {
        ...commonParameters(),
        dataPath: { type: 'string', required: true },
        kind: { type: 'string', description: '技术类型：dsc / tensile / rheology / waxs / ftir / saxs / generic（决定阈值）' },
        xColumn: { type: 'string', description: 'x 列' },
        yColumn: { type: 'string', description: 'y 列' },
        xName: { type: 'string', description: '报告中显示的 x 轴名（默认按技术类型）' },
        yName: { type: 'string', description: '报告中显示的 y 轴名（默认 signal）' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args: ScienceArgs & {
        dataPath: string; kind?: string; xColumn?: string; yColumn?: string; xName?: string; yName?: string
      }, exec) {
        return analyze('pm_data_qc', 'qc', {
          ...args,
          xColumn: args.xColumn,
          yColumn: args.yColumn,
        }, exec, engine, series => ({
          kind: args.kind ?? 'generic',
          x: series.x,
          y: series.y,
          ...(args.xName === undefined ? {} : { xName: args.xName }),
          ...(args.yName === undefined ? {} : { yName: args.yName }),
        }), result => `QC ${String(result.status)}: ${String(result.summary)}`, resolvePreset)
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_fastpath',
      description: [
        '六曲线快速通道：读一个 JSON manifest，批量跑 dsc/tensile/rheology/waxs/ftir/saxs/saxs_pro，写完整结果到磁盘，只回标量指标+QC（不回大数组），并可直接生成 HTML/MD 汇总报告。',
        'manifest: {title?, curves:[{id, kind, path, x?, y?, args?}], report?:{generate?, title?, name?}}；path 相对 manifest 文件；args 用工具同名 camelCase（如 polymer/heatingRateCPerMin/sampleMassMg/heatFlowUnit、peakCenters、op/qUnit）。',
        '每类曲线输出 metrics（DSC: Tg/Tcc/Tm/ΔHm/ΔHcc/Xc；拉伸: E/yield/UTS/εb/韧性；流变: 交点/η0/LVE/WLF；WAXS: Xc/峰位；FTIR: hbond/carbonyl；SAXS: Rg/Porod），QC PASS/WARN/FAIL，以及 curves/<id>.json 的完整路径与源文件 SHA-256。',
        '单条曲线失败不会中断整批（status=PARTIAL）；先生成汇总，再按需读 curves/*.json，不要把整条曲线数组塞回上下文。',
      ].join('\n'),
      parameters: {
        ...commonParameters(),
        manifestPath: { type: 'string', required: true, description: '快通道 manifest JSON 路径' },
        outputDir: { type: 'string', description: '输出目录（默认 manifest 同目录 fastpath-<timestamp>）' },
        generateReport: { type: 'boolean', description: '是否自动生成 HTML/MD 汇总（默认 true）' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args: ScienceArgs & {
        manifestPath: string; outputDir?: string; generateReport?: boolean
      }, exec) {
        const auth = authorize('pm_fastpath', args, exec, resolvePreset)
        if (!auth.ok) return toToolJson(auth)
        try {
          const root = sessionWorkspace(exec.agent)
          const path = resolveDataPath(args.manifestPath, root)
          const request: Record<string, unknown> = { manifestPath: path, workspaceRoot: root }
          if (args.outputDir !== undefined) request.outputDir = resolveDataPath(args.outputDir, root)
          if (args.generateReport !== undefined) request.generateReport = args.generateReport
          const result = await runScience('fastpath' as ScienceTool, request, { signal: exec.signal })
          if (args.record === false) return toToolJson({ ok: true, data: { analysis: result, evidence: null } })
          const qc = (result.qc ?? {}) as { PASS?: unknown; WARN?: unknown; FAIL?: unknown }
          const recorded = await engine.recordAnalysis(args.projectId, {
            tool: 'pm_fastpath',
            result,
            dataPath: path,
            claimSupport: args.claimSupport ?? `快速通道 ${String(result.okCount)}/${String(result.curveCount)} 曲线；QC PASS ${String(qc.PASS ?? 0)} / WARN ${String(qc.WARN ?? 0)} / FAIL ${String(qc.FAIL ?? 0)}`,
            ...(args.polarity === undefined ? {} : { polarity: args.polarity }),
            ...(args.strength === undefined ? {} : { strength: args.strength }),
            recordedBy: auth.actor,
          })
          return toToolJson({
            ok: true,
            data: { analysis: result, evidence: recorded.evidence, artifactPath: recorded.artifactPath, deduped: recorded.deduped },
          })
        } catch (cause) {
          return toToolJson(failure(cause))
        }
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_saxs_pro',
      description: 'SAXS 扩展分析：op=peaks 峰位/间距 d=2π/q*/Scherrer 相干长度 Lc；op=porod Porod 常数/不变量/比表面 S/V；op=kratky Kratky 峰；并登记证据',
      parameters: {
        ...commonParameters(),
        dataPath: { type: 'string', required: true },
        qColumn: { type: 'string', description: 'q 列' },
        intensityColumn: { type: 'string', description: '强度列' },
        op: { type: 'string', enum: ['peaks', 'porod', 'kratky'], required: true },
        qUnit: { type: 'string', enum: ['nm^-1', 'A^-1'], description: 'q 单位（默认 nm^-1）' },
        peakCenters: { type: 'array', items: { type: 'number' }, description: 'peaks 模式的可选峰位猜测（输入 q 单位）' },
        fitRange: { type: 'array', items: { type: 'number' }, description: 'porod 拟合窗口 [低, 高] q' },
        maxPeaks: { type: 'integer', description: 'peaks 模式最多峰数（默认 4）' },
        qcKind: { type: 'string', enum: ['saxs', 'waxs'], description: 'QC 量程口径：SAXS（q≤20 nm⁻¹）或 WAXS（q≤60 nm⁻¹）' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args: ScienceArgs & {
        dataPath: string; qColumn?: string; intensityColumn?: string; op: 'peaks' | 'porod' | 'kratky'
        qUnit?: 'nm^-1' | 'A^-1'; peakCenters?: number[]; fitRange?: number[]; maxPeaks?: number
        qcKind?: 'saxs' | 'waxs'
      }, exec) {
        const auth = authorize('pm_saxs_pro', args, exec, resolvePreset)
        if (!auth.ok) return toToolJson(auth)
        try {
          const root = sessionWorkspace(exec.agent)
          const path = resolveDataPath(args.dataPath, root)
          const dataset = await readCsvColumns(path, 5)
          const index = (name: string): number => {
            const found = dataset.columns.indexOf(name)
            if (found < 0) throw new ScienceFailure('COLUMN_NOT_FOUND', `${path} has no column ${name}: ${dataset.columns.join(', ')}`)
            return found
          }
          const qIndex = args.qColumn !== undefined ? index(args.qColumn) : (dataset.columns.includes('q') ? dataset.columns.indexOf('q') : 0)
          const iIndex = args.intensityColumn !== undefined ? index(args.intensityColumn) : (dataset.columns.includes('intensity') ? dataset.columns.indexOf('intensity') : 1)
          const q: number[] = []
          const intensity: number[] = []
          for (const row of dataset.rows) {
            const qv = Number(row[qIndex])
            const iv = Number(row[iIndex])
            if (!Number.isFinite(qv) || !Number.isFinite(iv)) throw new ScienceFailure('INVALID_CELL', 'q/intensity column contains a non-numeric cell')
            q.push(qv)
            intensity.push(iv)
          }
          const request: Record<string, unknown> = {
            q: q as unknown as number[],
            intensity,
            op: args.op,
          }
          if (args.qUnit !== undefined) request.qUnit = args.qUnit
          if (args.peakCenters !== undefined) request.peakCenters = args.peakCenters
          if (args.fitRange !== undefined) request.fitRange = args.fitRange
          if (args.maxPeaks !== undefined) request.maxPeaks = args.maxPeaks
          if (args.qcKind !== undefined) request.qcKind = args.qcKind
          const result = await runScience('saxs_pro', request, { signal: exec.signal })
          if (args.record === false) return toToolJson({ ok: true, data: { analysis: result, evidence: null } })
          const recorded = await engine.recordAnalysis(args.projectId, {
            tool: 'pm_saxs_pro',
            result,
            dataPath: path,
            claimSupport: args.claimSupport ?? `SAXS ${args.op}: ${JSON.stringify(args.op === 'peaks' ? result.peaks : args.op === 'porod' ? {
              kp: result.porodConstantKp, sv: result.surfaceToVolumeNmInv,
            } : { q: result.qPeakNmInv })}`,
            ...(args.polarity === undefined ? {} : { polarity: args.polarity }),
            ...(args.strength === undefined ? {} : { strength: args.strength }),
            recordedBy: auth.actor,
          })
          return toToolJson({
            ok: true,
            data: { analysis: result, evidence: recorded.evidence, artifactPath: recorded.artifactPath, deduped: recorded.deduped },
          })
        } catch (cause) {
          return toToolJson(failure(cause))
        }
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_literature_read',
      description: '读取工作区内的 PDF/TXT/MD 文献并返回文本与元数据（PDF 用 pypdf）。长文可按 startChar 分段读取：返回 truncated/nextStartChar，按 nextStartChar 续读直到 truncated=false（如 17 页论文约 55k 字符，2–3 段读完，含结论与参考文献）',
      parameters: {
        path: { type: 'string', required: true },
        maxChars: { type: 'integer' },
        startChar: { type: 'integer' },
        preset: { type: 'string' },
        actor: { type: 'string' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args: { path: string; maxChars?: number; startChar?: number; preset?: string; actor?: string }, exec) {
        const auth = authorize('pm_literature_read', args, exec, resolvePreset)
        if (!auth.ok) return toToolJson(auth)
        try {
          const root = sessionWorkspace(exec.agent)
          const path = resolveDataPath(args.path, root)
          const limit = Math.min(Math.max(args.maxChars ?? 16_000, 1_000), 30_000)
          const start = Math.max(0, Math.trunc(args.startChar ?? 0))
          if (!/\.pdf$/iu.test(path)) {
            const { readFile } = await import('node:fs/promises')
            const raw = await readFile(path)
            let text: string
            let encoding = 'utf-8'
            try {
              text = new TextDecoder('utf-8', { fatal: true }).decode(raw)
            } catch {
              try {
                text = new TextDecoder('windows-1252').decode(raw)
                encoding = 'windows-1252'
              } catch {
                text = raw.toString('latin1')
                encoding = 'latin-1'
              }
            }
            const window = text.slice(start, start + limit)
            const next = start + window.length
            return toToolJson({
              ok: true,
              data: {
                status: 'OK', path, pages: null, title: null, author: null,
                encoding, chars: text.length, startChar: start, truncated: next < text.length,
                nextStartChar: next < text.length ? next : null, text: window,
              },
            })
          }
          const result = await runScience('literature_read', {
            path, maxChars: limit, ...(start > 0 ? { startChar: start } : {}),
          }, { signal: exec.signal })
          return toToolJson({ ok: true, data: result })
        } catch (cause) {
          return toToolJson(failure(cause))
        }
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_literature_extract',
      description: '把已阅读文献的结构化结论逐条登记为 DOI/文件证据',
      parameters: {
        projectId: { type: 'string', required: true },
        sourceType: { type: 'string', enum: ['doi', 'file'], required: true },
        sourceRef: { type: 'string', required: true },
        title: { type: 'string', required: true },
        claims: {
          type: 'array',
          required: true,
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              claim: { type: 'string' },
              polarity: POLARITY,
              strength: STRENGTH,
            },
          },
        },
        preset: { type: 'string' },
        actor: { type: 'string' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args: {
        projectId: string
        sourceType: 'doi' | 'file'
        sourceRef: string
        title: string
        claims: { claim?: string; polarity?: 'supports' | 'refutes' | 'neutral'; strength?: 'strong' | 'moderate' | 'weak' }[]
        preset?: string
        actor?: string
      }, exec) {
        const auth = authorize('pm_literature_extract', args, exec, resolvePreset)
        if (!auth.ok) return toToolJson(auth)
        if (args.claims.length === 0) {
          return toToolJson({ ok: false, error: { code: 'INVALID_ARGUMENT', message: 'claims must not be empty' } })
        }
        try {
          const recorded: unknown[] = []
          for (const item of args.claims) {
            const claim = item.claim?.trim()
            if (claim === undefined || claim === '') continue
            const { evidence, deduped } = await engine.recordEvidence(args.projectId, {
              claimSupport: claim,
              polarity: item.polarity ?? 'neutral',
              strength: item.strength ?? 'moderate',
              sourceRef: { type: args.sourceType, ref: args.sourceRef },
              payload: { literature: args.title, claim },
              recordedBy: auth.actor,
            })
            recorded.push({ evidence, deduped })
          }
          return toToolJson({ ok: true, data: { title: args.title, sourceRef: args.sourceRef, recorded } })
        } catch (cause) {
          return toToolJson(failure(cause))
        }
      },
    }))
  })
}
