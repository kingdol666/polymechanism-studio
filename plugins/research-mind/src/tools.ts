/** Agent-facing mind_* tools: preset-checked wrappers over the SciBrain service. */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { canUseMindTool, mindActingPreset, type MindPresetResolver } from './permissions.ts'
import type { LearnInput, MindService, SourceInput, SynthesizeInput } from './service.ts'
import { REVIEW_ACTIONS, SOURCE_KINDS, UNIT_STATUSES, UNIT_TYPES, type MindError, type UnitStatus, type UnitType } from './types.ts'
import { normalizeUnitPatch } from './vault.ts'

type Auth =
  | { readonly ok: true; readonly preset: string; readonly actor: string }
  | { readonly ok: false; readonly error: MindError }

/** Authorize one call from runtime attribution only; the audit actor is always the acting preset. */
function authorize(tool: string, exec: ToolRunContext, resolve?: MindPresetResolver): Auth {
  const preset = mindActingPreset(exec, resolve)
  if (preset === undefined || !canUseMindTool(tool, preset)) {
    return {
      ok: false,
      error: {
        code: 'PERMISSION_DENIED',
        message: `preset ${preset ?? '(unattributed)'} may not call ${tool}`,
        hint: 'allowed presets: docs/polymechanism/13-研究心智知识网络设计.md §5',
      },
    }
  }
  return { ok: true, preset, actor: `preset:${preset}` }
}

const render = (_args: unknown, value: unknown): Array<{ type: 'text'; text: string }> => [
  { type: 'text', text: JSON.stringify(value) },
]

/**
 * Lossless-JSON projection required by the tool runtime: strips prototypes and
 * readable-only interface shapes so envelopes satisfy `Record<string, JsonValue>`.
 */
function toToolJson(value: unknown): Record<string, JsonValue> {
  return JSON.parse(JSON.stringify(value)) as Record<string, JsonValue>
}

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.filter((entry): entry is string => typeof entry === 'string' && entry.trim() !== '').map(entry => entry.trim())
}

function unitTypes(value: unknown): UnitType[] | undefined {
  const list = stringList(value)
  if (list === undefined) return undefined
  const filtered = list.filter((entry): entry is UnitType => (UNIT_TYPES as readonly string[]).includes(entry))
  return filtered.length > 0 ? filtered : undefined
}

function unitStatuses(value: unknown): UnitStatus[] | undefined {
  const list = stringList(value)
  if (list === undefined) return undefined
  const filtered = list.filter((entry): entry is UnitStatus => (UNIT_STATUSES as readonly string[]).includes(entry))
  return filtered.length > 0 ? filtered : undefined
}

/** Register the ten mind_* tools on the Host tool runtime.
 * Authorization and audit identity come from the calling session (registry → header), never
 * from arguments the model writes: no tool accepts a `preset` or `actor` hint.
 * @param ctx - Host Cordis context.
 * @param service - SciBrain service facade.
 * @param resolvePreset - optional live preset lookup (composed registry binding).
 * @param sessionOf - optional root-session lookup for the calling agent (reflection scope).
 */
