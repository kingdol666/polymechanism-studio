/** Domain registry/routing/memory tools registered on the Host tool runtime. */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { routeDomains } from './classifier.ts'
import { bootstrapWorkspaceDomain } from './bootstrap.ts'
import { readProject, readProjectForDomain } from './projects.ts'
import { findDomain, loadRegistry } from './registry.ts'
import { readState, workspaceId, writeState } from './state.ts'
import { resolveRegisteredWorkspace, type WorkspaceRegistryLike } from './workspace.ts'
import type { DomainConfig, DomainRegistry, DomainState } from './types.ts'

/** Default expert presets whose raw cognition tools are hidden by the guard. */
export const DEFAULT_EXPERT_PRESETS: readonly string[] = Object.freeze([
  'polymer-physicist',
  'polymer-characterization',
  'polymer-modeler',
  'polymer-literature',
  'polymer-reviewer',
])

/** One KB ingest request issued by the Literature page. */
export interface DomainIngestRequest {
  readonly workspace: string
  readonly domain: string
  readonly paths: readonly string[]
}

/** Host-side runner for Literature-page bulk ingest (kb_ingest bridge). */
export type DomainIngestRunner = (request: DomainIngestRequest, signal: AbortSignal) => Promise<unknown>

/** Options shared by tools, routes, and the guard. */
export interface DomainRouterOptions {
  readonly homeDir: string
  readonly expertPresets: ReadonlySet<string>
  readonly workspaceRegistry?: WorkspaceRegistryLike
  readonly ingest?: DomainIngestRunner
}

interface ExecAgent {
  readonly session?: { readonly header?: { readonly cwd?: string; readonly agentPreset?: string } }
}

async function execWorkspace(exec: ToolRunContext, options: DomainRouterOptions): Promise<string> {
  const agent = exec.agent as ExecAgent | undefined
  const cwd = agent?.session?.header?.cwd
  if (cwd === undefined || cwd.trim() === '') throw new Error('domain tools require a session workspace')
  const workspace = await resolveRegisteredWorkspace(options.workspaceRegistry, cwd)
  if (workspace === undefined) throw new Error('domain tools require a registered session workspace')
  return workspace.path
}

type JsonObject = Record<string, JsonValue>

function json(value: Record<string, unknown>): JsonObject {
  return JSON.parse(JSON.stringify(value)) as JsonObject
}

function error(code: string, message: string, hint?: string): JsonObject {
  return { ok: false, error: { code, message, ...(hint === undefined ? {} : { hint }) } }
}

function parseToolResult(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown
      return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
        ? parsed as Record<string, unknown>
        : { value: parsed }
    } catch {
      return { text: value }
    }
  }
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : { value }
}

function domainView(domain: DomainConfig): Record<string, unknown> {
  return {
    id: domain.id,
    name: domain.name,
    description: domain.description,
    keywords: domain.keywords,
    kbRoot: domain.kbRoot,
    ...(domain.notesRoot === undefined ? {} : { notesRoot: domain.notesRoot }),
    ...(domain.zoteroCollection === undefined ? {} : { zoteroCollection: domain.zoteroCollection }),
    ...(domain.litProject === undefined ? {} : { litProject: domain.litProject }),
    allowedKinds: domain.allowedKinds,
    defaultKind: domain.defaultKind,
    relatedDomains: domain.relatedDomains,
    priority: domain.priority,
  }
}

async function contextFor(exec: ToolRunContext, options: DomainRouterOptions): Promise<{
  workspace: string
  registry: DomainRegistry
  state: DomainState | undefined
}> {
  const workspace = await execWorkspace(exec, options)
  const registry = await loadRegistry(workspace, options.homeDir)
  const state = await readState(workspace)
  return { workspace, registry, state }
}

function activeDomain(registry: DomainRegistry, state: DomainState | undefined): DomainConfig | undefined {
  if (state !== undefined) {
    const found = findDomain(registry, state.domain)
    if (found !== undefined) return found
  }
  return registry.defaultDomain === undefined ? undefined : findDomain(registry, registry.defaultDomain)
}

const renderJson = (_args: unknown, value: unknown): Array<{ type: 'text'; text: string }> => [
  { type: 'text', text: JSON.stringify(value) },
]

