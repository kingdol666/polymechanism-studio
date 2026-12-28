/** dsh-research-mind: SciBrain host plugin — the scientists' learning brain (docs 13).
 *
 * Editable knowledge vault + mind_* tools + authenticated /api/pm-mind routes + published-skill
 * lifecycle, plus the automatic learning loop: capture (tools/result), auto-learned procedural
 * lessons, reflection (mind_reflect + background consolidation), turn-start association and the
 * always-on thinking-structure context block. */

import type { Context } from '@deepseek-ai/cordis'
// Type-only convergence: the skill package augments `Context.skills`.
import type {} from '@deepseek-ai/dsh-skill'
import { CaptureLoop } from './capture.ts'
import type { MindPresetResolver } from './permissions.ts'
import { registerMindRoutes } from './routes.ts'
import { SciBrainRuntime, rootSessionOf } from './runtime.ts'
import { seedVault } from './seed.ts'
import { MindService, type MindServiceHooks } from './service.ts'
import { syncPublishedSkills, type SkillPublishState, type SkillRegistryLike, type SkillSyncLogger, type SkillSyncResult } from './skill-bridge.ts'
import { registerMindTools } from './tools.ts'
import { MindVault, resolveMindDataRoot } from './vault.ts'

/** Plugin identity. */
export const name = 'dsh-research-mind'

/** No hard Host service dependency; tools, routes, skill publishing and the learning loop activate through optional injections. */
export const inject = [] as const

/** Tool names registered by this plugin (health/report/test view). */
export const MIND_TOOL_NAMES: readonly string[] = Object.freeze([
  'mind_source',
  'mind_learn',
  'mind_recall',
  'mind_reflect',
  'mind_get',
  'mind_apply',
  'mind_update',
  'mind_review',
  'mind_synthesize',
  'mind_stats',
])

/** Optional plugin config. */
export interface ResearchMindConfig {
  /** Override DSH_HOME for tests or embedded profiles. */
  readonly homeDir?: string
  /** Explicit data directory (defaults to `<homeDir>/research-mind`). */
  readonly dataDir?: string
  /** Background LLM consolidation of unreflected signals after a turn (default true). */
  readonly autoReflect?: boolean
  /** Turn-start association of relevant experience into the agent context (default true). */
  readonly associate?: boolean
}

type PresetRegistry = {
  composedPreset(context: Context): string | undefined
  readonly defaultId?: string
}

const LOG_PREFIX = '[dsh-research-mind]'

function resolvePresetResolver(ctx: Context): MindPresetResolver {
  return (exec) => {
    const agent = (exec as { readonly agent?: unknown }).agent as { readonly ctx?: Context } | undefined
    if (agent?.ctx === undefined) return undefined
    try {
      const registry = ctx.reflect?.get('agentPresets', false) as PresetRegistry | undefined
      // Headless runners create sessions without a preset header; the profile's
      // configured default is the authority those sessions run under.
      return registry?.composedPreset(agent.ctx) ?? registry?.defaultId
    } catch {
      return undefined
    }
  }
}

/** Main-process logger. The Cordis logger only buffers messages unless the host installs an exporter,
 * so the plugin reports the way the other shipped plugins do (`[kb-rag]`, `dsh-plugin-desktop:`). */
function optionalLogger(_ctx: Context): SkillSyncLogger {
  return {
    info: (message) => { try { console.log(`${LOG_PREFIX} ${message}`) } catch { /* logging is best-effort */ } },
    warn: (message) => { try { console.error(`${LOG_PREFIX} ${message}`) } catch { /* logging is best-effort */ } },
  }
}

/**
 * Register the SciBrain vault, tools, routes, published-skill sync and learning loop.
 * @param ctx - Host Cordis context.
 * @param config - optional data root and loop overrides.
 */
export function apply(ctx: Context, config: ResearchMindConfig = {}): void {
  const vault = new MindVault(resolveMindDataRoot(config))
  const publishState: SkillPublishState = { disposers: new Map(), hashes: new Map() }
  const logger = optionalLogger(ctx)
  let registry: SkillRegistryLike | undefined
  let runtime: SciBrainRuntime | undefined
  let chain: Promise<SkillSyncResult> = Promise.resolve({ active: [], registered: [], withdrawn: [], skipped: [] })

  const runSync = (): Promise<SkillSyncResult> => {
    const next = chain.then(
      () => syncPublishedSkills({ vault, registry, state: publishState, logger }),
      () => syncPublishedSkills({ vault, registry, state: publishState, logger }),
    )
    chain = next.catch(() => ({ active: [], registered: [], withdrawn: [], skipped: [] }))
    return next
  }

  const hooks: MindServiceHooks = {
    refreshSkills: async () => {
      const result = await runSync()
      runtime?.scheduleDigestRefresh(0)
      return result
    },
    listSkillNames: async () => {
      if (registry === undefined) return []
      try {
        const listed = await registry.list()
        return listed.map(summary => summary.name)
      } catch {
        return []
      }
    },
  }
  const service = new MindService(vault, hooks)
  const presetResolver = resolvePresetResolver(ctx)
  runtime = new SciBrainRuntime({
    service,
    capture: new CaptureLoop(service, (sessionId) => {
      void runtime?.refreshState(sessionId).catch(() => {})
      runtime?.scheduleDigestRefresh()
    }),
    resolvePreset: presetResolver,
    ...(config.autoReflect === undefined ? {} : { autoReflect: config.autoReflect }),
    ...(config.associate === undefined ? {} : { associate: config.associate }),
    logger,
  })
  runtime.attach(ctx)

  // Prior methodology knowledge enters once, only into an empty vault (docs 13 §12.7).
  void seedVault(vault)
    .then(async (seeded) => {
      if (seeded.imported > 0) logger.info(`scibrain: seeded ${String(seeded.imported)} prior-knowledge unit(s)`)
      for (const warning of seeded.warnings) logger.warn(`scibrain: seed: ${warning}`)
      await runtime?.refreshDigest()
    })
    .catch((cause: unknown) => { logger.warn(`scibrain: seed failed (${cause instanceof Error ? cause.message : String(cause)})`) })

  ctx.inject(['skills'], (scope) => {
    registry = scope.skills as unknown as SkillRegistryLike
    scope.effect(() => {
      void runSync().catch(() => {})
      return () => {
        for (const dispose of publishState.disposers.values()) {
          try { dispose() } catch { /* already disposed */ }
        }
        publishState.disposers.clear()
        publishState.hashes.clear()
        registry = undefined
      }
    }, 'dsh-research-mind: published skills')
  })

  registerMindTools(ctx, service, presetResolver, exec => {
    const agent = (exec as { readonly agent?: unknown }).agent as Parameters<typeof rootSessionOf>[0] | undefined
    return agent === undefined ? undefined : rootSessionOf(agent)
  })

  ctx.inject(['connection'], (connectionScope) => {
    const connection = (connectionScope as unknown as { connection: Parameters<typeof registerMindRoutes>[0] }).connection
    const dispose = registerMindRoutes(connection, service)
    connectionScope.effect(() => dispose, 'dsh-research-mind: /api/pm-mind routes')
  })
}
