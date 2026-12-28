/** Prior-knowledge seeds (docs 13 §12.7): methodology units distilled from the product's own
 * validated skills, imported once into an empty vault so the brain has a thinking structure
 * from the first session. The content lives in `seed/*.md` (vault format) and stays editable;
 * a marker file guarantees a single import and respects a brain the user already filled. */

import { access, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseDocument } from './frontmatter.ts'
import type { UnitDraft } from './types.ts'
import { MindVault, normalizeUnitDraft } from './vault.ts'

/** Actor identity recorded on seeded units. */
export const SEED_ACTOR = 'scibrain:seed'

/** Marker file written after the (possibly skipped) import. */
export const SEED_MARKER = '.seeded-v1'

/** Result of one seed import. */
export interface SeedResult {
  readonly imported: number
  readonly skipped: boolean
  readonly warnings: readonly string[]
}

/** Loaded seed drafts plus parse warnings. */
export interface SeedLoad {
  readonly drafts: readonly UnitDraft[]
  readonly warnings: readonly string[]
}

/** Absolute path of the bundled seed directory (works from `src/` and from `lib/`). */
export function seedDirectory(): string {
  return fileURLToPath(new URL('../seed/', import.meta.url))
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

/**
 * Load every seed document in name order.
 * @param dir - seed directory (defaults to the bundled one).
 * @returns normalized drafts and warnings for unreadable or malformed files.
 */
export async function loadSeedUnits(dir: string = seedDirectory()): Promise<SeedLoad> {
  let names: string[] = []
  try {
    names = (await readdir(dir)).filter(name => name.endsWith('.md')).sort()
  } catch (cause) {
    return { drafts: [], warnings: [`seed directory unreadable: ${cause instanceof Error ? cause.message : String(cause)}`] }
  }
  const drafts: UnitDraft[] = []
  const warnings: string[] = []
  for (const name of names) {
    try {
      const doc = parseDocument(await readFile(join(dir, name), 'utf8'))
      if (doc === undefined) {
        warnings.push(`${name}: missing frontmatter; skipped`)
        continue
      }
      // Seeds represent reviewed methodology: they must declare themselves active.
      if (doc.data.status !== 'active') {
        warnings.push(`${name}: seed status must be active; skipped`)
        continue
      }
      const normalized = normalizeUnitDraft(doc.data)
      if (!normalized.ok) {
        warnings.push(`${name}: ${normalized.error.message}; skipped`)
        continue
      }
      drafts.push(normalized.draft)
    } catch (cause) {
      warnings.push(`${name}: unreadable (${cause instanceof Error ? cause.message : String(cause)})`)
    }
  }
  return { drafts, warnings }
}

/**
 * Import the seeds into a vault exactly once. An existing brain (any unit present) is
 * respected and only the marker is written, so seeds never mix into user data silently.
 * @param vault - the target vault.
 * @param options - optional seed directory override.
 * @returns how many units were imported and why nothing was imported, when applicable.
 */
export async function seedVault(vault: MindVault, options: { readonly dir?: string } = {}): Promise<SeedResult> {
  const marker = join(vault.root, SEED_MARKER)
  if (await exists(marker)) return { imported: 0, skipped: true, warnings: [] }
  const { units } = await vault.scan()
  if (units.length > 0) {
    await writeFile(marker, `${new Date().toISOString()} skipped: vault not empty\n`, 'utf8')
    return { imported: 0, skipped: true, warnings: ['vault already has units; seeds not imported'] }
  }
  const loaded = options.dir === undefined ? await loadSeedUnits() : await loadSeedUnits(options.dir)
  const warnings = [...loaded.warnings]
  let imported = 0
  for (const draft of loaded.drafts) {
    const created = await vault.createUnit(draft, SEED_ACTOR, { allowDuplicate: true, initialStatus: 'active' })
    if (created.ok) imported += 1
    else warnings.push(`${draft.title}: ${created.error.message}`)
  }
  await writeFile(marker, `${new Date().toISOString()} imported=${String(imported)}\n`, 'utf8')
  return { imported, skipped: false, warnings }
}
