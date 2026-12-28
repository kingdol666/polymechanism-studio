/** Publish active skill units: render SKILL.md into the exports tree and keep the
 * runtime skill registry in sync (register on approve, unregister on deprecate,
 * re-register when a composed unit changed). */

import { createHash } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { SkillRegistration } from '@deepseek-ai/dsh-skill'
import type { MindUnit } from './types.ts'
import { mergeSkillComposition, normalizeSlug, renderSkillMarkdown } from './synthesize.ts'
import type { MindVault } from './vault.ts'

/** Minimal runtime skill registry face used by the publisher. */
export interface SkillRegistryLike {
  list(options?: Record<string, never>): Promise<ReadonlyArray<{ readonly name: string; readonly source?: string }>>
  register(skill: SkillRegistration): () => void
}

/** Outcome of one publish pass. */
export interface SkillSyncResult {
  readonly active: readonly string[]
  readonly registered: readonly string[]
  readonly withdrawn: readonly string[]
  readonly skipped: readonly string[]
}

/** State shared across publish passes for one plugin instance. */
export interface SkillPublishState {
  /** Unregister disposers keyed by slug for skills this plugin registered. */
  readonly disposers: Map<string, () => void>
  /** Last registered markdown hash keyed by slug (avoids needless re-registration). */
  readonly hashes: Map<string, string>
}

/** Optional logger seam. */
export interface SkillSyncLogger {
  info(message: string): void
  warn(message: string): void
}

/** Inputs to one publish pass. */
export interface SkillSyncDeps {
  readonly vault: MindVault
  readonly registry: SkillRegistryLike | undefined
  readonly state: SkillPublishState
  readonly logger?: SkillSyncLogger
}

interface RenderedExport {
  readonly slug: string
  readonly unit: MindUnit
  readonly markdown: string
  readonly body: string
  readonly hash: string
  readonly composedOf: readonly string[]
}

function renderForSkill(skill: MindUnit, composed: readonly MindUnit[]): { markdown: string; body: string; hash: string } {
  const sources = composed.length > 0 ? composed : [skill]
  const composition = mergeSkillComposition(sources)
  const whenToUse = skill.whenToUse !== undefined && skill.whenToUse !== ''
    ? skill.whenToUse
    : '当任务需要按该凝练流程执行时'
  const date = /^\d{4}-\d{2}-\d{2}/u.test(skill.updatedAt) ? skill.updatedAt.slice(0, 10) : '1970-01-01'
  const rendered = renderSkillMarkdown({
    title: skill.title,
    slug: skill.slug ?? skill.id.toLowerCase(),
    summary: skill.summary,
    whenToUse,
    composition,
    units: sources,
    date,
  })
  return {
    markdown: rendered.markdown,
    body: rendered.body,
    hash: createHash('sha256').update(rendered.markdown).digest('hex').slice(0, 16),
  }
}

/**
 * Reconcile active skill units with the exports tree and the runtime skill registry.
 * @param deps - vault, optional registry, persistent publish state and logger.
 * @returns slugs that are active, newly registered, withdrawn and skipped.
 */
