/** Authenticated /api/pm-domain/* routes consumed by the Literature page. */

import { domainCounts, domainSchemaState, listDocs, orphanPdfs } from './kb.ts'
import { bootstrapWorkspaceDomain } from './bootstrap.ts'
import { readProjectForDomain } from './projects.ts'
import { findDomain, loadRegistry } from './registry.ts'
import { readState, writeState } from './state.ts'
import type { DomainConfig } from './types.ts'
import type { DomainRouterOptions } from './tools.ts'
import { isContainedWorkspacePath, relativeWorkspacePath, resolveRegisteredWorkspace, type RegisteredWorkspace } from './workspace.ts'
import { extname, resolve } from 'node:path'

interface FetchRoute {
  readonly path: string
  readonly methods: ReadonlyArray<'GET' | 'POST'>
  readonly requestBody: 'buffered'
  readonly fetch: (request: Request) => Promise<Response>
}

interface ConnectionLike {
  readonly fetch?: {
    register(route: FetchRoute): () => Promise<void>
  }
}

function response(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'cache-control': 'no-store',
      'content-type': 'application/json; charset=utf-8',
      'x-content-type-options': 'nosniff',
    },
  })
}

function failure(code: string, message: string, status = 400, hint?: string): Response {
  return response({ ok: false, error: { code, message, ...(hint === undefined ? {} : { hint }) } }, status)
}

function domainView(domain: DomainConfig, workspace: string): Record<string, unknown> {
  return {
    id: domain.id,
    name: domain.name,
    description: domain.description,
    keywords: domain.keywords,
    kbRoot: relativeWorkspacePath(workspace, domain.kbRoot) ?? '.',
    ...(domain.notesRoot === undefined ? {} : { notesRoot: relativeWorkspacePath(workspace, domain.notesRoot) ?? '.' }),
    ...(domain.zoteroCollection === undefined ? {} : { zoteroCollection: domain.zoteroCollection }),
    ...(domain.litProject === undefined ? {} : { litProject: domain.litProject }),
    allowedKinds: domain.allowedKinds,
    defaultKind: domain.defaultKind,
    relatedDomains: domain.relatedDomains,
    priority: domain.priority,
  }
}

async function workspaceOf(request: Request, options: DomainRouterOptions): Promise<RegisteredWorkspace | undefined> {
  const raw = new URL(request.url).searchParams.get('workspace')
  return await resolveRegisteredWorkspace(options.workspaceRegistry, raw)
}

function queryNumber(url: URL, name: string, fallback: number, max: number): number {
  const value = url.searchParams.get(name)
  if (value === null || value.trim() === '') return fallback
  const raw = Number(value)
  return Number.isFinite(raw) ? Math.max(0, Math.min(max, Math.trunc(raw))) : fallback
}

async function handleDomains(request: Request, options: DomainRouterOptions): Promise<Response> {
  const workspace = await workspaceOf(request, options)
  if (workspace === undefined) return failure('WORKSPACE_REQUIRED', '缺少已注册的 workspace')
  const registry = await loadRegistry(workspace.path, options.homeDir)
  const state = await readState(workspace.path)
  const active = state?.domain ?? registry.defaultDomain ?? null
  const domains = registry.domains.map(domain => ({ ...domainView(domain, workspace.path), counts: domainCounts(domain) }))
  return response({
    ok: true,
    workspace: workspace.id,
    domains,
    activeDomain: active,
    projectId: state?.projectId ?? null,
    warnings: registry.warnings,
  })
}

