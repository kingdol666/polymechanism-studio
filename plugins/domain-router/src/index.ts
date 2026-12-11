/** dsh-domain-router: workspace/global domain registry, routing, active state, and literature data routes. */

import type { Context } from '@deepseek-ai/cordis'
import { registerDomainGuard } from './guard.ts'
import { registerDomainRoutes } from './routes.ts'
import { resolveHomeDir } from './registry.ts'
import { DEFAULT_EXPERT_PRESETS, registerDomainTools, type DomainIngestRunner, type DomainRouterOptions } from './tools.ts'
import type { WorkspaceRegistryLike } from './workspace.ts'

/** Plugin identity. */
export const name = 'dsh-domain-router'

/** Optional plugin config. */
export interface DomainRouterConfig {
  /** Override DSH_HOME for tests or embedded profiles. */
  readonly homeDir?: string
  /** Extra expert presets whose raw cognition tools must be blocked. */
  readonly expertPresets?: readonly string[]
}

/** No hard Host service dependency; tools/routes activate through optional injections. */
export const inject = [] as const

/** Register tools, the raw-cognition guard, and the authenticated literature routes. */
export function apply(ctx: Context, config: DomainRouterConfig = {}): void {
  const ingest: DomainIngestRunner = async (request, signal) => {
    const tools = ctx.get('tools') as
      | { get?: (name: string) => { execute?: unknown } | undefined }
      | undefined
    const tool = tools?.get?.('kb_ingest')
    const run = tool === undefined ? undefined : tool.execute
    if (typeof run !== 'function') throw new Error('dsh-kb-rag kb_ingest is not installed')
    const exec = {
      agent: { id: 'pm-domain-literature-ingest', session: { header: { cwd: request.workspace } } },
      signal,
    }
    return await Reflect.apply(run, tool, [{ paths: [...request.paths], domain: request.domain }, exec])
  }
  const options: DomainRouterOptions = {
    homeDir: resolveHomeDir(config.homeDir),
    expertPresets: new Set([...DEFAULT_EXPERT_PRESETS, ...(config.expertPresets ?? [])]),
    ingest,
  }
  // The raw tool guard must remain active even without a workspace provider.
  registerDomainGuard(ctx, options)
  ctx.inject(['workspaceRegistry'], scope => {
    const workspaceRegistry = (scope as unknown as { workspaceRegistry: WorkspaceRegistryLike }).workspaceRegistry
    const scopedOptions: DomainRouterOptions = { ...options, workspaceRegistry }
    registerDomainTools(scope, scopedOptions)
    scope.inject(['connection'], connectionScope => {
      const connection = (connectionScope as unknown as { connection: Parameters<typeof registerDomainRoutes>[0] }).connection
      const dispose = registerDomainRoutes(connection, scopedOptions)
      connectionScope.effect(() => dispose)
    })
  })
}