export function registerMindTools(ctx: Context, service: MindService, resolvePreset?: MindPresetResolver, sessionOf?: (exec: ToolRunContext) => string | undefined): void {
  ctx.inject(['tools'], (scope) => {
    scope.tools.register(defineTool({
      name: 'mind_source',
      description: '登记/更新学习来源（论文 paper / 综述 review / 任务 task / 人工 human / 网页 web）：作为 mind_learn 的溯源锚点；同一 kind+ref 幂等合并 keyPoints/tags。',
      parameters: {
        kind: { type: 'string', enum: [...SOURCE_KINDS], description: '来源类型' },
        title: { type: 'string', required: true, description: '来源标题' },
        ref: { type: 'string', description: 'DOI / URL / sessionId / projectId 等唯一引用' },
        summary: { type: 'string', description: '这个来源教了什么（一两句话）' },
        keyPoints: { type: 'array', items: { type: 'string' }, description: '要点列表' },
        tags: { type: 'array', items: { type: 'string' } },
        domains: { type: 'array', items: { type: 'string' } },
        scope: { type: 'string', description: 'global | domain:<id> | workspace:<slug> | project:<id>' },
        projectId: { type: 'string', description: '可选：来源项目 id（自动打 project:<id> 标签）' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args, exec) {
        const a = args as unknown as { kind?: string; title: string; ref?: string; summary?: string; keyPoints?: unknown; tags?: unknown; domains?: unknown; scope?: string; projectId?: string }
        const auth = authorize('mind_source', exec, resolvePreset)
        if (!auth.ok) return toToolJson(auth)
        const input: SourceInput = {
          title: a.title,
          ...(a.kind === undefined ? {} : { kind: a.kind }),
          ...(a.ref === undefined ? {} : { ref: a.ref }),
          ...(a.summary === undefined ? {} : { summary: a.summary }),
          ...(stringList(a.keyPoints) === undefined ? {} : { keyPoints: stringList(a.keyPoints) as string[] }),
          ...(stringList(a.tags) === undefined ? {} : { tags: stringList(a.tags) as string[] }),
          ...(stringList(a.domains) === undefined ? {} : { domains: stringList(a.domains) as string[] }),
          ...(a.scope === undefined ? {} : { scope: a.scope }),
          ...(a.projectId === undefined ? {} : { projectId: a.projectId }),
        }
        return toToolJson(await service.source(input, auth.actor))
      },
    }))

    scope.tools.register(defineTool({
      name: 'mind_learn',
      description: [
        '把学到的内容结构化沉淀进 SciBrain 知识网（科学大脑；新单元状态 candidate，未核实，可按方法建议使用但不是证据）。',
        'units 每项：type=paradigm（科研范式：whenToUse+steps+heuristics+pitfalls+checks）| experience（经验：category=heuristic|pitfall|correction|rule，summary 写成一条可执行规则）| concept（知识：summary+conditions）。',
        '字段类型：title/summary/whenToUse 是字符串；checks/conditions/steps/pitfalls/heuristics/tags 都是字符串数组。',
        '不写一次性数值/流水账；用 source 或 sourceId 记录出处（论文 DOI/任务项目），自动防重（相似单元返回 duplicates/similar）。',
        '复盘时带 signalIds（来自 mind_reflect）：每条经验溯源到具体学习信号，并把它们标记为已复盘。',
      ].join('\n'),
      parameters: {
        units: { type: 'array', required: true, items: { type: 'object', additionalProperties: true }, description: '要学习的单元对象数组（≤20 项）' },
        sourceId: { type: 'string', description: '已有来源节点 id（SR-...）' },
        source: {
          type: 'object',
          additionalProperties: true,
          properties: {
            kind: { type: 'string' },
            title: { type: 'string' },
            ref: { type: 'string' },
            summary: { type: 'string' },
          },
          description: '可选：同时登记学习来源 {kind,title,ref,summary,...}',
        },
        allowDuplicate: { type: 'boolean', description: '默认 false：与已有节点高度相似时不新建' },
        projectId: { type: 'string', description: '可选：来源项目 id（证据/任务溯源）' },
        signalIds: { type: 'array', items: { type: 'string' }, description: '复盘：这些单元蒸馏自哪些学习信号（mind_reflect 返回的 id，SG-...）' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args, exec) {
        const a = args as unknown as { units: unknown[]; sourceId?: string; source?: Record<string, unknown>; allowDuplicate?: boolean; projectId?: string; signalIds?: unknown }
        const auth = authorize('mind_learn', exec, resolvePreset)
        if (!auth.ok) return toToolJson(auth)
        if (!Array.isArray(a.units)) {
          return toToolJson({ ok: false, error: { code: 'INVALID_ARGUMENT', message: 'units must be an array of unit objects' } })
        }
        const source = a.source === undefined
          ? undefined
          : {
            ...(typeof a.source.kind === 'string' ? { kind: a.source.kind } : {}),
            ...(typeof a.source.title === 'string' ? { title: a.source.title } : { title: '' }),
            ...(typeof a.source.ref === 'string' ? { ref: a.source.ref } : {}),
            ...(typeof a.source.summary === 'string' ? { summary: a.source.summary } : {}),
            ...(stringList(a.source.keyPoints) === undefined ? {} : { keyPoints: stringList(a.source.keyPoints) as string[] }),
            ...(stringList(a.source.tags) === undefined ? {} : { tags: stringList(a.source.tags) as string[] }),
            ...(stringList(a.source.domains) === undefined ? {} : { domains: stringList(a.source.domains) as string[] }),
            ...(typeof a.source.scope === 'string' ? { scope: a.source.scope } : {}),
          }
        if (source !== undefined && source.title === '') {
          return toToolJson({ ok: false, error: { code: 'INVALID_ARGUMENT', message: 'source.title is required when source is provided' } })
        }
        const input: LearnInput = {
          units: a.units,
          ...(a.sourceId === undefined ? {} : { sourceId: a.sourceId }),
          ...(source === undefined ? {} : { source }),
          ...(a.allowDuplicate === undefined ? {} : { allowDuplicate: a.allowDuplicate }),
          ...(a.projectId === undefined ? {} : { projectId: a.projectId }),
          ...(stringList(a.signalIds) === undefined ? {} : { signalIds: stringList(a.signalIds) as string[] }),
        }
        return toToolJson(await service.learn(input, auth.actor))
      },
    }))

    scope.tools.register(defineTool({
      name: 'mind_recall',
      description: [
        '按需检索 SciBrain 知识网（科学大脑）：查有没有可用的科研范式/经验/知识/技能（命中含 active 与 candidate，candidate 标记 unverified）。',
        '任务开始、设计分析方案前、遇到异常/失败后先 query 一下；结果只是方法建议，不能当证据引用。',
        '不带 query 时返回「思维结构摘要」（active 范式 + 高频经验/陷阱 + 已发布技能）。采纳某条后可用 mind_apply 记录效果。',
      ].join('\n'),
      parameters: {
        query: { type: 'string', description: '检索语句（中文/英文均可）；省略=思维结构摘要' },
        types: { type: 'array', items: { type: 'string' }, description: '可选：限定类型 paradigm|experience|concept|skill|source' },
        statuses: { type: 'array', items: { type: 'string' }, description: '可选：限定状态 candidate|active|rejected|deprecated（默认 active+candidate）' },
        tags: { type: 'array', items: { type: 'string' }, description: '可选：必须同时具备的标签' },
        domains: { type: 'array', items: { type: 'string' }, description: '可选：领域过滤' },
        limit: { type: 'integer', description: '最多返回条数（默认 8；brief 模式 18）' },
        expand: { type: 'boolean', description: '默认 true：一跳关联节点扩展' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args, exec) {
        const a = args as unknown as { query?: string; types?: unknown; statuses?: unknown; tags?: unknown; domains?: unknown; limit?: number; expand?: boolean }
        const auth = authorize('mind_recall', exec, resolvePreset)
        if (!auth.ok) return toToolJson(auth)
        const types = unitTypes(a.types)
        const statuses = unitStatuses(a.statuses)
        const tags = stringList(a.tags)
        const domains = stringList(a.domains)
        return toToolJson(await service.recall({
          ...(a.query === undefined ? {} : { query: a.query }),
          ...(types === undefined ? {} : { types }),
          ...(statuses === undefined ? {} : { statuses }),
          ...(tags === undefined ? {} : { tags }),
          ...(domains === undefined ? {} : { domains }),
          ...(typeof a.limit === 'number' ? { limit: a.limit } : {}),
          ...(typeof a.expand === 'boolean' ? { expand: a.expand } : {}),
        }))
      },
    }))

    scope.tools.register(defineTool({
      name: 'mind_get',
      description: '读取 SciBrain 某个节点全文（fields + body + rev + usage + 邻居/组成节点；skill 节点附带 SKILL.md 预览）。',
      parameters: {
        id: { type: 'string', required: true, description: '节点 id（PD-... / EX-... / CN-... / SK-... / SR-...）' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args, exec) {
        const a = args as unknown as { id: string }
        const auth = authorize('mind_get', exec, resolvePreset)
        if (!auth.ok) return toToolJson(auth)
        return toToolJson(await service.get(a.id))
      },
    }))

    scope.tools.register(defineTool({
      name: 'mind_apply',
      description: '记录一次对知识网节点的应用与效果反馈（used/helped/not-applicable/harmful）：helped 提升排序，harmful 降权并标记待复核。',
      parameters: {
        unitIds: { type: 'array', required: true, items: { type: 'string' }, description: '被应用的节点 id 列表（≤20）' },
        outcome: { type: 'string', enum: ['used', 'helped', 'not-applicable', 'harmful'], description: '应用结果（默认 used；任务结束可补 helped/harmful）' },
        context: { type: 'string', description: '应用场景/任务简述' },
        note: { type: 'string', description: '补充说明' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args, exec) {
        const a = args as unknown as { unitIds: unknown; outcome?: string; context?: string; note?: string }
        const auth = authorize('mind_apply', exec, resolvePreset)
        if (!auth.ok) return toToolJson(auth)
        const unitIds = stringList(a.unitIds)
        if (unitIds === undefined || unitIds.length === 0) {
          return toToolJson({ ok: false, error: { code: 'INVALID_ARGUMENT', message: 'unitIds must be a non-empty array of unit ids' } })
        }
        return toToolJson(await service.apply({
          unitIds,
          ...(a.outcome === undefined ? {} : { outcome: a.outcome }),
          ...(a.context === undefined ? {} : { context: a.context }),
          ...(a.note === undefined ? {} : { note: a.note }),
        }, auth.actor))
      },
    }))

    scope.tools.register(defineTool({
      name: 'mind_update',
      description: '修订知识网节点（纠错/补充）。必填 patch 字段均为可选；status 不能在这里改（用 mind_review）。可带 expectedRev 防并发覆盖；复盘时可带 signalIds 把学习信号挂到被修正的节点上。',
      parameters: {
        id: { type: 'string', required: true, description: '节点 id' },
        expectedRev: { type: 'string', description: '可选：读取时的 rev（乐观并发）' },
        patch: {
          type: 'object',
          required: true,
          additionalProperties: true,
          description: '要改的字段：title/summary/whenToUse/category/steps/heuristics/pitfalls/checks/conditions/tags/domains/scope/confidence/body/slug 等',
        },
        signalIds: { type: 'array', items: { type: 'string' }, description: '复盘：促成这次修订的学习信号 id（SG-...）' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args, exec) {
        const a = args as unknown as { id: string; expectedRev?: string; patch: unknown; signalIds?: unknown }
        const auth = authorize('mind_update', exec, resolvePreset)
        if (!auth.ok) return toToolJson(auth)
        const parsed = normalizeUnitPatch(a.patch)
        if (!parsed.ok) return toToolJson(parsed)
        return toToolJson(await service.update(a.id, parsed.patch, auth.actor, a.expectedRev, stringList(a.signalIds)))
      },
    }))

    scope.tools.register(defineTool({
      name: 'mind_reflect',
      description: [
        '复盘：返回本会话（含其子代理）尚未复盘的学习信号——大脑自动记录的工具失败/纠错、门控拦截、假设判定、QC 告警、被判有害的经验、用户纠正——以及已自动入库的程序性经验清单。',
        '任务收尾、被提醒「有未复盘信号」或 reviewer 汇总时调用：按每条的 guidance 提炼可迁移的教训，再用 mind_learn(units, signalIds) 沉淀；all=true 汇总所有会话。',
      ].join('\n'),
      parameters: {
        all: { type: 'boolean', description: 'true：汇总所有会话的未复盘信号（reviewer 复盘用）' },
        sessionId: { type: 'string', description: '可选：指定会话 id（默认当前会话）' },
        limit: { type: 'integer', description: '最多返回条数（默认 40）' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args, exec) {
        const a = args as unknown as { all?: boolean; sessionId?: string; limit?: number }
        const auth = authorize('mind_reflect', exec, resolvePreset)
        if (!auth.ok) return toToolJson(auth)
        const fallback = a.all === true || (typeof a.sessionId === 'string' && a.sessionId.trim() !== '') ? undefined : sessionOf?.(exec)
        const result = await service.reflect({
          ...(a.all === true ? { all: true } : {}),
          ...(typeof a.sessionId === 'string' && a.sessionId.trim() !== '' ? { sessionId: a.sessionId } : {}),
          ...(typeof a.limit === 'number' ? { limit: a.limit } : {}),
        }, fallback)
        return toToolJson(result)
      },
    }))

    scope.tools.register(defineTool({
      name: 'mind_review',
      description: [
        '审阅知识网节点：approve（candidate→active）/ reject（candidate→rejected，须给 note）/ deprecate（active→deprecated，须给 note）/ reopen（rejected|deprecated→candidate）/ supersede（active→deprecated 且 supersededBy 指向替代节点）。',
        '仅 polymer-reviewer 可调用；skill 节点 approve 后自动导出 SKILL.md 并注册进运行时技能目录，deprecate 自动注销。',
      ].join('\n'),
      parameters: {
        id: { type: 'string', required: true, description: '节点 id' },
        action: { type: 'string', required: true, enum: [...REVIEW_ACTIONS], description: '审阅动作' },
        note: { type: 'string', description: '理由（reject/deprecate/supersede 必填）' },
        supersededBy: { type: 'string', description: 'supersede 时指向替代节点 id' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args, exec) {
        const a = args as unknown as { id: string; action: 'approve' | 'reject' | 'deprecate' | 'reopen' | 'supersede'; note?: string; supersededBy?: string }
        const auth = authorize('mind_review', exec, resolvePreset)
        if (!auth.ok) return toToolJson(auth)
        return toToolJson(await service.review(a.id, a.action, auth.actor, a.note, a.supersededBy))
      },
    }))

    scope.tools.register(defineTool({
      name: 'mind_synthesize',
      description: [
        '把已经沉淀的范式/经验/知识凝练为一个 Skill（生成 SKILL.md 草稿，state=candidate；polymer-reviewer 可用 autoApprove=true 直接发布，或之后 mind_review approve）。',
        '素材：unitIds（按顺序合并，保留原始单元 id 溯源）或 query（自动选 active 单元）。slug 缺省 mind-<标题>；已发布 skill 的子节点更新会自动重新汇编。',
      ].join('\n'),
      parameters: {
        title: { type: 'string', required: true, description: '技能标题' },
        slug: { type: 'string', description: '可选 kebab-case slug（3-48 字符，默认 mind-<标题片段>）' },
        summary: { type: 'string', description: '技能一句话描述（缺省自动生成）' },
        whenToUse: { type: 'string', description: '何时使用该技能（缺省取素材节点的 whenToUse）' },
        unitIds: { type: 'array', items: { type: 'string' }, description: '组成该技能的节点 id 顺序列表' },
        query: { type: 'string', description: '或：按查询自动选取 active 的 paradigm/experience/concept' },
        tags: { type: 'array', items: { type: 'string' } },
        scope: { type: 'string' },
        autoApprove: { type: 'boolean', description: '仅 polymer-reviewer/人工：凝练后直接审批发布' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args, exec) {
        const a = args as unknown as { title: string; slug?: string; summary?: string; whenToUse?: string; unitIds?: unknown; query?: string; tags?: unknown; scope?: string; autoApprove?: boolean }
        const auth = authorize('mind_synthesize', exec, resolvePreset)
        if (!auth.ok) return toToolJson(auth)
        const unitIdList = stringList(a.unitIds)
        const tags = stringList(a.tags)
        const input: SynthesizeInput = {
          title: a.title,
          ...(a.slug === undefined ? {} : { slug: a.slug }),
          ...(a.summary === undefined ? {} : { summary: a.summary }),
          ...(a.whenToUse === undefined ? {} : { whenToUse: a.whenToUse }),
          ...(unitIdList === undefined ? {} : { unitIds: unitIdList }),
          ...(a.query === undefined ? {} : { query: a.query }),
          ...(tags === undefined ? {} : { tags }),
          ...(a.scope === undefined ? {} : { scope: a.scope }),
          ...(a.autoApprove === undefined ? {} : { autoApprove: a.autoApprove }),
        }
        return toToolJson(await service.synthesize(input, auth.actor, { allowAutoApprove: auth.preset === 'polymer-reviewer' }))
      },
    }))

    scope.tools.register(defineTool({
      name: 'mind_stats',
      description: 'SciBrain 知识网概览：各类型×状态计数、待审队列、高频应用节点、有害反馈标记、已发布/草稿技能、最近审计、学习统计。',
      parameters: {},
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args, exec) {
        const auth = authorize('mind_stats', exec, resolvePreset)
        if (!auth.ok) return toToolJson(auth)
        return toToolJson({ ok: true, stats: await service.stats() })
      },
    }))
  })
}