/** Register the five domain tools. */
export function registerDomainTools(ctx: Context, options: DomainRouterOptions): void {
  ctx.inject(['tools'], scope => {
    const tools = scope.tools

    scope.tools.register(defineTool({
      name: 'domain_list',
      description: '列出当前工作区 + 全局回退的领域注册表，以及 active domain。用于选择领域或排查注册表。',
      parameters: {},
      output: { schema: { type: 'object', additionalProperties: true }, render: renderJson },
      async execute(_args, exec) {
        const { workspace, registry, state } = await contextFor(exec, options)
        const active = activeDomain(registry, state)
        return json({
          ok: true,
          workspace,
          domains: registry.domains.map(domainView),
          activeDomain: active?.id ?? null,
          projectId: state?.projectId ?? null,
          warnings: registry.warnings,
        })
      },
    }))

    scope.tools.register(defineTool({
      name: 'domain_bootstrap',
      description: '为新工作区一步初始化领域注册：写 domains/<id>/domain.json + registry.json，并设为 active domain（幂等——已有领域时只回报现状，不覆盖）。适用于 domain_list 为空、文献/知识库一直报 DOMAIN_REQUIRED 的情况。',
      parameters: {
        id: { type: 'string', description: '领域 id（a-z0-9-，2–64 字符）；省略时由 name 生成，再退化为 generic-polymer。' },
        name: { type: 'string', description: '领域显示名（中文可用）；省略时用 id。' },
        description: { type: 'string' },
        keywords: { type: 'array', items: { type: 'string' }, description: '领域关键词（≤24 个），用于 domain_route 打分。' },
        kbRoot: { type: 'string', description: '工作区内知识库目录（默认 .kb-papers）。' },
        notesRoot: { type: 'string', description: '可选：工作区内笔记库目录（默认不单独建库）。' },
        makeActive: { type: 'boolean', description: '默认 true：创建后立即设为当前工作区的 active domain。' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: renderJson },
      async execute(args, exec) {
        const workspace = await execWorkspace(exec, options)
        const bootstrapped = await bootstrapWorkspaceDomain(workspace, options.homeDir, {
          ...(args.id === undefined ? {} : { id: args.id }),
          ...(args.name === undefined ? {} : { name: args.name }),
          ...(args.description === undefined ? {} : { description: args.description }),
          ...(args.keywords === undefined ? {} : { keywords: args.keywords }),
          ...(args.kbRoot === undefined ? {} : { kbRoot: args.kbRoot }),
          ...(args.notesRoot === undefined ? {} : { notesRoot: args.notesRoot }),
          ...(args.makeActive === undefined ? {} : { makeActive: args.makeActive }),
        })
        if (!bootstrapped.ok || bootstrapped.registry === undefined) {
          const reason = bootstrapped.error ?? { code: 'BOOTSTRAP_FAILED', message: '领域初始化失败' }
          return json(error(reason.code, reason.message))
        }
        const registry = bootstrapped.registry
        const state = await readState(workspace)
        const active = activeDomain(registry, state)
        return json({
          ok: true,
          workspace,
          created: bootstrapped.created,
          ...(bootstrapped.domain === undefined ? {} : { domain: domainView(bootstrapped.domain) }),
          activeDomain: active?.id ?? null,
          domains: registry.domains.map(domainView),
          warnings: registry.warnings,
          ...(bootstrapped.created
            ? { next: '把论文/数据放入 kbRoot 后调用 kb_ingest；用 kb_search 验证；需要更细的域再手改 domains/<id>/domain.json。' }
            : { note: '工作区已有领域注册，本次未改动。' }),
        })
      },
    }))

    scope.tools.register(defineTool({
      name: 'domain_route',
      description: '根据问题判断领域。纯本地关键词打分，返回 confidence/evidence/alternatives；低置信度只返回一个确认问题，不自动建域。',
      parameters: {
        question: { type: 'string', required: true, description: '用户问题或任务描述。' },
        projectId: { type: 'string', description: '可选 PM 项目 id，用于校验项目是否存在。' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: renderJson },
      async execute(args, exec) {
        const { workspace, registry } = await contextFor(exec, options)
        const project = args.projectId === undefined ? undefined : await readProject(options.homeDir, args.projectId)
        if (args.projectId !== undefined && project === undefined) {
          return error('PROJECT_NOT_FOUND', `项目不存在：${args.projectId}`, '先 pm_project_create，或去掉 projectId')
        }
        const routed = routeDomains(args.question, registry.domains)
        if (project !== undefined && routed.domain !== null && project.domain !== routed.domain) {
          return error('PROJECT_DOMAIN_MISMATCH', `项目 ${project.id} 属于 ${project.domain}，不能用于 ${routed.domain}`)
        }
        return json({
          ...routed,
          workspace,
          ...(project === undefined ? {} : { project }),
          warnings: registry.warnings,
        })
      },
    }))

    scope.tools.register(defineTool({
      name: 'domain_scope',
      description: '设置当前工作区的 active domain（可绑定 PM 项目）。后续 kb_search/kb_rag/domain_* 默认使用它。',
      parameters: {
        domain: { type: 'string', required: true, description: 'domain id，来自 domain_list。' },
        projectId: { type: 'string', description: '可选 PM 项目 id。' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: renderJson },
      async execute(args, exec) {
        const { workspace, registry } = await contextFor(exec, options)
        const domain = findDomain(registry, args.domain)
        if (domain === undefined) {
          return error('DOMAIN_NOT_FOUND', `领域不存在：${args.domain}`, `可选：${registry.domains.map(item => item.id).join(', ')}`)
        }
        const project = args.projectId === undefined ? undefined : await readProject(options.homeDir, args.projectId)
        if (args.projectId !== undefined && project === undefined) {
          return error('PROJECT_NOT_FOUND', `项目不存在：${args.projectId}`)
        }
        if (project !== undefined && project.domain !== domain.id) {
          return error('PROJECT_DOMAIN_MISMATCH', `项目 ${project.id} 属于 ${project.domain}，不能用于 ${domain.id}`)
        }
        const state: DomainState = {
          schemaVersion: 1,
          domain: domain.id,
          ...(project === undefined ? {} : { projectId: project.id }),
          updatedAt: new Date().toISOString(),
        }
        await writeState(workspace, state)
        return json({ ok: true, workspace, domain: domainView(domain), project: project ?? null, state })
      },
    }))

    scope.tools.register(defineTool({
      name: 'domain_remember',
      description: '写入领域经验记忆：强制 scope=workspace + project/domain 标签。只写可复用规则，不写一次性数值；记忆不是证据。',
      parameters: {
        text: { type: 'string', required: true, description: '规则/经验原文。' },
        subject: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        importance: { type: 'number' },
        kind: { type: 'string', enum: ['fact', 'correction'] },
        projectId: { type: 'string' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: renderJson },
      async execute(args, exec) {
        const { workspace, registry, state } = await contextFor(exec, options)
        const domain = activeDomain(registry, state)
        if (domain === undefined) {
          return error('DOMAIN_REQUIRED', '没有 active domain；先 domain_route + domain_scope')
        }
        const projectId = args.projectId ?? state?.projectId
        if (projectId === undefined) {
          return error('PROJECT_REQUIRED', '领域记忆必须绑定 PM 项目；先 domain_scope(projectId=...)')
        }
        const project = await readProjectForDomain(options.homeDir, projectId, domain.id)
        if (project === undefined) return error('PROJECT_DOMAIN_MISMATCH', `项目不存在或不属于领域 ${domain.id}：${projectId}`)
        const remember = tools.get('cognition_remember')
        if (remember === undefined) return error('UNAVAILABLE', 'cognition_remember 未注册')
        const callerTags = Array.isArray(args.tags) ? args.tags.filter((tag): tag is string => typeof tag === 'string') : []
        const tags = [
          `project:${projectId}`,
          `domain:${domain.id}`,
          `workspace:${workspaceId(workspace)}`,
          ...callerTags.filter(tag => !/^(project|domain|workspace):/u.test(tag)),
        ]
        const result = parseToolResult(await remember.execute({
          text: args.text,
          ...(args.subject === undefined ? {} : { subject: args.subject }),
          tags,
          ...(args.importance === undefined ? {} : { importance: args.importance }),
          ...(args.kind === undefined ? {} : { kind: args.kind }),
          scope: 'workspace',
          workspaceId: workspaceId(workspace),
        }, exec))
        // The engine also returns store-wide conflicts and statistics. Only
        // project the receipt for this write into the domain tool response.
        const stored = parseToolResult(result.stored)
        if (typeof stored.id !== 'string') return error('MEMORY_WRITE_FAILED', '领域记忆未返回写入凭据')
        return json({ ok: true, workspace, domain: domain.id, projectId, result: { stored: { id: stored.id } } })
      },
    }))

    scope.tools.register(defineTool({
      name: 'domain_recall',
      description: '召回领域经验记忆：默认同域同项目；跨域需 confirmCrossDomain=true，只展开相关域并标注 domain。传 memoryId 时按 id 直读一条记忆（审计复核用），query 可省略。',
      parameters: {
        query: { type: 'string', description: '检索语句；传 memoryId 时可省略。' },
        memoryId: { type: 'string', description: '按 id 直读一条记忆（如 mem-8-b5985b），绕过语义 Top-K。' },
        mode: { type: 'string', enum: ['strict', 'historical', 'belief', 'associative'] },
        limit: { type: 'integer' },
        projectId: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        crossDomain: { type: 'boolean' },
        confirmCrossDomain: { type: 'boolean' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: renderJson },
      async execute(args, exec) {
        const { workspace, registry, state } = await contextFor(exec, options)
        const domain = activeDomain(registry, state)
        if (domain === undefined) return error('DOMAIN_REQUIRED', '没有 active domain；先 domain_route + domain_scope')
        const projectId = args.projectId ?? state?.projectId
        if (projectId === undefined) return error('PROJECT_REQUIRED', '领域记忆必须绑定 PM 项目；先 domain_scope(projectId=...)')
        const project = await readProjectForDomain(options.homeDir, projectId, domain.id)
        if (project === undefined) return error('PROJECT_DOMAIN_MISMATCH', `项目不存在或不属于领域 ${domain.id}：${projectId}`)
        const callerTags = Array.isArray(args.tags) ? args.tags.filter((tag): tag is string => typeof tag === 'string') : []
        const domains = args.crossDomain === true
          ? [domain.id, ...domain.relatedDomains]
          : [domain.id]
        if (args.crossDomain === true && args.confirmCrossDomain !== true) {
          return json({
            ok: false,
            error: {
              code: 'CROSS_DOMAIN_CONFIRMATION_REQUIRED',
              message: '跨域召回需要显式确认；确认后传 confirmCrossDomain=true。',
              domains,
            },
          })
        }
        const recall = tools.get('cognition_recall')
        if (recall === undefined) return error('UNAVAILABLE', 'cognition_recall 未注册')
        const memoryId = typeof args.memoryId === 'string' && args.memoryId.trim().length > 0
          ? args.memoryId.trim()
          : undefined
        if (memoryId === undefined && (args.query ?? '').trim().length === 0) {
          return error('INVALID_ARGUMENT', 'query 与 memoryId 至少给一个')
        }
        const merged: Array<Record<string, unknown>> = []
        for (const id of domains) {
          const tags = [
            ...(projectId === undefined ? [] : [`project:${projectId}`]),
            `domain:${id}`,
            `workspace:${workspaceId(workspace)}`,
            ...callerTags.filter(tag => !/^(project|domain|workspace):/u.test(tag)),
          ]
          const result = parseToolResult(await recall.execute({
            query: args.query ?? '',
            ...(memoryId === undefined ? {} : { memoryId }),
            ...(args.mode === undefined ? {} : { mode: args.mode }),
            ...(args.limit === undefined ? {} : { limit: args.limit }),
            tags,
            scope: 'workspace',
            workspaceId: workspaceId(workspace),
          }, exec))
          const hits = Array.isArray(result.hits) ? result.hits : []
          for (const hit of hits) {
            merged.push({ ...(typeof hit === 'object' && hit !== null ? hit as Record<string, unknown> : { value: hit }), domain: id })
          }
        }
        const limit = Math.max(1, Math.min(50, args.limit ?? 10))
        return json({
          ok: true,
          workspace,
          domain: domain.id,
          projectId: projectId ?? null,
          crossDomain: args.crossDomain === true,
          domains,
          hits: merged.slice(0, limit),
        })
      },
    }))
  })
}
