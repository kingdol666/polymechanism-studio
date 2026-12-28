/** Agent-facing pm tools: permission-checked handlers over the research engine. */

import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { defineTool, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { Context } from '@deepseek-ai/cordis'
import type { PmResearchEngine } from './service.ts'
import { actingPreset, canUseTool, type PresetResolver } from './permissions.ts'
import { renderJson, toToolJson } from './tool-json.ts'
import { sessionWorkspace } from './science.ts'
import { registerMechanismTools } from './tools-mechanism.ts'
import { registerKnowledgeTools } from './tools-knowledge.ts'
import { registerSimTools } from './tools-sim.ts'
import { registerScienceTools } from './tools-science.ts'
import { registerLiteratureTools } from './tools-literature.ts'
import { registerDesignTools } from './tools-design.ts'
import { registerWaxsProTools } from './tools-waxspro.ts'

/** Structured tool envelope (docs 09 §1). */
type PmEnvelope = Record<string, unknown>

const DOMAIN_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/u
const BUILTIN_DOMAINS = ['pva-optical-film', 'generic-polymer'] as const

/**
 * List the workspace-registered domain ids (`<workspace>/domains/<id>/domain.json`).
 * @param root - workspace root from the calling agent session.
 * @returns registered ids; empty when the workspace has no registry yet.
 */
async function registeredDomainIds(root: string): Promise<string[]> {
  const ids: string[] = []
  let entries: import('node:fs').Dirent[] = []
  try {
    entries = await readdir(join(root, 'domains'), { withFileTypes: true })
  } catch {
    return ids
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    try {
      const raw = await readFile(join(root, 'domains', entry.name, 'domain.json'), 'utf8')
      const parsed = JSON.parse(raw) as { id?: unknown }
      ids.push(typeof parsed.id === 'string' && parsed.id.length > 0 ? parsed.id : entry.name)
    } catch {
      // A malformed domain.json does not register a domain.
    }
  }
  return ids
}

function failure(code: string, message: string, hint?: string): PmEnvelope {
  return hint === undefined ? { ok: false, error: { code, message } } : { ok: false, error: { code, message, hint } }
}

/** Evidence ids that are not present in the project ledger. */
async function missingEvidenceIds(
  engine: PmResearchEngine,
  projectId: string,
  ids: readonly string[] | undefined,
): Promise<string[]> {
  if (ids === undefined || ids.length === 0) return []
  const ledger = await engine.queryEvidence(projectId)
  const known = new Set(ledger.map(item => item.id))
  return [...new Set(ids.filter(id => !known.has(id)))]
}

/** Common arguments every pm tool accepts for authorization. */
interface AuthArgs {
  readonly preset?: string
  readonly actor?: string
}

/** Resolved acting identity for one authorized call. */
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

/**
 * Authorize or produce a PERMISSION_DENIED envelope. The session header's
 * committed preset wins over the model's `preset` hint.
 * @param tool - tool name.
 * @param args - model arguments.
 * @param exec - execution context carrying the live Agent.
 * @returns the resolved identity, or a denial envelope.
 */
function authorize(tool: string, args: AuthArgs, exec: ToolRunContext, resolve?: PresetResolver): Auth | Denial {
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

/** Shared render for JSON envelopes. */
/**
 * Register every pm tool on the Host tool runtime.
 * @param ctx - Host context providing `tools`.
 * @param engine - research engine facade.
 */
export function registerPmTools(ctx: Context, engine: PmResearchEngine, resolvePreset?: PresetResolver): void {
  ctx.inject(['tools'], (scope) => {
    scope.tools.register(defineTool({
      name: 'pm_project_create',
      description: '创建高分子科研项目（题目 + 机理问题 + 领域）。domain 用工作区已注册的领域 id（domain_bootstrap/domains/<id>/domain.json），未注册时允许内置 pva-optical-film / generic-polymer；注册表非空但给的 id 不在其中会被拒绝并列出可用 id。',
      parameters: {
        title: { type: 'string', required: true },
        question: { type: 'string', required: true },
        domain: { type: 'string', required: true, description: '领域 id（如 pla-phsq），须为小写字母/数字/连字符。' },
        preset: { type: 'string' },
        actor: { type: 'string' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: renderJson },
      async execute(args, exec) {
        const auth = authorize('pm_project_create', args, exec, resolvePreset)
        if (!auth.ok) return toToolJson(auth)
        const domain = (args.domain ?? '').trim()
        if (!DOMAIN_ID_PATTERN.test(domain)) {
          return toToolJson(failure('INVALID_ARGUMENT', `domain "${domain}" is not a valid domain id`, 'use lowercase letters, digits and hyphens, e.g. pla-phsq'))
        }
        const builtin = (BUILTIN_DOMAINS as readonly string[]).includes(domain)
        if (!builtin) {
          const registered = await registeredDomainIds(sessionWorkspace(exec.agent))
          if (registered.length > 0 && !registered.includes(domain)) {
            return toToolJson(failure(
              'DOMAIN_NOT_REGISTERED',
              `domain "${domain}" is not registered in this workspace`,
              `registered: ${registered.join(', ')}; run domain_bootstrap first or use one of them`,
            ))
          }
        }
        const project = await engine.createProject({
          title: args.title,
          question: args.question,
          domain,
        }, auth.actor)
        return toToolJson({ ok: true, data: { project } })
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_evidence_record',
      description: '登记一条可引用证据（自动哈希与去重）',
      parameters: {
        projectId: { type: 'string', required: true },
        claimSupport: { type: 'string', required: true },
        polarity: { type: 'string', enum: ['supports', 'refutes', 'neutral'], required: true },
        strength: { type: 'string', enum: ['strong', 'moderate', 'weak'], required: true },
        sourceType: { type: 'string', enum: ['doi', 'dataset', 'file', 'run'], required: true },
        sourceRef: { type: 'string', required: true },
        payload: { type: 'object', additionalProperties: true },
        preset: { type: 'string' },
        actor: { type: 'string' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: renderJson },
      async execute(args, exec) {
        const auth = authorize('pm_evidence_record', args, exec, resolvePreset)
        if (!auth.ok) return toToolJson(auth)
        try {
          const { evidence, deduped } = await engine.recordEvidence(args.projectId, {
            claimSupport: args.claimSupport,
            polarity: args.polarity,
            strength: args.strength,
            sourceRef: { type: args.sourceType, ref: args.sourceRef },
            ...(args.payload === undefined ? {} : { payload: args.payload }),
            recordedBy: auth.actor,
          })
          return toToolJson({ ok: true, data: { evidence, deduped } })
        } catch (cause) {
          return toToolJson(failure('NOT_FOUND', cause instanceof Error ? cause.message : String(cause), 'create the project first with pm_project_create'))
        }
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_evidence_query',
      description: '查询项目的证据账本。大账本建议分页（limit/offset）或按 ids 精确取：单次响应过大可能被模型传输层截断，分页可保证每条 payload 完整抵达。',
      parameters: {
        projectId: { type: 'string', required: true },
        ids: { type: 'array', items: { type: 'string' }, description: '只取这些证据 id（可选）' },
        limit: { type: 'integer', description: '最多返回条数（可选；缺省返回全部）' },
        offset: { type: 'integer', description: '跳过前 N 条（配合 limit 分页，默认 0）' },
        preset: { type: 'string' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: renderJson },
      async execute(args, exec) {
        const auth = authorize('pm_evidence_query', args, exec, resolvePreset)
        if (!auth.ok) return toToolJson(auth)
        const items = await engine.queryEvidence(args.projectId)
        const wanted = Array.isArray(args.ids) && args.ids.length > 0
          ? new Set(args.ids.map(id => String(id)))
          : undefined
        const filtered = wanted === undefined ? items : items.filter(item => wanted.has(item.id))
        const offset = Math.max(0, Math.trunc(Number(args.offset ?? 0)) || 0)
        const limitRaw = args.limit === undefined ? undefined : Math.trunc(Number(args.limit))
        const limit = limitRaw === undefined || !Number.isFinite(limitRaw) || limitRaw <= 0 ? undefined : limitRaw
        const page = filtered.slice(offset, limit === undefined ? undefined : offset + limit)
        return toToolJson({
          ok: true,
          data: {
            items: page,
            total: filtered.length,
            ledgerTotal: items.length,
            returned: page.length,
            offset,
            ...(limit === undefined ? {} : { limit }),
          },
        })
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_evidence_verify',
      description: '校验项目证据链的哈希完整性',
      parameters: {
        projectId: { type: 'string', required: true },
        preset: { type: 'string' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: renderJson },
      async execute(args, exec) {
        const auth = authorize('pm_evidence_verify', args, exec, resolvePreset)
        if (!auth.ok) return toToolJson(auth)
        return toToolJson({ ok: true, data: await engine.verifyEvidence(args.projectId) })
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_hypothesis_propose',
      description: '提出科研假设（状态 proposed，必须可被证据迁移）',
      parameters: {
        projectId: { type: 'string', required: true },
        statement: { type: 'string', required: true },
        competitors: { type: 'array', items: { type: 'string' } },
        mechanismEdgeIds: { type: 'array', items: { type: 'string' } },
        evidenceIds: { type: 'array', items: { type: 'string' } },
        testDesign: {
          type: 'object',
          additionalProperties: false,
          properties: {
            design: { type: 'string' },
            observable: { type: 'string' },
            expectedIfTrue: { type: 'string' },
            expectedIfFalse: { type: 'string' },
          },
        },
        preset: { type: 'string' },
        actor: { type: 'string' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: renderJson },
      async execute(args, exec) {
        const auth = authorize('pm_hypothesis_propose', args, exec, resolvePreset)
        if (!auth.ok) return toToolJson(auth)
        const test = args.testDesign === undefined ? undefined : {
          design: args.testDesign.design ?? '',
          observable: args.testDesign.observable ?? '',
          expectedIfTrue: args.testDesign.expectedIfTrue ?? '',
          expectedIfFalse: args.testDesign.expectedIfFalse ?? '',
        }
        try {
          const missing = await missingEvidenceIds(engine, args.projectId, args.evidenceIds)
          if (missing.length > 0) {
            return toToolJson(failure(
              'INVALID_EVIDENCE_ID',
              `unknown evidenceIds: ${missing.join(', ')}`,
              'IDs must exist in the project ledger; call pm_evidence_query to refresh them (context compaction can corrupt remembered IDs)',
            ))
          }
          const hypothesis = await engine.proposeHypothesis(args.projectId, {
            statement: args.statement,
            competitors: args.competitors ?? [],
            mechanismEdgeIds: args.mechanismEdgeIds ?? [],
            evidenceIds: args.evidenceIds ?? [],
            ...(test === undefined ? {} : { discriminatingTest: test }),
          }, auth.actor)
          return toToolJson({ ok: true, data: { hypothesis } })
        } catch (cause) {
          return toToolJson(failure('NOT_FOUND', cause instanceof Error ? cause.message : String(cause), 'create the project first with pm_project_create'))
        }
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_hypothesis_transition',
      description: [
        '假设状态迁移（服务端状态机 + 证据门槛强制）。',
        '合法转移表：proposed→conditional/archived；conditional→under_test/archived；under_test→supported/refuted/conditional/archived；supported/refuted→archived。',
        '非法转移返回 GATE_BLOCKED + detail.legalPathToTarget（最短合法链）与对应 hint；结论被证据门槛拒绝时 hint 才要求补证据（≥2 条含 ≥1 strong 且极性匹配，并显式排除竞争者）。',
      ].join('\n'),
      parameters: {
        projectId: { type: 'string', required: true },
        hypothesisId: { type: 'string', required: true },
        to: { type: 'string', enum: ['conditional', 'under_test', 'supported', 'refuted', 'archived'], required: true },
        rationale: { type: 'string', required: true },
        evidenceIds: { type: 'array', items: { type: 'string' } },
        excludedCompetitors: { type: 'array', items: { type: 'string' } },
        preset: { type: 'string' },
        actor: { type: 'string' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: renderJson },
      async execute(args, exec) {
        const auth = authorize('pm_hypothesis_transition', args, exec, resolvePreset)
        if (!auth.ok) return toToolJson(auth)
        const missing = await missingEvidenceIds(engine, args.projectId, args.evidenceIds)
        if (missing.length > 0) {
          return toToolJson(failure(
            'INVALID_EVIDENCE_ID',
            `unknown evidenceIds: ${missing.join(', ')}`,
            'IDs must exist in the project ledger; call pm_evidence_query to refresh them (context compaction can corrupt remembered IDs)',
          ))
        }
        const verdict = await engine.transitionHypothesis(
          args.projectId, args.hypothesisId, args.to, args.rationale, auth.actor,
          args.evidenceIds, args.excludedCompetitors,
        )
        if (!verdict.legal) {
          const detail = verdict.detail
          if (detail?.kind === 'illegal-transition') {
            const path = detail.legalPathToTarget
            const hint = path !== null && path.length > 1
              ? `to reach ${detail.to}: ${path.join(' → ')}; call pm_hypothesis_transition step by step (each step is audit-logged)`
              : `from ${detail.from} the legal next states are: ${detail.allowed.join(', ')}`
            return toToolJson({
              ok: false,
              error: { code: 'GATE_BLOCKED', message: verdict.reason ?? 'transition blocked', hint, detail },
            })
          }
          if (detail?.kind === 'conclusion-gate' || detail?.kind === 'missing-discriminating-test') {
            const hint = detail.kind === 'missing-discriminating-test'
              ? 'the hypothesis needs a discriminatingTest (propose it in pm_hypothesis_propose) before a conclusion'
              : 'conclusion gate: cite at least 2 evidence items including 1 strong with matching polarity (supports for supported / refutes for refuted), and list every declared competitor in excludedCompetitors; then retry'
            return toToolJson({
              ok: false,
              error: { code: 'GATE_BLOCKED', message: verdict.reason ?? 'transition blocked', hint, detail },
            })
          }
          return toToolJson(failure('GATE_BLOCKED', verdict.reason ?? 'transition blocked', 'transition blocked by the state machine or scientific gate; see error.detail'))
        }
        return toToolJson({ ok: true, data: { hypothesis: verdict.hypothesis } })
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_hypothesis_query',
      description: '查询项目假设（只读状态机视图）：返回每条假设的 id/statement/status/competitors/evidenceIds/discriminatingTest 与按状态计数；收尾核对终态、报告引用前用它，不必依赖 transition 回执。',
      parameters: {
        projectId: { type: 'string', required: true },
        status: { type: 'string', enum: ['proposed', 'conditional', 'under_test', 'supported', 'refuted', 'archived'] },
        preset: { type: 'string' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: renderJson },
      async execute(args, exec) {
        const auth = authorize('pm_hypothesis_query', args, exec, resolvePreset)
        if (!auth.ok) return toToolJson(auth)
        const project = await engine.getProject(args.projectId)
        if (project === undefined) return toToolJson(failure('NOT_FOUND', `project ${args.projectId} not found`, 'create the project first with pm_project_create'))
        const all = await engine.listHypotheses(args.projectId)
        const items = args.status === undefined ? all : all.filter(item => item.status === args.status)
        const byStatus: Record<string, number> = {}
        for (const item of all) byStatus[item.status] = (byStatus[item.status] ?? 0) + 1
        return toToolJson({ ok: true, data: { items, total: items.length, byStatus } })
      },
    }))

    const engineRegistrars = [
      registerMechanismTools,
      registerKnowledgeTools,
      registerSimTools,
      registerScienceTools,
      registerWaxsProTools,
    ] as const
    for (const register of engineRegistrars) register(ctx, engine, resolvePreset)
    const presetRegistrars = [registerLiteratureTools, registerDesignTools] as const
    for (const register of presetRegistrars) register(ctx, resolvePreset)
  })
}