async function handleActive(request: Request, options: DomainRouterOptions): Promise<Response> {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return failure('INVALID_BODY', '请求体必须是 JSON')
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return failure('INVALID_BODY', '请求体必须是对象')
  const record = body as Record<string, unknown>
  const workspaceRaw = typeof record.workspace === 'string' ? record.workspace.trim() : ''
  const domainId = typeof record.domain === 'string' ? record.domain.trim() : ''
  if (workspaceRaw === '') return failure('WORKSPACE_REQUIRED', '缺少 workspace')
  const workspace = await resolveRegisteredWorkspace(options.workspaceRegistry, workspaceRaw)
  if (workspace === undefined) return failure('WORKSPACE_NOT_FOUND', '工作区未注册或路径不可用', 404)
  if (domainId === '') return failure('DOMAIN_REQUIRED', '缺少 domain')
  const registry = await loadRegistry(workspace.path, options.homeDir)
  const domain = findDomain(registry, domainId)
  if (domain === undefined) {
    return failure('DOMAIN_NOT_FOUND', `领域不存在：${domainId}`, 404, `可选：${registry.domains.map(item => item.id).join(', ')}`)
  }
  const projectId = typeof record.projectId === 'string' && record.projectId.trim() !== '' ? record.projectId.trim() : undefined
  const project = projectId === undefined ? undefined : await readProjectForDomain(options.homeDir, projectId, domain.id)
  if (projectId !== undefined && project === undefined) {
    return failure('PROJECT_DOMAIN_MISMATCH', `项目不存在或不属于领域 ${domain.id}：${projectId}`, 404)
  }
  const state = {
    schemaVersion: 1 as const,
    domain: domain.id,
    ...(project === undefined ? {} : { projectId: project.id }),
    updatedAt: new Date().toISOString(),
  }
  try {
    await writeState(workspace.path, state)
  } catch {
    return failure('STATE_WRITE_FAILED', '无法保存当前工作区的领域状态', 500)
  }
  return response({ ok: true, workspace: workspace.id, domain: domainView(domain, workspace.path), project: project ?? null, state })
}

async function handleBootstrap(request: Request, options: DomainRouterOptions): Promise<Response> {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return failure('INVALID_BODY', '请求体必须是 JSON')
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return failure('INVALID_BODY', '请求体必须是对象')
  const record = body as Record<string, unknown>
  const workspaceRaw = typeof record.workspace === 'string' ? record.workspace.trim() : ''
  if (workspaceRaw === '') return failure('WORKSPACE_REQUIRED', '缺少 workspace')
  const workspace = await resolveRegisteredWorkspace(options.workspaceRegistry, workspaceRaw)
  if (workspace === undefined) return failure('WORKSPACE_NOT_FOUND', '工作区未注册或路径不可用', 404)
  const keywords = Array.isArray(record.keywords)
    ? record.keywords.filter((entry): entry is string => typeof entry === 'string')
    : undefined
  const result = await bootstrapWorkspaceDomain(workspace.path, options.homeDir, {
    ...(typeof record.id === 'string' && record.id.trim() !== '' ? { id: record.id.trim() } : {}),
    ...(typeof record.name === 'string' && record.name.trim() !== '' ? { name: record.name.trim() } : {}),
    ...(typeof record.description === 'string' ? { description: record.description } : {}),
    ...(keywords === undefined ? {} : { keywords }),
    ...(typeof record.kbRoot === 'string' && record.kbRoot.trim() !== '' ? { kbRoot: record.kbRoot.trim() } : {}),
    ...(typeof record.notesRoot === 'string' && record.notesRoot.trim() !== '' ? { notesRoot: record.notesRoot.trim() } : {}),
    ...(typeof record.makeActive === 'boolean' ? { makeActive: record.makeActive } : {}),
  })
  if (!result.ok || result.registry === undefined) {
    const reason = result.error ?? { code: 'BOOTSTRAP_FAILED', message: '领域初始化失败' }
    return failure(reason.code, reason.message, reason.code === 'INVALID_DOMAIN_ID' ? 400 : 500)
  }
  const state = await readState(workspace.path)
  const active = state?.domain ?? result.active ?? result.registry.defaultDomain ?? null
  return response({
    ok: true,
    workspace: workspace.id,
    created: result.created,
    ...(result.domain === undefined ? {} : { domain: domainView(result.domain, workspace.path) }),
    domains: result.registry.domains.map(domain => domainView(domain, workspace.path)),
    activeDomain: active,
    warnings: result.registry.warnings,
  })
}

