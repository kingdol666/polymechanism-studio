/** Cross-plugin bridge: hand one file to dsh-kb-rag's kb_ingest tool. */

import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { Context } from '@deepseek-ai/cordis'

type AnyTool = Record<string, unknown>

export interface KbIngestOutcome {
  readonly ok: boolean
  readonly result?: unknown
  readonly skipped?: string
  readonly error?: string
}

/** Classify a kb_ingest tool outcome: indexed, configuration skip, or error. */
function classifyIngestResult(result: unknown): { indexed: boolean; skip?: string } {
  const text = typeof result === 'string' ? result : JSON.stringify(result ?? {})
  if (text.includes('DOMAIN_REQUIRED')) {
    // dsh-kb-rag refuses to pick a store when the workspace has no domain
    // registry or explicit kb_root. That is a configuration state, not an
    // indexing failure: report the file as saved but unindexed.
    return { indexed: false, skip: 'kb domain not configured (DOMAIN_REQUIRED)' }
  }
  if (text.includes('"ok":false')) {
    const parsed = (() => {
      try { return typeof result === 'string' ? (JSON.parse(result) as { error?: unknown }) : (result as { error?: unknown }) }
      catch { return {} as { error?: unknown } }
    })()
    return { indexed: false, skip: `kb_ingest refused: ${String(parsed.error ?? 'unknown reason').slice(0, 160)}` }
  }
  return { indexed: true }
}

/** Optional ingest metadata: tags land in `docs.tags`, domain selects the
 * domain store (default: active domain), kbRoot overrides the domain store
 * (migration/compat escape hatch). */
export interface KbIngestOptions {
  readonly tags?: readonly string[]
  readonly domain?: string
  readonly kbRoot?: string
}

/**
 * Index one downloaded file. A missing KB plugin is a skip, not a download
 * failure: the PDF stays on disk and the literature tool still succeeds.
 */
export async function ingestKnowledgeBase(
  scope: Context,
  exec: ToolRunContext,
  filePath: string,
  options: KbIngestOptions = {},
): Promise<KbIngestOutcome> {
  if (filePath.length === 0) return { ok: false, skipped: 'no file path' }
  const registry = scope.tools as unknown as { get?: (name: string) => AnyTool | undefined }
  const tool = registry.get?.('kb_ingest')
  if (tool === undefined) return { ok: false, skipped: 'dsh-kb-rag is not installed' }
  const run = tool['execute']
  if (typeof run !== 'function') return { ok: false, skipped: 'kb_ingest has no runner' }
  const request: Record<string, unknown> = { paths: [filePath] }
  if (options.tags !== undefined && options.tags.length > 0) request.tags = [...options.tags]
  if (options.domain !== undefined && options.domain !== '') request.domain = options.domain
  if (options.kbRoot !== undefined && options.kbRoot !== '') request.kb_root = options.kbRoot
  try {
    const result = await Reflect.apply(run, tool, [request, exec])
    const verdict = classifyIngestResult(result)
    if (!verdict.indexed) return { ok: false, result, skipped: verdict.skip ?? 'kb_ingest refused' }
    return { ok: true, result }
  } catch (cause) {
    return { ok: false, error: cause instanceof Error ? cause.message : String(cause) }
  }
}

/** Outcome of linking a note into the project evidence ledger. */
export interface NoteEvidenceOutcome {
  readonly ok: boolean
  readonly evidenceId?: string
  readonly deduped?: boolean
  readonly skipped?: string
}

/**
 * Record a saved note as neutral, weak project evidence. The note itself is
 * user-provided text, so it never counts as a supporting fact: neutral/weak
 * keeps gates and hypothesis transitions honest. Denials (preset not in the
 * evidence matrix, unknown project) degrade to `skipped`, never to a failed
 * note write.
 */
export async function recordNoteEvidence(
  scope: Context,
  exec: ToolRunContext,
  request: {
    readonly projectId: string
    readonly title: string
    readonly filePath: string
    readonly tags: readonly string[]
    readonly excerpt: string
  },
): Promise<NoteEvidenceOutcome> {
  const registry = scope.tools as unknown as { get?: (name: string) => AnyTool | undefined }
  const tool = registry.get?.('pm_evidence_record')
  if (tool === undefined) return { ok: false, skipped: 'pm_evidence_record is not installed' }
  const run = tool['execute']
  if (typeof run !== 'function') return { ok: false, skipped: 'pm_evidence_record has no runner' }
  const claimSupport = `笔记：${request.title}`.slice(0, 200)
  try {
    const result = await Reflect.apply(run, tool, [{
      projectId: request.projectId,
      claimSupport,
      polarity: 'neutral',
      strength: 'weak',
      sourceType: 'file',
      sourceRef: request.filePath,
      payload: {
        kind: 'note',
        tags: [...request.tags],
        excerpt: request.excerpt.slice(0, 400),
      },
    }, exec])
    const parsed = (typeof result === 'string' ? JSON.parse(result) : result) as {
      ok?: boolean
      data?: { evidence?: { id?: unknown }; deduped?: unknown }
      error?: { code?: unknown; message?: unknown }
    }
    if (parsed?.ok !== true) {
      return {
        ok: false,
        skipped: `${String(parsed?.error?.code ?? 'EVIDENCE_REJECTED')}: ${String(parsed?.error?.message ?? 'record refused').slice(0, 160)}`,
      }
    }
    const id = parsed.data?.evidence?.id
    return {
      ok: true,
      ...(typeof id === 'string' ? { evidenceId: id } : {}),
      ...(parsed.data?.deduped === true ? { deduped: true } : {}),
    }
  } catch (cause) {
    return { ok: false, skipped: cause instanceof Error ? cause.message : String(cause) }
  }
}
