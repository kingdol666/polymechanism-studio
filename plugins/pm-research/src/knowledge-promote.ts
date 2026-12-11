/** Approved knowledge card -> plain-text KB document.
 *
 * Review is the RSI gate: a card that a reviewer approved must become
 * retrievable by later sessions, otherwise "knowledge reuse" stays a JSON file
 * nobody reads. Promotion is deliberately best-effort: the approval stands even
 * when dsh-kb-rag is unavailable, and the card records why.
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { KnowledgeCard } from '@polymechanism/pm-domain'
import { ingestKnowledgeBase } from './kb-ingest.ts'
import { resolveDataPath, sessionWorkspace } from './science.ts'

/** Result of writing and indexing one approved card. */
export interface KnowledgePromotion {
  readonly filePath?: string
  readonly ok: boolean
  readonly skipped?: string
}

function slug(title: string): string {
  return title
    .replace(/[^\w\u4e00-\u9fff-]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 48) || 'card'
}

/** Tags a promoted card carries into the KB (exact-match filters rely on these). */
export function knowledgeCardTags(card: KnowledgeCard): string[] {
  return [
    'knowledge-card',
    `kind:${card.kind}`,
    `scope:${card.scope}`,
    ...(card.projectId === undefined ? [] : [`project:${card.projectId}`]),
    ...(card.domain === undefined ? [] : [`domain:${card.domain}`]),
  ]
}

/**
 * Write one approved card under `<workspace>/knowledge-cards/` and ingest it.
 * @param scope - tool scope (kb_ingest bridge lookup).
 * @param exec - reviewer execution context (workspace + signal).
 * @param card - approved card.
 */
export async function promoteKnowledgeCard(
  scope: Context,
  exec: ToolRunContext,
  card: KnowledgeCard,
): Promise<KnowledgePromotion> {
  let directory: string
  try {
    const root = sessionWorkspace(exec.agent)
    directory = resolveDataPath('knowledge-cards', root)
    await mkdir(directory, { recursive: true })
  } catch (cause) {
    return { ok: false, skipped: cause instanceof Error ? cause.message : String(cause) }
  }
  const filePath = join(directory, `${card.id}-${slug(card.title)}.txt`)
  const evidence = (card.links.evidenceIds ?? []).join(', ') || '（无）'
  const body = [
    `知识卡 ${card.id}｜${card.kind}｜${card.scope}`,
    '',
    card.title,
    '',
    card.body,
    '',
    '---',
    `来源项目：${card.projectId ?? '未绑定'}`,
    `领域：${card.domain ?? '未绑定'}`,
    `证据：${evidence}`,
    `提出：${card.origin.agent} @ ${card.origin.at}`,
    `评审：${card.reviewedBy ?? '未记录'} @ ${card.reviewedAt ?? '未记录'}`,
    `评审理由：${card.reviewRationale ?? '（无）'}`,
    '',
    '本文件由已批准知识卡自动生成，供 kb_search / kb_rag 复用；不是新的实验数据。',
    '',
  ].join('\n')
  try {
    await writeFile(filePath, body, 'utf8')
  } catch (cause) {
    return { ok: false, skipped: cause instanceof Error ? cause.message : String(cause) }
  }
  const ingest = await ingestKnowledgeBase(scope, exec, filePath, { tags: knowledgeCardTags(card) })
  if (!ingest.ok) {
    return { filePath, ok: false, skipped: ingest.skipped ?? ingest.error ?? 'kb_ingest refused' }
  }
  return { filePath, ok: true }
}