async function handleLiterature(request: Request, options: DomainRouterOptions): Promise<Response> {
  const url = new URL(request.url)
  const workspace = await workspaceOf(request, options)
  if (workspace === undefined) return failure('WORKSPACE_REQUIRED', '缺少已注册的 workspace')
  const domainId = url.searchParams.get('domain') ?? ''
  if (domainId === '') return failure('DOMAIN_REQUIRED', '缺少 domain 查询参数')
  const registry = await loadRegistry(workspace.path, options.homeDir)
  const domain = findDomain(registry, domainId)
  if (domain === undefined) return failure('DOMAIN_NOT_FOUND', `领域不存在：${domainId}`, 404)
  const state = await readState(workspace.path)
  const requestedKind = url.searchParams.get('kind')?.trim() ?? ''
  const kind = requestedKind === '' ? domain.defaultKind : requestedKind
  const allowedKinds = domain.allowedKinds.filter(value => value !== 'all')
  if (kind !== 'all' && !allowedKinds.includes(kind)) {
    return failure('KIND_NOT_ALLOWED', `领域 ${domain.id} 不允许读取 kind=${kind}`, 400, `可选：${allowedKinds.join(', ')}`)
  }
  const paperKinds = kind === 'all' ? allowedKinds : undefined
  const configuredNoteKinds = allowedKinds.filter(value => value !== 'pdf')
  // Migrated registries keep the papers allowlist at ['pdf']; their separate
  // notes KB still holds reports and text notes.
  const noteKinds = configuredNoteKinds.length === 0 ? ['md', 'markdown', 'txt'] : configuredNoteKinds
  const limit = Math.max(1, Math.min(200, queryNumber(url, 'limit', 100, 200)))
  const offset = queryNumber(url, 'offset', 0, 100000)
  if (domainSchemaState(domain.kbRoot) === 'legacy') {
    return failure('DOMAIN_SCHEMA_REQUIRED', '论文知识库缺少 docs.domain；请完成 schema v5 迁移后再按领域读取。', 409)
  }
  if (domain.notesRoot !== undefined && domainSchemaState(domain.notesRoot) === 'legacy') {
    return failure('DOMAIN_SCHEMA_REQUIRED', '手记知识库缺少 docs.domain；请完成 schema v5 迁移后再按领域读取。', 409)
  }
  const paperPage = listDocs(domain.kbRoot, {
    domain: domain.id,
    ...(paperKinds === undefined ? { kind } : { kinds: paperKinds }),
    limit,
    offset,
  })
  const notePage = domain.notesRoot === undefined
    ? { docs: [], total: 0, domainColumn: true }
    : listDocs(domain.notesRoot, { domain: domain.id, kinds: noteKinds, limit, offset })
  const safePage = async (page: typeof paperPage) => {
    const docs = await Promise.all(page.docs.map(async doc => {
      const path = relativeWorkspacePath(workspace.path, doc.path)
      return path === undefined || path === '.' || !await isContainedWorkspacePath(workspace.path, doc.path)
        ? undefined : { ...doc, path }
    }))
    return { ...page, docs: docs.filter(doc => doc !== undefined) }
  }
  const [papers, notes] = await Promise.all([safePage(paperPage), safePage(notePage)])
  const counts = domainCounts(domain)
  return response({
    ok: true,
    workspace: workspace.id,
    domain: domainView(domain, workspace.path),
    activeDomain: state?.domain ?? registry.defaultDomain ?? null,
    projectId: state?.projectId ?? null,
    counts,
    papers,
    notes,
    health: {
      domainColumn: paperPage.domainColumn,
      vectors: counts.vectors,
      note: 'hybrid 失败会回退 keyword；页面显示 vectors 数量供判断。',
    },
  })
}

async function handleOrphans(request: Request, options: DomainRouterOptions): Promise<Response> {
  const url = new URL(request.url)
  const workspace = await workspaceOf(request, options)
  if (workspace === undefined) return failure('WORKSPACE_REQUIRED', '缺少已注册的 workspace')
  const domainId = url.searchParams.get('domain') ?? ''
  if (domainId === '') return failure('DOMAIN_REQUIRED', '缺少 domain 查询参数')
  const registry = await loadRegistry(workspace.path, options.homeDir)
  const domain = findDomain(registry, domainId)
  if (domain === undefined) return failure('DOMAIN_NOT_FOUND', `领域不存在：${domainId}`, 404)
  const limit = Math.max(1, Math.min(200, queryNumber(url, 'limit', 100, 200)))
  const paths = await orphanPdfs(workspace.path, domain, limit)
  const safePaths = paths.flatMap(item => {
    const path = relativeWorkspacePath(workspace.path, item.path)
    return path === undefined ? [] : [{ ...item, path }]
  })
  return response({ ok: true, workspace: workspace.id, domain: domain.id, total: safePaths.length, paths: safePaths })
}