export async function syncPublishedSkills(deps: SkillSyncDeps): Promise<SkillSyncResult> {
  const { vault, registry, state, logger } = deps
  const { units } = await vault.scan()
  const byId = new Map(units.map(file => [file.unit.id, file.unit]))
  const activeSkills = units
    .map(file => file.unit)
    .filter(unit => unit.type === 'skill' && unit.status === 'active' && unit.slug !== undefined && normalizeSlug(unit.slug) !== undefined)

  const desired = new Map<string, RenderedExport>()
  for (const skill of activeSkills) {
    const slug = normalizeSlug(skill.slug ?? '')
    if (slug === undefined) continue
    const composed = (skill.composedOf ?? [])
      .map(id => byId.get(id))
      .filter((unit): unit is MindUnit => unit !== undefined)
    if (composed.length === 0 && (skill.steps ?? []).length === 0 && (skill.heuristics ?? []).length === 0
      && (skill.pitfalls ?? []).length === 0 && (skill.checks ?? []).length === 0) {
      logger?.warn(`research-mind: skill ${skill.id} has no composed units or content; skipped`)
      continue
    }
    const rendered = renderForSkill(skill, composed)
    desired.set(slug, { slug, unit: skill, markdown: rendered.markdown, body: rendered.body, hash: rendered.hash, composedOf: composed.map(unit => unit.id) })
  }

  let foreign = new Set<string>()
  if (registry !== undefined) {
    try {
      const listed = await registry.list()
      foreign = new Set(listed.map(summary => summary.name).filter(name => !state.disposers.has(name)))
    } catch (cause) {
      logger?.warn(`research-mind: skill registry list failed (${cause instanceof Error ? cause.message : String(cause)})`)
    }
  }

  const active: string[] = []
  const registered: string[] = []
  const skipped: string[] = []
  const withdrawn: string[] = []

  for (const exportItem of desired.values()) {
    if (foreign.has(exportItem.slug)) {
      skipped.push(exportItem.slug)
      logger?.warn(`research-mind: skill slug "${exportItem.slug}" collides with an existing skill; not published`)
      continue
    }
    await vault.writeSkillExport(exportItem.slug, exportItem.markdown)
    active.push(exportItem.slug)
    if (registry === undefined) continue
    const existingDisposer = state.disposers.get(exportItem.slug)
    if (existingDisposer !== undefined && state.hashes.get(exportItem.slug) === exportItem.hash) continue
    if (existingDisposer !== undefined) {
      try { existingDisposer() } catch { /* disposer already ran */ }
      state.disposers.delete(exportItem.slug)
      state.hashes.delete(exportItem.slug)
    }
    const exportPath = vault.skillExportPath(exportItem.slug)
    const definition: SkillRegistration = {
      name: exportItem.slug,
      description: exportItem.unit.summary.slice(0, 240),
      whenToUse: (exportItem.unit.whenToUse !== undefined && exportItem.unit.whenToUse !== ''
        ? exportItem.unit.whenToUse
        : '当任务需要该凝练流程时').slice(0, 400),
      content: exportItem.body,
      source: 'pm-mind',
      path: exportPath,
      resourceBase: { kind: 'directory', path: dirname(exportPath) },
      metadata: { mindUnitId: exportItem.unit.id, composedOf: [...exportItem.composedOf] },
    }
    try {
      const disposer = registry.register(definition)
      state.disposers.set(exportItem.slug, disposer)
      state.hashes.set(exportItem.slug, exportItem.hash)
      registered.push(exportItem.slug)
    } catch (cause) {
      skipped.push(exportItem.slug)
      logger?.warn(`research-mind: failed to register skill "${exportItem.slug}" (${cause instanceof Error ? cause.message : String(cause)})`)
    }
  }

  // Withdraw skills this plugin registered that are no longer active.
  for (const slug of [...state.disposers.keys()]) {
    if (desired.has(slug)) continue
    try { state.disposers.get(slug)?.() } catch { /* disposer already ran */ }
    state.disposers.delete(slug)
    state.hashes.delete(slug)
    await vault.removeSkillExport(slug)
    withdrawn.push(slug)
  }
  // Also clean generated export folders left behind by an earlier process.
  let leftover: string[] = []
  try {
    leftover = (await readdir(vault.exportsDir, { withFileTypes: true }))
      .filter(entry => entry.isDirectory())
      .map(entry => entry.name)
  } catch {
    leftover = []
  }
  for (const slug of leftover) {
    if (desired.has(slug) && !skipped.includes(slug)) continue
    if (normalizeSlug(slug) === undefined) continue
    await vault.removeSkillExport(slug)
    if (!withdrawn.includes(slug)) withdrawn.push(slug)
  }

  return { active, registered, withdrawn, skipped }
}
