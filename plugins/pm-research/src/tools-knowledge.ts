/** Knowledge (RSI) + scientific-gate tools: reviewer-only review, gate passthrough. */

import { defineTool, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { Context } from '@deepseek-ai/cordis'
import type { PmResearchEngine } from './service.ts'
import { promoteKnowledgeCard } from './knowledge-promote.ts'
import { actingPreset, canUseTool, type PresetResolver } from './permissions.ts'
import { renderJson as render, toToolJson as out } from './tool-json.ts'

/** Resolved identity or denial envelope. */
type Auth =
  | { readonly ok: true; readonly preset: string; readonly actor: string }
  | { readonly ok: false; readonly error: { readonly code: string; readonly message: string; readonly hint?: string } }

function deny(tool: string, args: { preset?: string; actor?: string }, exec: ToolRunContext, resolve?: PresetResolver): Auth {
  const preset = actingPreset(args, exec, resolve)
  if (preset !== undefined && canUseTool(tool, preset)) {
    return { ok: true, preset, actor: args.actor ?? `preset:${preset}` }
  }
  return {
    ok: false,
    error: {
      code: 'PERMISSION_DENIED',
      message: `preset ${preset ?? '(unattributed)'} is not allowed to call ${tool}`,
      hint: 'allowed presets: docs/polymechanism/09-API与工具契约.md §6',
    },
  }
}

/**
 * Register knowledge/gate tools.
 * @param ctx - Host context providing the tools service.
 * @param engine - research engine facade.
 */
export function registerKnowledgeTools(ctx: Context, engine: PmResearchEngine, resolvePreset?: PresetResolver): void {
  ctx.inject(['tools'], (scope) => {
    scope.tools.register(defineTool({
      name: 'pm_knowledge_query',
      description: '检索 RSI 知识卡（scope/status/projectId/domain 过滤）。scope=project 时请传 projectId（或 domain）只看本项目/本域的卡，避免跨项目混入。',
      parameters: {
        scope: { type: 'string', enum: ['global', 'project', 'agent'] },
        status: { type: 'string', enum: ['pending', 'approved', 'rejected', 'superseded'] },
        projectId: { type: 'string', description: '可选：只返回回链到该项目的卡' },
        domain: { type: 'string', description: '可选：只返回该领域的卡' },
        preset: { type: 'string' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args, exec) {
        const auth = deny('pm_knowledge_query', args, exec, resolvePreset)
        if (!auth.ok) return out(auth)
        const items = await engine.knowledge().all()
        const filtered = items.filter(card =>
          (args.scope === undefined || card.scope === args.scope)
          && (args.status === undefined || card.status === args.status)
          && (args.projectId === undefined || args.projectId.trim() === '' || card.projectId === args.projectId.trim())
          && (args.domain === undefined || args.domain.trim() === '' || card.domain === args.domain.trim()))
        return out({ ok: true, data: { items: filtered, total: filtered.length } })
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_knowledge_propose',
      description: '提议知识卡（RSI 沉淀：事实/方法/陷阱/决策/候选机理边）。用 links 绑定证据/机理边、projectId 回链来源项目、domain 绑定领域（approve 后自动入库时可检索复用）。',
      parameters: {
        scope: { type: 'string', enum: ['global', 'project', 'agent'], required: true },
        kind: { type: 'string', enum: ['fact', 'method', 'pitfall', 'decision', 'edge-candidate'], required: true },
        title: { type: 'string', required: true },
        body: { type: 'string', required: true },
        projectId: { type: 'string', description: '来源 PM 项目 id（可选；回链与 KB 标签 project:<id>）。' },
        domain: { type: 'string', description: '领域 id（可选；approve 后写入 KB 标签 domain:<id>）。' },
        links: {
          type: 'object',
          additionalProperties: false,
          properties: {
            nodeIds: { type: 'array', items: { type: 'string' } },
            edgeIds: { type: 'array', items: { type: 'string' } },
            evidenceIds: { type: 'array', items: { type: 'string' } },
          },
        },
        preset: { type: 'string' },
        actor: { type: 'string' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args, exec) {
        const auth = deny('pm_knowledge_propose', args, exec, resolvePreset)
        if (!auth.ok) return out(auth)
        if (args.projectId !== undefined && args.projectId.trim() !== '') {
          const project = await engine.getProject(args.projectId)
          if (project === undefined) {
            return out({ ok: false, error: { code: 'PROJECT_NOT_FOUND', message: `project ${args.projectId} not found`, hint: 'create it with pm_project_create' } })
          }
        }
        const result = await engine.knowledge().propose({
          scope: args.scope,
          kind: args.kind,
          title: args.title,
          body: args.body,
          ...(args.links === undefined ? {} : { links: args.links }),
          ...(args.projectId === undefined || args.projectId.trim() === '' ? {} : { projectId: args.projectId }),
          ...(args.domain === undefined || args.domain.trim() === '' ? {} : { domain: args.domain }),
        }, auth.actor)
        return out({ ok: true, data: result })
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_knowledge_review',
      description: '审查知识卡（approve/reject；驳回必须给出理由）。approve 时自动把卡片写入工作区 knowledge-cards/ 并调用 kb_ingest（标签 knowledge-card/kind/scope/project），让后续会话可 kb_search 复用；KB 不可用时保留文件并记录 promotedError。',
      parameters: {
        cardId: { type: 'string', required: true },
        decision: { type: 'string', enum: ['approve', 'reject'], required: true },
        rationale: { type: 'string', required: true },
        preset: { type: 'string' },
        actor: { type: 'string' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args, exec) {
        const auth = deny('pm_knowledge_review', args, exec, resolvePreset)
        if (!auth.ok) return out(auth)
        try {
          const card = await engine.knowledge().review(args.cardId, args.decision, auth.actor, args.rationale)
          if (card === undefined) {
            return out({ ok: false, error: { code: 'NOT_FOUND', message: `card ${args.cardId} not found` } })
          }
          if (args.decision !== 'approve') return out({ ok: true, data: { card } })
          const promotion = await promoteKnowledgeCard(scope as unknown as Context, exec, card)
          const promoted = await engine.knowledge().markPromotion(card.id, {
            ...(promotion.filePath === undefined ? {} : { kbPath: promotion.filePath }),
            promotedAt: new Date().toISOString(),
            ...(promotion.ok ? {} : { promotedError: promotion.skipped ?? 'kb promotion skipped' }),
          })
          return out({
            ok: true,
            data: {
              card: promoted ?? card,
              promotion: {
                ok: promotion.ok,
                ...(promotion.filePath === undefined ? {} : { path: promotion.filePath }),
                ...(promotion.skipped === undefined ? {} : { skipped: promotion.skipped }),
              },
            },
          })
        } catch (cause) {
          return out({
            ok: false,
            error: { code: 'INVALID_ARGUMENT', message: cause instanceof Error ? cause.message : String(cause) },
          })
        }
      },
    }))

    scope.tools.register(defineTool({
      name: 'pm_gate_check',
      description: '科学门控：量纲提示/证据形状/竞争假设/参数范围/光学自洽/理论来源',
      parameters: {
        projectId: { type: 'string', required: true },
        kind: { type: 'string', enum: ['claim', 'edge', 'hypothesis', 'optics', 'model-use'], required: true },
        evidenceIds: { type: 'array', items: { type: 'string' } },
        claim: { type: 'string' },
        edgeId: { type: 'string' },
        opticsDeltaN: { type: 'number' },
        opticsOrientationFactor: { type: 'number' },
        opticsIntrinsicBirefringence: { type: 'number' },
        competitors: { type: 'array', items: { type: 'object', additionalProperties: true } },
        preset: { type: 'string' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render },
      async execute(args, exec) {
        const auth = deny('pm_gate_check', args, exec, resolvePreset)
        if (!auth.ok) return out(auth)
        if (args.evidenceIds !== undefined && args.evidenceIds.length > 0) {
          const known = new Set((await engine.queryEvidence(args.projectId)).map(item => item.id))
          const missing = [...new Set(args.evidenceIds.filter(id => !known.has(id)))]
          if (missing.length > 0) {
            return out({
              ok: false,
              error: {
                code: 'INVALID_EVIDENCE_ID',
                message: `unknown evidenceIds: ${missing.join(', ')}`,
                hint: 'query pm_evidence_query; do not trust remembered EV IDs after context compaction',
              },
            })
          }
        }
        let edge
        if (args.edgeId !== undefined) {
          const edges = await engine.mechanismGraph(args.projectId).allEdges()
          edge = edges.find(candidate => candidate.id === args.edgeId)
        }
        const verdict = await engine.gateEvaluate(args.projectId, {
          kind: args.kind,
          ...(args.evidenceIds === undefined ? {} : { evidenceIds: args.evidenceIds }),
          ...(args.claim === undefined ? {} : { claim: args.claim }),
          ...(edge === undefined ? {} : { edge }),
          ...(args.opticsDeltaN === undefined ? {} : {
            optics: {
              deltaN: args.opticsDeltaN,
              ...(args.opticsOrientationFactor === undefined ? {} : { orientationFactor: args.opticsOrientationFactor }),
              ...(args.opticsIntrinsicBirefringence === undefined ? {} : { intrinsicBirefringence: args.opticsIntrinsicBirefringence }),
            },
          }),
          ...(args.competitors === undefined ? {} : { competitors: args.competitors as never }),
        })
        return out({ ok: true, data: verdict })
      },
    }))
  })
}