const INGESTIBLE_EXTENSIONS = new Set(['.pdf', '.txt', '.md', '.docx'])

/** Bulk-ingest workspace files (or every unindexed PDF) into one domain KB. */
async function handleIngest(request: Request, options: DomainRouterOptions): Promise<Response> {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return failure('INVALID_BODY', '请求体必须是 JSON')
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return failure('INVALID_BODY', '请求体必须是对象')
  const record = body as Record<string, unknown>
  const workspaceRaw = typeof record.workspace === 'string' ? record.workspace.trim() : ''
  if (workspaceRaw === '') return failure('WORKSPACE_REQUIRED', '缺少 workspace')
  const workspace = await resolveRegisteredWorkspace(options.workspaceRegistry, workspaceRaw)
  if (workspace === undefined) return failure('WORKSPACE_NOT_FOUND', '工作区未注册或路径不可用', 404)
  const domainId = typeof record.domain === 'string' ? record.domain.trim() : ''
  if (domainId === '') return failure('DOMAIN_REQUIRED', '缺少 domain')
  const registry = await loadRegistry(workspace.path, options.homeDir)
  const domain = findDomain(registry, domainId)
  if (domain === undefined) return failure('DOMAIN_NOT_FOUND', `领域不存在：${domainId}`, 404)
  const requested = Array.isArray(record.paths)
    ? record.paths.filter((entry): entry is string => typeof entry === 'string' && entry.trim() !== '')
    : []
  let paths: string[]
  if (requested.length === 0) {
    // Empty selection = ingest every unindexed PDF the scan can see.
    paths = (await orphanPdfs(workspace.path, domain, 200)).map(item => item.path)
  } else {
    paths = []
    for (const raw of requested.slice(0, 200)) {
      const absolute = resolve(workspace.path, raw)
      if (!await isContainedWorkspacePath(workspace.path, absolute)) continue
      if (!INGESTIBLE_EXTENSIONS.has(extname(absolute).toLowerCase())) continue
      paths.push(absolute)
    }
  }
  if (paths.length === 0) {
    return failure('NOTHING_TO_INGEST', '没有可入库的文件（未提供路径，且该领域没有未入库的 PDF/TXT/MD/DOCX）', 400)
  }
  if (options.ingest === undefined) {
    return failure('INGEST_UNAVAILABLE', 'kb_ingest 不可用：dsh-kb-rag 未安装或未注册', 503)
  }
  try {
    const result = await options.ingest(
      { workspace: workspace.path, domain: domain.id, paths },
      AbortSignal.timeout(600_000),
    )
    return response({ ok: true, workspace: workspace.id, domain: domain.id, requested: paths.length, result })
  } catch (cause) {
    return failure('INGEST_FAILED', cause instanceof Error ? cause.message : String(cause), 502)
  }
}

/** Register all routes; returns an async disposer. */
export function registerDomainRoutes(connection: ConnectionLike, options: DomainRouterOptions): () => Promise<void> {
  const register = connection.fetch?.register
  if (typeof register !== 'function') return async () => {}
  const disposers: Array<() => Promise<void>> = []
  const routes: FetchRoute[] = [
    { path: '/api/pm-domain/domains', methods: ['GET'], requestBody: 'buffered', fetch: request => handleDomains(request, options) },
    { path: '/api/pm-domain/active', methods: ['POST'], requestBody: 'buffered', fetch: request => handleActive(request, options) },
    { path: '/api/pm-domain/literature', methods: ['GET'], requestBody: 'buffered', fetch: request => handleLiterature(request, options) },
    { path: '/api/pm-domain/orphans', methods: ['GET'], requestBody: 'buffered', fetch: request => handleOrphans(request, options) },
    { path: '/api/pm-domain/bootstrap', methods: ['POST'], requestBody: 'buffered', fetch: request => handleBootstrap(request, options) },
    { path: '/api/pm-domain/ingest', methods: ['POST'], requestBody: 'buffered', fetch: request => handleIngest(request, options) },
  ]
  for (const route of routes) disposers.push(register(route))
  return async () => {
    await Promise.all(disposers.map(dispose => dispose()))
  }
}
