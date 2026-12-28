/** WAXS pro pipeline and human-readable HTML/MD reporting tools. */

import { mkdir } from 'node:fs/promises'
import { defineTool, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { Context } from '@deepseek-ai/cordis'
import type { PmResearchEngine } from './service.ts'
import { actingPreset, canUseTool, type PresetResolver } from './permissions.ts'
import { renderJson as render, toToolJson } from './tool-json.ts'
import {
  REPORT_PAYLOAD_EXAMPLE,
  REPORT_PAYLOAD_SCHEMA,
  validateReportPayload,
} from './report-payload.ts'
import {
  readCsvSeries,
  resolveDataPath,
  runScience,
  ScienceFailure,
  ScienceUnavailable,
  sessionWorkspace,
  type ScienceTool,
} from './science.ts'

/** Locate a JSON.parse error position and return a readable context window. */
export function jsonErrorContext(text: string, reason: string): Record<string, unknown> {
  const found = reason.match(/position (\d+)/u)
  const position = found === null
    ? (/unexpected end|unterminated/iu.test(reason) ? text.length : 0)
    : Math.min(Math.max(0, Number(found[1])), text.length)
  if (found === null && position === 0) return { position: 0, snippet: text.slice(0, 200), caret: '^' }
  const before = text.slice(0, position)
  const line = before.split('\n').length
  const lastBreak = before.lastIndexOf('\n')
  const column = position - lastBreak
  const start = Math.max(0, position - 80)
  const end = Math.min(text.length, position + 80)
  const snippet = text.slice(start, end)
  const caret = ' '.repeat(Math.max(0, position - start)) + '^'
  return { position, line, column, snippet, caret }
}

/** Shared optional authorization fields. */
interface ProArgs {
  readonly projectId?: string
  readonly preset?: string
  readonly actor?: string
  readonly claimSupport?: string
  readonly polarity?: 'supports' | 'refutes' | 'neutral'
  readonly strength?: 'strong' | 'moderate' | 'weak'
  readonly record?: boolean
}

/** Authorize or return the denial envelope. */
function authorize(
  tool: string,
  args: Pick<ProArgs, 'preset' | 'actor'>,
  exec: ToolRunContext,
  resolve?: PresetResolver,
): { ok: true; preset: string; actor: string } | { ok: false; error: Record<string, unknown> } {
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

const STRENGTH = { type: 'string', enum: ['strong', 'moderate', 'weak'] } as const
const POLARITY = { type: 'string', enum: ['supports', 'refutes', 'neutral'] } as const

function commonParameters(): Record<string, unknown> {
  return {
    projectId: { type: 'string' },
    claimSupport: { type: 'string' },
    polarity: POLARITY,
    strength: STRENGTH,
    record: { type: 'boolean' },
    preset: { type: 'string' },
    actor: { type: 'string' },
  }
}

/** Register the WAXS pro pipeline tools. */
export function registerWaxsProTools(ctx: Context, engine: PmResearchEngine, resolvePreset?: PresetResolver): void {
  ctx.inject(['tools'], (scope) => {
    scope.tools.register(defineTool({
      name: 'pm_waxs_pro',
      description: [
        'WAXS 进阶管线（实验室 MATLAB 脚本移植）：',
        'op=airremove 扣空气背底（k 系数法，样品+本底两列 CSV 或两文件）；',
        'op=peakfit 多峰 Gauss 面积拟合（峰角色 crystalline/amorphous，输出结晶度/FWHM/d 间距/Scherrer 尺寸/拟合曲线）；',
        'op=orientation 方位角 Hermans 取向度（Lorentzian 拟合 + 挡板/探测器间隙掩膜，输出 f_hkl/f_chain/cos²）。',
        '结果可登记证据。',
      ].join(''),
      parameters: {
        ...commonParameters(),
        projectId: { type: 'string', description: '登记证据的项目 ID（缺省则只做分析不登记）' },
        op: { type: 'string', enum: ['airremove', 'peakfit', 'orientation'], required: true },
        dataPath: { type: 'string', required: true, description: '样品 CSV（airremove 可为 sample 列所在文件）' },
        xColumn: { type: 'string' },
        yColumn: { type: 'string' },
        airPath: { type: 'string', description: 'airremove/orientation 的本底 CSV' },
        airColumn: { type: 'string' },
        edgePoints: { type: 'number', description: 'airremove k 估计的前 N 点均值（默认 10）' },
        window: { type: 'array', items: { type: 'number' }, description: 'airremove 的 2θ 窗口 [low, high]' },
        peaks: {
          type: 'array',
          description: 'peakfit 峰规格：[{center, width, role: crystalline|amorphous, centerBounds?, widthBounds?, areaBounds?}]',
          items: { type: 'object', additionalProperties: true },
        },
        fitRange: { type: 'array', items: { type: 'number' }, description: '[low, high]，peakfit/orientation 的拟合窗口' },
        wavelengthAngstrom: { type: 'number', description: '波长（默认 1.5418 Cu Kα；同步辐射按实际填）' },
        twoThetaPeak: { type: 'number', description: 'orientation：所取晶面的 2θ' },
        gapMasks: { type: 'array', items: { type: 'array', items: { type: 'number' } }, description: 'orientation：方位角剔除窗口 [[a,b],…]' },
        k: { type: 'number', description: 'orientation：沿用 airremove 输出的 k' },
        legacyBaselineSquare: { type: 'boolean', description: '复现 MATLAB 原积分 d² 行为（默认 false=修正版）' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args: ProArgs & {
        op: 'airremove' | 'peakfit' | 'orientation'
        dataPath: string
        xColumn?: string
        yColumn?: string
        airPath?: string
        airColumn?: string
        edgePoints?: number
        window?: number[]
        peaks?: Array<Record<string, unknown>>
        fitRange?: number[]
        wavelengthAngstrom?: number
        twoThetaPeak?: number
        gapMasks?: number[][]
        k?: number
        legacyBaselineSquare?: boolean
      }, exec) {
        const auth = authorize('pm_waxs_pro', args, exec, resolvePreset)
        if (!auth.ok) return toToolJson(auth)
        try {
          const root = sessionWorkspace(exec.agent)
          const path = resolveDataPath(args.dataPath, root)
          const sample = await readCsvSeries(path, {
            ...(args.xColumn === undefined ? {} : { x: args.xColumn }),
            ...(args.yColumn === undefined ? {} : { y: args.yColumn }),
          })
          let air: Awaited<ReturnType<typeof readCsvSeries>> | undefined
          if (args.airPath !== undefined) {
            air = await readCsvSeries(resolveDataPath(args.airPath, root), {
              ...(args.xColumn === undefined ? {} : { x: args.xColumn }),
              ...(args.airColumn === undefined ? {} : { y: args.airColumn }),
            })
          }
          const op = args.op
          const request: Record<string, unknown> = { op }
          if (op === 'airremove') {
            if (air === undefined) {
              return toToolJson({ ok: false, error: { code: 'INVALID_ARGS', message: 'airremove requires airPath' } })
            }
            request.twoTheta = sample.x
            request.sample = sample.y
            request.air = air.y
            if (args.edgePoints !== undefined) request.edgePoints = args.edgePoints
            if (args.window !== undefined) request.window = args.window
          } else if (op === 'peakfit') {
            request.twoTheta = sample.x
            request.intensity = sample.y
            if (args.peaks !== undefined) request.peaks = args.peaks
            if (args.fitRange !== undefined) request.fitRange = args.fitRange
            if (args.wavelengthAngstrom !== undefined) request.wavelengthAngstrom = args.wavelengthAngstrom
          } else {
            if (args.twoThetaPeak === undefined) {
              return toToolJson({ ok: false, error: { code: 'INVALID_ARGS', message: 'orientation requires twoThetaPeak' } })
            }
            request.azimuth = sample.x
            request.intensity = sample.y
            request.twoThetaPeak = args.twoThetaPeak
            if (air !== undefined) {
              request.air = air.y
              request.k = args.k ?? 1.0
            }
            if (args.gapMasks !== undefined) request.gapMasks = args.gapMasks
            if (args.fitRange !== undefined) request.fitRange = args.fitRange
            if (args.wavelengthAngstrom !== undefined) request.wavelengthAngstrom = args.wavelengthAngstrom
            if (args.legacyBaselineSquare === true) request.legacyBaselineSquare = true
          }
          const result = await runScience('waxs_pro' as ScienceTool, request, { signal: exec.signal })
          if (args.record === false || args.projectId === undefined) {
            return toToolJson({ ok: true, data: { analysis: result, evidence: null } })
          }
          const recorded = await engine.recordAnalysis(args.projectId, {
            tool: 'pm_waxs_pro',
            result,
            dataPath: path,
            claimSupport: args.claimSupport ?? `WAXS pro ${op}: ${JSON.stringify(result).slice(0, 160)}`,
            ...(args.polarity === undefined ? {} : { polarity: args.polarity }),
            ...(args.strength === undefined ? {} : { strength: args.strength }),
            recordedBy: auth.actor,
          })
          return toToolJson({
            ok: true,
            data: { analysis: result, evidence: recorded.evidence, artifactPath: recorded.artifactPath },
          })
        } catch (cause) {
          return toToolJson(failure(cause))
        }
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_analysis_report',
      description: [
        '把分析结果渲染为人类可读的 HTML + Markdown 双报告（自包含单文件 HTML，含 KPI 卡片、内嵌 SVG 图表、表格、结论与下一步）。',
        'payload 必须是下面 schema 规定的对象；不合规时不渲染，直接返回 error.code=REPORT_PAYLOAD_INVALID 并回传 schema 与最小示例。',
        `payload schema: ${JSON.stringify(REPORT_PAYLOAD_SCHEMA)}`,
        `minimal working example: ${JSON.stringify(REPORT_PAYLOAD_EXAMPLE)}`,
        '大数组（单条曲线 >1000 点）先写 JSON 文件，用 payloadPath 传入（文件内容就是 payload 对象本身，不要包一层）；JSON 语法错会返回出错位置上下文（line/column/snippet/caret）。',
        'dryRun=true 只校验 + lint 不写文件；相同 payload 再次渲染返回 unchanged=true 不重写。',
        '结果含 lint.warnings：gaps 建议用 {text, checkedColumns:[...]} 证明已逐列核验（含 Integral/派生列）；正文数字需带 EV-* 引用（或 section.numbersWithoutEvidence 显式豁免）；重复 KPI 标签需标 primary/uncertainty。',
        '输出写入 outputDir（相对工作区围栏）下的 <name>.md 与 <name>.html；任何分析完成后都应调用本工具生成面向人类的讲解报告。',
      ].join('\n'),
      parameters: {
        payloadPath: { type: 'string', description: '报告 payload 的 JSON 文件路径（与 payload 二选一）' },
        payload: { type: 'object', additionalProperties: true, description: '报告 payload 对象（与 payloadPath 二选一）' },
        outputDir: { type: 'string', required: true, description: '输出目录（工作区内相对路径或绝对路径，受围栏约束）' },
        name: { type: 'string', description: '报告文件名（不含扩展名，默认 report）' },
        dryRun: { type: 'boolean', description: 'true 时只校验 payload 并返回 lint，不写文件' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args: {
        payloadPath?: string
        payload?: Record<string, unknown>
        outputDir: string
        name?: string
        dryRun?: boolean
        preset?: string
        actor?: string
      }, exec) {
        const auth = authorize('pm_analysis_report', args, exec, resolvePreset)
        if (!auth.ok) return toToolJson(auth)
        try {
          const root = sessionWorkspace(exec.agent)
          let payload = args.payload
          if (payload === undefined) {
            if (args.payloadPath === undefined) {
              return toToolJson({
                ok: false,
                error: {
                  code: 'INVALID_ARGS',
                  message: 'payload 或 payloadPath 必须提供一个',
                  schema: REPORT_PAYLOAD_SCHEMA,
                  example: REPORT_PAYLOAD_EXAMPLE,
                },
              })
            }
            const { readFile } = await import('node:fs/promises')
            const text = await readFile(resolveDataPath(args.payloadPath, root), 'utf8')
            try {
              payload = JSON.parse(text) as Record<string, unknown>
            } catch (cause) {
              const message = cause instanceof Error ? cause.message : String(cause)
              return toToolJson({
                ok: false,
                error: {
                  code: 'REPORT_PAYLOAD_UNREADABLE',
                  message: `payloadPath 不是合法 JSON：${message}`,
                  context: jsonErrorContext(text, message),
                  schema: REPORT_PAYLOAD_SCHEMA,
                  example: REPORT_PAYLOAD_EXAMPLE,
                  hint: 'payload 文件必须是单个 JSON 对象（不要包一层、不要尾逗号）；按 context.caret 指向的位置修正。',
                },
              })
            }
          }
          const problems = validateReportPayload(payload)
          if (problems.length > 0) {
            return toToolJson({
              ok: false,
              error: {
                code: 'REPORT_PAYLOAD_INVALID',
                message: `报告 payload 不合规：${problems.join('；')}`,
                problems,
                schema: REPORT_PAYLOAD_SCHEMA,
                example: REPORT_PAYLOAD_EXAMPLE,
                hint: '按 example 的结构重写 payload；表格必须是 {headers, rows}，曲线点必须是 [[x,y],…] 且至少 2 点。',
              },
            })
          }
          const outDir = resolveDataPath(args.outputDir, root)
          if (args.dryRun !== true) await mkdir(outDir, { recursive: true })
          const result = await runScience('report' as ScienceTool, {
            payload,
            outputDir: outDir,
            name: args.name ?? 'report',
            dryRun: args.dryRun === true,
          }, { signal: exec.signal })
          return toToolJson({ ok: true, data: result })
        } catch (cause) {
          return toToolJson(failure(cause))
        }
      },
    }))
  })
}
