/** One-step domain registration for a workspace that has none.
 *
 * A fresh research workspace ships `domain_list=[]`, so every KB/literature
 * call hits `DOMAIN_REQUIRED` until the user hand-writes
 * `domains/<id>/domain.json`. This module writes exactly one template domain
 * (`generic-polymer` by default) plus the registry and active state, using the
 * same validation and atomic-write discipline as the rest of the router.
 * It is idempotent: once any domain exists it only reports the registry.
 */

import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { loadRegistry, resolveWorkspaceRoot } from './registry.ts'
import { writeState } from './state.ts'
import type { DomainConfig, DomainRegistry } from './types.ts'

/** Caller-supplied template fields; everything is optional. */
export interface DomainBootstrapInput {
  readonly id?: string
  readonly name?: string
  readonly description?: string
  readonly keywords?: readonly string[]
  readonly kbRoot?: string
  readonly notesRoot?: string
  readonly makeActive?: boolean
}

/** Result of one bootstrap attempt. */
export interface DomainBootstrapResult {
  readonly ok: boolean
  readonly created: boolean
  readonly domain?: DomainConfig
  readonly active?: string
  readonly registry?: DomainRegistry
  readonly error?: { readonly code: string; readonly message: string }
}

export const BOOTSTRAP_DEFAULT_ID = 'generic-polymer'

function slugify(raw: string): string {
  const slug = raw
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  return /^[a-z0-9][a-z0-9-]{1,63}$/u.test(slug) ? slug : ''
}

async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' })
    await rename(temporary, path)
  } finally {
    await rm(temporary, { force: true }).catch(() => {})
  }
}

async function readRegistryFile(path: string): Promise<Record<string, unknown>> {
  if (!existsSync(path)) return {}
  try {
    const parsed = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/u, '')) as unknown
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {}
  } catch {
    return {}
  }
}

/** Validate a caller-supplied KB directory under the workspace. */
async function workspaceDir(workspace: string, raw: string): Promise<string | undefined> {
  const resolved = await resolveWorkspaceRoot(workspace, raw)
  return resolved
}

/** Register one template domain when the workspace has no domains yet. */
export async function bootstrapWorkspaceDomain(
  workspace: string,
  homeDir: string,
  input: DomainBootstrapInput,
): Promise<DomainBootstrapResult> {
  const existing = await loadRegistry(workspace, homeDir)
  if (existing.domains.length > 0) {
    return { ok: true, created: false, registry: existing }
  }

  const requestedId = input.id?.trim() ?? ''
  const requestedName = input.name?.trim() ?? ''
  const id = requestedId !== '' ? requestedId : (slugify(requestedName) || BOOTSTRAP_DEFAULT_ID)
  if (!/^[a-z0-9][a-z0-9-]{1,63}$/u.test(id)) {
    return { ok: false, created: false, error: { code: 'INVALID_DOMAIN_ID', message: `领域 id 必须匹配 [a-z0-9][a-z0-9-]{1,63}：${id}` } }
  }
  const name = requestedName !== '' ? requestedName.slice(0, 80) : (id === BOOTSTRAP_DEFAULT_ID ? '通用高分子' : id)
  const description = (input.description?.trim() ?? '').slice(0, 400)
    || '由 domain_bootstrap 初始化的高分子研究领域；可用 domain_list 查看、手改 domains/<id>/domain.json 扩充关键词。'
  const keywords = (input.keywords ?? [])
    .map(keyword => String(keyword).trim())
    .filter(keyword => keyword !== '')
    .slice(0, 24)
  const kbRaw = input.kbRoot?.trim() ?? '.kb-papers'
  const notesRaw = input.notesRoot?.trim()
  const kbRoot = await workspaceDir(workspace, kbRaw)
  if (kbRoot === undefined) {
    return { ok: false, created: false, error: { code: 'KB_ROOT_OUTSIDE_WORKSPACE', message: `kbRoot 必须位于工作区内且不能是工作区本身：${kbRaw}` } }
  }
  const notesRoot = notesRaw === undefined || notesRaw === '' ? undefined : await workspaceDir(workspace, notesRaw)
  if (notesRaw !== undefined && notesRaw !== '' && notesRoot === undefined) {
    return { ok: false, created: false, error: { code: 'NOTES_ROOT_OUTSIDE_WORKSPACE', message: `notesRoot 必须位于工作区内且不能是工作区本身：${notesRaw}` } }
  }

  const domain = Object.freeze({
    schemaVersion: 1 as const,
    id,
    name,
    description,
    keywords: Object.freeze(keywords),
    kbRoot,
    ...(notesRoot === undefined ? {} : { notesRoot }),
    allowedKinds: Object.freeze(['pdf', 'txt', 'md', 'docx']),
    defaultKind: 'all' as const,
    relatedDomains: Object.freeze([]),
    priority: 0,
  })
  const payload = {
    schemaVersion: 1,
    id: domain.id,
    name: domain.name,
    description: domain.description,
    keywords: [...domain.keywords],
    kbRoot: kbRaw,
    ...(notesRaw === undefined || notesRaw === '' ? {} : { notesRoot: notesRaw }),
    allowedKinds: [...domain.allowedKinds],
    defaultKind: domain.defaultKind,
    relatedDomains: [],
    priority: 0,
  }
  try {
    await writeJsonAtomic(join(workspace, 'domains', id, 'domain.json'), payload)
    const registryFile = join(workspace, 'domains', 'registry.json')
    const registryPayload = await readRegistryFile(registryFile)
    if (typeof registryPayload.defaultDomain !== 'string' || registryPayload.defaultDomain.trim() === '') {
      await writeJsonAtomic(registryFile, { ...registryPayload, schemaVersion: 1, defaultDomain: id })
    }
  } catch (cause) {
    return {
      ok: false,
      created: false,
      error: { code: 'BOOTSTRAP_WRITE_FAILED', message: cause instanceof Error ? cause.message : String(cause) },
    }
  }
  const active = input.makeActive === false ? undefined : id
  if (active !== undefined) {
    try {
      await writeState(workspace, {
        schemaVersion: 1,
        domain: id,
        updatedAt: new Date().toISOString(),
      })
    } catch (cause) {
      return {
        ok: false,
        created: true,
        domain,
        error: { code: 'STATE_WRITE_FAILED', message: cause instanceof Error ? cause.message : String(cause) },
      }
    }
  }
  const registry = await loadRegistry(workspace, homeDir)
  return { ok: true, created: true, domain, ...(active === undefined ? {} : { active }), registry }
}
