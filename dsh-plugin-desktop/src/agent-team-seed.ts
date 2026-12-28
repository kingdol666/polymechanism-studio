/** Idempotent seed for the five polymer expert subagents used by the desktop
 * Superagent workflow.
 *
 * `dsh-agent-skill` only reads `<DSH_HOME>/agent-skill/agents.json`; it ships no
 * way to distribute agent definitions with a bundle. The desktop therefore
 * writes the expert team once, on the first boot where the tools and skills are
 * already registered, and never overwrites a store the user has edited.
 *
 * Each definition carries `agentPreset` (a patch on top of upstream 0.3.0), so
 * the child session runs under the expert's own polymer preset and the PM
 * permission matrix judges the expert role, not the caller's role. */

import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/** Store schema version understood by `dsh-agent-skill` 0.3.0. */
export const AGENT_TEAM_SEED_VERSION = 1

/** One subagent definition written into the Agent & Skill store. */
export interface SeedAgent {
  readonly id: string
  readonly name: string
  readonly displayName: string
  readonly description: string
  readonly systemPrompt: string
  readonly mode: 'spawn'
  /**
   * Absolute delegation-depth cap for the child, not a "children allowed"
   * count: a root caller creates the child at depth 1, so 1 is the minimum that
   * permits creation. Recursion is blocked by the whitelist (no
   * `delegate_agent`) and by depth 2 exceeding this cap.
   */
  readonly maxDepth: 1
  readonly agentPreset: string
  readonly tools: readonly string[]
  readonly skills: readonly string[]
}

/** Complete store payload (mirrors the plugin's own `{version, agents, rank}`). */
export interface AgentTeamSeed {
  readonly version: typeof AGENT_TEAM_SEED_VERSION
  readonly agents: readonly SeedAgent[]
  readonly rank: readonly string[]
}

/** Outcome of one seed attempt. */
export interface AgentTeamSeedResult {
  readonly created: boolean
  readonly path: string
  readonly agents: readonly string[]
  readonly warnings: readonly string[]
  readonly skipped: 'existing' | 'none' | undefined
  /** Experts whose whitelist was extended by the current release's migration. */
  readonly upgraded?: readonly string[]
}

/** Best-effort logger seam so the seed never depends on a Cordis context. */
export interface AgentTeamSeedLogger {
  info(message: string): void
  warn(message: string): void
}

interface AgentBlueprint {
  readonly id: string
  readonly name: string
  readonly displayName: string
  readonly description: string
  readonly preset: string
  readonly tools: readonly string[]
  readonly skills: readonly string[]
  readonly contract: string
}

const OUTPUT_RULE = '只输出一个 JSON 对象，不要写散文、不要 markdown 代码围栏；'
  + '每条结论必须带 evidenceIds（来自 pm_evidence_query / kb_rag / pm_mechanism_query），'
  + '没有证据就写 gaps，不要编造。完成即返回，不得调用 delegate_agent。'

/** The shell tool the desktop actually mounts on this platform. */
function shellTool(): string {
  return process.platform === 'win32' ? 'pwsh' : 'bash'
}

const BLUEPRINTS: readonly AgentBlueprint[] = Object.freeze([
  {
    id: 'agent_polymer_physicist',
    name: 'physicist',
    displayName: '高分子物理学家',
    description: '高分子物理与机理：链统计、橡胶弹性、粘弹、相分离、扩散与假设推理。',
    preset: 'polymer-physicist',
    tools: [
      'pm_hypothesis_propose',
      'pm_mechanism_query',
      'pm_mechanism_propose_edge',
      'pm_evidence_query',
      'pm_knowledge_query',
      'pm_sim_chain_mechanics',
      'pm_sim_rubber_elasticity',
      'pm_sim_viscoelastic',
      'pm_sim_chain_stats',
      'pm_sim_flory_huggins',
      'pm_sim_tg_blend',
      'pm_sim_diffusion',
      'pm_model_fit',
      'pm_mechanism_screen',
      'pm_saxs_pro',
      'pm_dsc_analyze',
      'pm_isothermal_crystallization_analyze',
      'pm_tensile_analyze',
      'pm_rheology_analyze',
      'pm_tga_analyze',
      'pm_dma_analyze',
      'pm_nucleation_analyze',
      'pm_arrhenius_fit',
      'pm_waxs_index',
      'pm_import_instrument',
      'pm_data_qc',
      'pm_fastpath',
      'pm_experiment_plan',
      'read',
      'grep',
      'pwsh',
      'todo_write',
      'domain_bootstrap',
      'domain_route',
      'domain_scope',
      'domain_list',
      'domain_recall',
      'domain_remember',
      'mind_recall',
      'mind_reflect',
      'mind_get',
      'mind_apply',
      'mind_learn',
    ],
    skills: ['polymer-physics', 'mechanism-discovery', 'simulation-workflow', 'data-analysis', 'domain-routing', 'dsc-analysis', 'rheology-analysis', 'tensile-analysis', 'instrument-import', 'fastpath-6curve', 'thermal-analysis', 'waxs-indexing', 'dma-analysis', 'kinetics-analysis', 'knowledge-curation', 'research-mind'],
    contract: '输出：{"findings":[],"hypotheses":[],"evidenceIds":[],"gaps":[],"nextActions":[]}',
  },
  {
    id: 'agent_polymer_characterization',
    name: 'characterization',
    displayName: '表征分析专家',
    description: 'WAXS/SAXS/FTIR/Hermans 取向与结晶表征、峰拟合、证据入库与图表报告。',
    preset: 'polymer-characterization',
    tools: [
      'pm_waxs_analyze',
      'pm_ftir_analyze',
      'pm_saxs_analyze',
      'pm_hermans_analyze',
      'pm_waxs_pro',
      'pm_saxs_pro',
      'pm_dsc_analyze',
      'pm_isothermal_crystallization_analyze',
      'pm_tensile_analyze',
      'pm_rheology_analyze',
      'pm_tga_analyze',
      'pm_dma_analyze',
      'pm_nucleation_analyze',
      'pm_arrhenius_fit',
      'pm_waxs_index',
      'pm_import_instrument',
      'pm_data_qc',
      'pm_fastpath',
      'pm_sim_crystallization',
      'pm_model_fit',
      'pm_evidence_record',
      'pm_evidence_query',
      'pm_analysis_report',
      'pm_knowledge_propose',
      'pyenv_discover',
      'pyenv_create',
      'pyenv_install',
      'domain_bootstrap',
      'domain_route',
      'domain_scope',
      'domain_list',
      'domain_recall',
      'domain_remember',
      'mind_recall',
      'mind_reflect',
      'mind_get',
      'mind_apply',
      'mind_learn',
      'read',
      'write',
      'grep',
      'pwsh',
      'todo_write',
    ],
    skills: ['waxs-analysis', 'ftir-analysis', 'saxs-analysis', 'waxs-pro-processing', 'optics-birefringence', 'data-analysis', 'python-env', 'domain-routing', 'dsc-analysis', 'rheology-analysis', 'tensile-analysis', 'instrument-import', 'fastpath-6curve', 'thermal-analysis', 'waxs-indexing', 'dma-analysis', 'kinetics-analysis', 'knowledge-curation', 'research-mind'],
    contract: '输出：{"measurements":[],"conditions":[],"evidenceIds":[],"fitQuality":{},"gaps":[]}',
  },
  {
    id: 'agent_polymer_modeler',
    name: 'modeler',
    displayName: '建模与仿真专家',
    description: '高分子解析/数值模拟、参数拟合、预测与适用边界。',
    preset: 'polymer-modeler',
    tools: [
      'pm_sim_chain_mechanics',
      'pm_sim_rubber_elasticity',
      'pm_sim_viscoelastic',
      'pm_sim_chain_stats',
      'pm_sim_crystallization',
      'pm_sim_flory_huggins',
      'pm_sim_tg_blend',
      'pm_sim_diffusion',
      'pm_sim_md_run',
      'pm_model_fit',
      'pm_arrhenius_fit',
      'pm_waxs_index',
      'pm_nucleation_analyze',
      'pm_mechanism_screen',
      'pm_experiment_plan',
      'pm_analysis_report',
      'pyenv_discover',
      'pyenv_create',
      'pyenv_install',
      'pyenv_uninstall',
      'pyenv_remove',
      'domain_bootstrap',
      'domain_route',
      'domain_scope',
      'domain_list',
      'domain_recall',
      'domain_remember',
      'mind_recall',
      'mind_reflect',
      'mind_get',
      'mind_apply',
      'mind_learn',
      'read',
      'write',
      'pwsh',
      'todo_write',
    ],
    skills: ['simulation-workflow', 'polymer-physics', 'experiment-design', 'data-analysis', 'python-env', 'domain-routing', 'thermal-analysis', 'waxs-indexing', 'kinetics-analysis', 'knowledge-curation', 'research-mind'],
    contract: '输出：{"model":"","parameters":{},"goodnessOfFit":{},"predictions":[],"limits":[],"evidenceIds":[]}',
  },
  {
    id: 'agent_polymer_literature',
    name: 'literature',
    displayName: '文献情报专家',
    description: '论文检索/筛选/下载/入库、逐字引文与 DOI 证据；只报告库内真实命中。',
    preset: 'polymer-literature',
    tools: [
      'pm_literature_read',
      'pm_literature_extract',
      'pm_literature_search',
      'pm_literature_screen',
      'pm_literature_download',
      'pm_literature_browser_download',
      'pm_kb_note',
      'kb_ingest',
      'kb_search',
      'kb_rag',
      'kb_stats',
      'lit_find',
      'lit_import',
      'lit_check',
      'zotero_collections',
      'zotero_search',
      'zotero_browse',
      'zotero_item',
      'zotero_fulltext',
      'zotero_annotations',
      'zotero_notes',
      'zotero_download',
      'zotero_export',
      'lit_search',
      'lit_resolve_oa',
      'lit_sufficiency',
      'lit_harvest_run',
      'doc_route',
      'pdf_markdown',
      'read',
      'write',
      'todo_write',
      'pm_evidence_record',
      'domain_bootstrap',
      'domain_route',
      'domain_scope',
      'domain_list',
      'domain_recall',
      'domain_remember',
      'mind_recall',
      'mind_reflect',
      'mind_get',
      'mind_apply',
      'mind_learn',
      'mind_source',
    ],
    skills: ['literature-review', 'lit-library', 'kb-grounded-answer', 'doc-routing', 'domain-routing', 'knowledge-curation', 'research-mind'],
    contract: '输出：{"papers":[{"doi":"","title":"","year":0,"quartile":""}],"quotes":[{"text":"","page":0,"doi":""}],"evidenceIds":[],"gaps":[]}；库内无命中必须写 gaps，不得编造。',
  },
  {
    id: 'agent_polymer_reviewer',
    name: 'reviewer',
    displayName: '独立评审专家',
    description: '独立复核证据、机理边与结论门；只读，不写数据、不改假设、不做新分析。',
    preset: 'polymer-reviewer',
    tools: [
      'pm_gate_check',
      'pm_evidence_verify',
      'pm_evidence_query',
      'pm_knowledge_query',
      'pm_knowledge_review',
      'kb_search',
      'kb_rag',
      'zotero_fulltext',
      'ask_advisor',
      'domain_route',
      'domain_scope',
      'domain_list',
      'domain_recall',
      'mind_recall',
      'mind_reflect',
      'mind_get',
      'mind_apply',
      'mind_learn',
      'mind_review',
      'mind_synthesize',
      'mind_stats',
      'read',
      'grep',
    ],
    skills: ['scientific-review', 'mechanism-discovery', 'data-analysis', 'domain-routing', 'research-mind'],
    contract: '输出：{"verdict":"pass|revise|reject","violations":[],"missingEvidence":[],"requiredChanges":[]}',
  },
])

/** Whitelist entries added by 2.4.0. An existing store is extended only when its
 * tools/skills are still a subset of the previous release's blueprint; a store
 * with user-added names is left untouched. */
const UPGRADE_ADDITIONS: Readonly<Record<string, { tools: readonly string[]; skills: readonly string[] }>> = Object.freeze({
  physicist: {
    tools: ['cognition_remember'],
    skills: ['data-analysis'],
  },
  characterization: {
    tools: ['pyenv_discover', 'pyenv_create', 'pyenv_install', 'cognition_context', 'cognition_recall', 'cognition_remember'],
    skills: ['data-analysis', 'python-env'],
  },
  modeler: {
    tools: ['pyenv_discover', 'pyenv_create', 'pyenv_install', 'pyenv_uninstall', 'pyenv_remove', 'cognition_context', 'cognition_recall', 'cognition_remember'],
    skills: ['data-analysis', 'python-env'],
  },
  literature: {
    tools: [
      'zotero_collections', 'zotero_search', 'zotero_browse', 'zotero_item', 'zotero_fulltext',
      'zotero_annotations', 'zotero_notes', 'zotero_download', 'zotero_export',
      'lit_search', 'lit_resolve_oa', 'lit_sufficiency', 'lit_harvest_run',
      'doc_route', 'pdf_markdown', 'cognition_remember',
    ],
    skills: ['doc-routing'],
  },
  reviewer: {
    tools: ['kb_search', 'kb_rag', 'zotero_fulltext', 'ask_advisor', 'cognition_context', 'cognition_recall'],
    skills: ['data-analysis'],
  },
})

/** 2.4.0 -> 2.5.0: replace raw cognition with domain-scoped memory tools and
 * add the domain protocol skill. Reviewer remains read-only (no domain_remember). */
const UPGRADE_2_5_0: Readonly<Record<string, {
  readonly addTools: readonly string[]
  readonly removeTools: readonly string[]
  readonly addSkills: readonly string[]
}>> = Object.freeze({
  physicist: {
    addTools: ['domain_route', 'domain_scope', 'domain_list', 'domain_recall', 'domain_remember'],
    removeTools: ['cognition_context', 'cognition_recall', 'cognition_remember'],
    addSkills: ['domain-routing'],
  },
  characterization: {
    addTools: ['domain_route', 'domain_scope', 'domain_list', 'domain_recall', 'domain_remember'],
    removeTools: ['cognition_context', 'cognition_recall', 'cognition_remember'],
    addSkills: ['domain-routing'],
  },
  modeler: {
    addTools: ['domain_route', 'domain_scope', 'domain_list', 'domain_recall', 'domain_remember'],
    removeTools: ['cognition_context', 'cognition_recall', 'cognition_remember'],
    addSkills: ['domain-routing'],
  },
  literature: {
    addTools: ['domain_route', 'domain_scope', 'domain_list', 'domain_recall', 'domain_remember'],
    removeTools: ['cognition_context', 'cognition_recall', 'cognition_remember'],
    addSkills: ['domain-routing'],
  },
  reviewer: {
    addTools: ['domain_route', 'domain_scope', 'domain_list', 'domain_recall'],
    removeTools: ['cognition_context', 'cognition_recall'],
    addSkills: ['domain-routing'],
  },
})

/** 2.5.x -> 2.6.0: the mechanism-screening engine for the mechanism-facing
 * experts. Extended only when the stored whitelist is still a pristine subset
 * of the previous (2.5.x) blueprint; user-edited lists are left untouched. */
const UPGRADE_MECHANISM_SCREEN: Readonly<Record<string, readonly string[]>> = Object.freeze({
  physicist: ['pm_mechanism_screen'],
  modeler: ['pm_mechanism_screen'],
})

/** 2.6.0 -> 2.6.0 (characterization round): DSC / tensile / rheology / extended
 * SAXS analysis for the two measurement-facing experts, with the three new
 * method skills. Same pristine-subset gate as the earlier stages. */
const UPGRADE_CHARACTERIZATION: Readonly<Record<string, {
  readonly tools: readonly string[]
  readonly skills: readonly string[]
}>> = Object.freeze({
  physicist: {
    tools: ['pm_saxs_pro', 'pm_dsc_analyze', 'pm_tensile_analyze', 'pm_rheology_analyze',
            'pm_import_instrument', 'pm_data_qc', 'pm_fastpath'],
    skills: ['dsc-analysis', 'rheology-analysis', 'tensile-analysis', 'instrument-import', 'fastpath-6curve'],
  },
  characterization: {
    tools: ['pm_saxs_pro', 'pm_dsc_analyze', 'pm_tensile_analyze', 'pm_rheology_analyze',
            'pm_import_instrument', 'pm_data_qc', 'pm_fastpath'],
    skills: ['dsc-analysis', 'rheology-analysis', 'tensile-analysis', 'instrument-import', 'fastpath-6curve'],
  },
})

/** 2.6.1 research round: TGA / DMA / Arrhenius / WAXS candidate indexing,
 * plus the two method skills. Applied only to stores that still match the
 * prior pristine subset. */
const UPGRADE_RESEARCH_261: Readonly<Record<string, {
  readonly tools: readonly string[]
  readonly skills: readonly string[]
}>> = Object.freeze({
  physicist: {
    tools: ['pm_tga_analyze', 'pm_dma_analyze', 'pm_arrhenius_fit', 'pm_waxs_index'],
    skills: ['thermal-analysis', 'waxs-indexing'],
  },
  characterization: {
    tools: ['pm_tga_analyze', 'pm_dma_analyze', 'pm_arrhenius_fit', 'pm_waxs_index'],
    skills: ['thermal-analysis', 'waxs-indexing'],
  },
  modeler: {
    tools: ['pm_arrhenius_fit', 'pm_waxs_index'],
    skills: ['thermal-analysis', 'waxs-indexing'],
  },
})

/** 2.6.x -> 2.7.0 research round: one-step domain bootstrap for every
 * research expert, and the evidence ledger for the literature expert (the
 * permission matrix already allowed it; the whitelist was the gap). Same
 * pristine-subset gate as the earlier stages. */
const UPGRADE_RESEARCH_270: Readonly<Record<string, {
  readonly tools: readonly string[]
  readonly skills: readonly string[]
}>> = Object.freeze({
  physicist: {
    tools: ['domain_bootstrap'],
    skills: [],
  },
  characterization: {
    tools: ['domain_bootstrap'],
    skills: [],
  },
  modeler: {
    tools: ['domain_bootstrap'],
    skills: [],
  },
  literature: {
    tools: ['pm_evidence_record', 'domain_bootstrap'],
    skills: [],
  },
})

/** 2.7.0 nucleation round: the POM/SGR joint discrimination tool for the
 * measurement- and mechanism-facing experts. Separate stage so a store that
 * already received the bootstrap/evidence round still upgrades cleanly. */
const UPGRADE_NUCLEATION_270: Readonly<Record<string, readonly string[]>> = Object.freeze({
  physicist: ['pm_nucleation_analyze'],
  characterization: ['pm_nucleation_analyze'],
  modeler: ['pm_nucleation_analyze'],
})

/** 2.7.0 skills round: the three new methodology skills. Skills-only stage so
 * a store that already has the PR-2/PR-5 tool rounds still upgrades. */
const UPGRADE_SKILLS_270: Readonly<Record<string, readonly string[]>> = Object.freeze({
  physicist: ['dma-analysis', 'kinetics-analysis', 'knowledge-curation'],
  characterization: ['dma-analysis', 'kinetics-analysis', 'knowledge-curation'],
  modeler: ['kinetics-analysis', 'knowledge-curation'],
  literature: ['knowledge-curation'],
})

/** 2.7.2 isothermal-crystallization round: ISO Integral(%) -> t1/2/Avrami tool
 * for the measurement-facing experts. Same pristine-subset gate as the earlier
 * stages so user-edited whitelists are preserved. */
const UPGRADE_ISO_CRYSTALLIZATION_272: Readonly<Record<string, readonly string[]>> = Object.freeze({
  physicist: ['pm_isothermal_crystallization_analyze'],
  characterization: ['pm_isothermal_crystallization_analyze'],
})

/** Research Mind round: mind_* tools + the research-mind protocol skill for
 * every expert (reviewer also reviews and synthesizes skills). */
const UPGRADE_RESEARCH_MIND: Readonly<Record<string, { readonly tools: readonly string[]; readonly skills: readonly string[] }>> = Object.freeze({
  physicist: { tools: ['mind_recall', 'mind_get', 'mind_apply', 'mind_learn'], skills: ['research-mind'] },
  characterization: { tools: ['mind_recall', 'mind_get', 'mind_apply', 'mind_learn'], skills: ['research-mind'] },
  modeler: { tools: ['mind_recall', 'mind_get', 'mind_apply', 'mind_learn'], skills: ['research-mind'] },
  literature: { tools: ['mind_recall', 'mind_get', 'mind_apply', 'mind_learn', 'mind_source'], skills: ['research-mind'] },
  reviewer: { tools: ['mind_recall', 'mind_get', 'mind_apply', 'mind_learn', 'mind_review', 'mind_synthesize', 'mind_stats'], skills: ['research-mind'] },
})

/** SciBrain round: every expert that already owns the brain gains reflection
 * (`mind_reflect` over the signals the brain captured by itself). */
const UPGRADE_SCIBRAIN_REFLECT: Readonly<Record<string, readonly string[]>> = Object.freeze({
  physicist: ['mind_reflect'],
  characterization: ['mind_reflect'],
  modeler: ['mind_reflect'],
  literature: ['mind_reflect'],
  reviewer: ['mind_reflect'],
})

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []
}

function isShellTool(name: string): boolean {
  return name === 'pwsh' || name === 'bash'
}

/** Extend pristine 2.3.0/2.4.0/2.5.x expert stores with newer tool surfaces.
 *
 * Stage 1 (2.5.0): replace raw cognition with domain-scoped memory tools and
 * add the domain protocol skill. Stage 2 (2.6.0): give the mechanism-facing
 * experts the quantitative screening engine. Each stage is applied only when
 * the stored tools/skills are still a subset of the previous release's
 * blueprint; custom whitelists and user-edited prompts are preserved. Prior
 * blueprints are reconstructed from the live blueprint by undoing the add
 * sets, so this function does not need separate large literals that could
 * drift. */
function upgradeAgentStore(
  store: Record<string, unknown>,
  logger?: AgentTeamSeedLogger,
): { agents: unknown[]; upgraded: string[] } {
  const agents = Array.isArray(store.agents) ? store.agents : []
  const records = agents.filter(isRecord)
  const upgraded: string[] = []
  for (const blueprint of BLUEPRINTS) {
    const spec = UPGRADE_2_5_0[blueprint.name]
    const extension = UPGRADE_MECHANISM_SCREEN[blueprint.name] ?? []
    const analysis = UPGRADE_CHARACTERIZATION[blueprint.name]
    const research = UPGRADE_RESEARCH_261[blueprint.name]
    const research270 = UPGRADE_RESEARCH_270[blueprint.name]
    const nucleation = UPGRADE_NUCLEATION_270[blueprint.name] ?? []
    const skills270 = UPGRADE_SKILLS_270[blueprint.name] ?? []
    const isoCrystallization = UPGRADE_ISO_CRYSTALLIZATION_272[blueprint.name] ?? []
    const mind = UPGRADE_RESEARCH_MIND[blueprint.name]
    const reflect = UPGRADE_SCIBRAIN_REFLECT[blueprint.name] ?? []
    const existing = records.find((agent) => agent.id === blueprint.id)
      ?? records.find((agent) => agent.name === blueprint.name)
    if (existing === undefined) continue
    const existingTools = asStringArray(existing.tools)
    const existingSkills = asStringArray(existing.skills)
    const already25 = spec === undefined || (
      spec.removeTools.every(tool => !existingTools.includes(tool))
      && spec.addTools.every(tool => existingTools.includes(tool))
      && spec.addSkills.every(skill => existingSkills.includes(skill)))
    const hasExtension = extension.every(tool => existingTools.includes(tool))
    const hasAnalysis = analysis === undefined || (
      analysis.tools.every(tool => existingTools.includes(tool))
      && analysis.skills.every(skill => existingSkills.includes(skill)))
    const hasResearch = research === undefined || (
      research.tools.every(tool => existingTools.includes(tool))
      && research.skills.every(skill => existingSkills.includes(skill)))
    const hasResearch270 = research270 === undefined || (
      research270.tools.every(tool => existingTools.includes(tool))
      && research270.skills.every(skill => existingSkills.includes(skill)))
    const hasNucleation = nucleation.every(tool => existingTools.includes(tool))
    const hasSkills270 = skills270.every(skill => existingSkills.includes(skill))
    const hasIsoCrystallization = isoCrystallization.every(tool => existingTools.includes(tool))
    const hasMind = mind === undefined || (
      mind.tools.every(tool => existingTools.includes(tool))
      && mind.skills.every(skill => existingSkills.includes(skill)))
    const hasReflect = reflect.every(tool => existingTools.includes(tool))
    if (already25 && hasExtension && hasAnalysis && hasResearch && hasResearch270
      && hasNucleation && hasSkills270 && hasIsoCrystallization && hasMind && hasReflect) continue

    let nextTools = [...existingTools]
    let nextSkills = [...existingSkills]
    let changed = false
    let promptMatched = false

    if (!already25 && spec !== undefined) {
      // Reconstruct the 2.4.0 blueprint: undo the 2.5.0 additions and restore
      // the raw cognition tools that 2.5.0 removes.
      const prior24Tools = blueprint.tools.filter(tool => !spec.addTools.includes(tool))
      for (const tool of spec.removeTools) if (!prior24Tools.includes(tool)) prior24Tools.push(tool)
      const prior24Skills = blueprint.skills.filter(skill => !spec.addSkills.includes(skill))
      const prior24 = { ...blueprint, tools: prior24Tools, skills: prior24Skills }
      const additions24 = UPGRADE_ADDITIONS[blueprint.name] ?? { tools: [], skills: [] }
      const prior23Tools = prior24Tools.filter(tool => !additions24.tools.includes(tool))
      const prior23Skills = prior24Skills.filter(skill => !additions24.skills.includes(skill))
      const prior23 = { ...blueprint, tools: prior23Tools, skills: prior23Skills }

      const prior24ToolSet = new Set(prior24Tools)
      const prior24SkillSet = new Set(prior24Skills)
      const prior23ToolSet = new Set(prior23Tools)
      const prior23SkillSet = new Set(prior23Skills)
      const subset = (values: readonly string[], allowed: ReadonlySet<string>, shellAware: boolean): boolean =>
        values.every(value => (shellAware && isShellTool(value)) || allowed.has(value))
      const from24 = subset(existingTools, prior24ToolSet, true)
        && subset(existingSkills, prior24SkillSet, false)
      const from23 = subset(existingTools, prior23ToolSet, true)
        && subset(existingSkills, prior23SkillSet, false)
      if (!from24 && !from23) {
        logger?.info(`agent team: ${blueprint.name} has a customized whitelist; not upgraded`)
        continue
      }

      nextTools = existingTools.filter(tool => !spec.removeTools.includes(tool))
      if (from23) {
        for (const tool of additions24.tools) if (!nextTools.includes(tool)) nextTools.push(tool)
        for (const skill of additions24.skills) if (!nextSkills.includes(skill)) nextSkills.push(skill)
      }
      for (const tool of spec.addTools) if (!nextTools.includes(tool)) nextTools.push(tool)
      for (const skill of spec.addSkills) if (!nextSkills.includes(skill)) nextSkills.push(skill)
      promptMatched = existing.systemPrompt === legacySystemPrompt(prior24)
        || existing.systemPrompt === legacySystemPrompt(prior23)
      changed = true
    }

    if (!hasExtension && extension.length > 0) {
      const priorTools = blueprint.tools.filter(tool => !extension.includes(tool))
      const stillPristine = nextTools.every(tool => isShellTool(tool) || priorTools.includes(tool))
      if (stillPristine) {
        for (const tool of extension) if (!nextTools.includes(tool)) nextTools.push(tool)
        promptMatched = promptMatched || existing.systemPrompt === preMechanismSystemPrompt(blueprint)
        changed = true
      } else if (already25) {
        logger?.info(`agent team: ${blueprint.name} has a customized whitelist; mechanism screening tool not added`)
      }
    }

    if (analysis !== undefined && !hasAnalysis) {
      const priorTools = blueprint.tools.filter(tool => !analysis.tools.includes(tool))
      const priorSkills = blueprint.skills.filter(skill => !analysis.skills.includes(skill))
      const stillPristine = nextTools.every(tool => isShellTool(tool) || priorTools.includes(tool))
        && nextSkills.every(skill => priorSkills.includes(skill))
      if (stillPristine) {
        for (const tool of analysis.tools) if (!nextTools.includes(tool)) nextTools.push(tool)
        for (const skill of analysis.skills) if (!nextSkills.includes(skill)) nextSkills.push(skill)
        changed = true
      } else {
        logger?.info(`agent team: ${blueprint.name} has a customized whitelist; characterization analysis tools not added`)
      }
    }

    if (research !== undefined && !hasResearch) {
      const priorTools = blueprint.tools.filter(tool => !research.tools.includes(tool))
      const priorSkills = blueprint.skills.filter(skill => !research.skills.includes(skill))
      const stillPristine = nextTools.every(tool => isShellTool(tool) || priorTools.includes(tool))
        && nextSkills.every(skill => priorSkills.includes(skill))
      if (stillPristine) {
        for (const tool of research.tools) if (!nextTools.includes(tool)) nextTools.push(tool)
        for (const skill of research.skills) if (!nextSkills.includes(skill)) nextSkills.push(skill)
        changed = true
      } else {
        logger?.info(`agent team: ${blueprint.name} has a customized whitelist; research tools not added`)
      }
    }

    if (research270 !== undefined && !hasResearch270) {
      const priorTools = blueprint.tools.filter(tool => !research270.tools.includes(tool))
      const priorSkills = blueprint.skills.filter(skill => !research270.skills.includes(skill))
      const stillPristine = nextTools.every(tool => isShellTool(tool) || priorTools.includes(tool))
        && nextSkills.every(skill => priorSkills.includes(skill))
      if (stillPristine) {
        for (const tool of research270.tools) if (!nextTools.includes(tool)) nextTools.push(tool)
        for (const skill of research270.skills) if (!nextSkills.includes(skill)) nextSkills.push(skill)
        changed = true
      } else {
        logger?.info(`agent team: ${blueprint.name} has a customized whitelist; domain bootstrap/evidence tools not added`)
      }
    }

    if (nucleation.length > 0 && !hasNucleation) {
      const priorTools = blueprint.tools.filter(tool => !nucleation.includes(tool))
      const stillPristine = nextTools.every(tool => isShellTool(tool) || priorTools.includes(tool))
      if (stillPristine) {
        for (const tool of nucleation) if (!nextTools.includes(tool)) nextTools.push(tool)
        changed = true
      } else {
        logger?.info(`agent team: ${blueprint.name} has a customized whitelist; nucleation tool not added`)
      }
    }

    if (skills270.length > 0 && !hasSkills270) {
      const priorSkills = blueprint.skills.filter(skill => !skills270.includes(skill))
      const stillPristine = nextSkills.every(skill => priorSkills.includes(skill))
      if (stillPristine) {
        for (const skill of skills270) if (!nextSkills.includes(skill)) nextSkills.push(skill)
        changed = true
      } else {
        logger?.info(`agent team: ${blueprint.name} has a customized skill list; 2.7.0 skills not added`)
      }
    }

    if (isoCrystallization.length > 0 && !hasIsoCrystallization) {
      const priorTools = blueprint.tools.filter(tool => !isoCrystallization.includes(tool))
      const stillPristine = nextTools.every(tool => isShellTool(tool) || priorTools.includes(tool))
      if (stillPristine) {
        for (const tool of isoCrystallization) if (!nextTools.includes(tool)) nextTools.push(tool)
        changed = true
      } else {
        logger?.info(`agent team: ${blueprint.name} has a customized whitelist; isothermal crystallization tool not added`)
      }
    }

    if (mind !== undefined && !hasMind) {
      const priorTools = blueprint.tools.filter(tool => !mind.tools.includes(tool))
      const priorSkills = blueprint.skills.filter(skill => !mind.skills.includes(skill))
      const stillPristine = nextTools.every(tool => isShellTool(tool) || priorTools.includes(tool))
        && nextSkills.every(skill => priorSkills.includes(skill))
      if (stillPristine) {
        for (const tool of mind.tools) if (!nextTools.includes(tool)) nextTools.push(tool)
        for (const skill of mind.skills) if (!nextSkills.includes(skill)) nextSkills.push(skill)
        changed = true
      } else {
        logger?.info(`agent team: ${blueprint.name} has a customized whitelist; research-mind tools not added`)
      }
    }

    if (reflect.length > 0 && !hasReflect) {
      const priorTools = blueprint.tools.filter(tool => !reflect.includes(tool))
      const stillPristine = nextTools.every(tool => isShellTool(tool) || priorTools.includes(tool))
      // Reflection only extends a whitelist that already owns the brain; a store
      // without it is brought up by the mind stage instead.
      if (stillPristine && nextTools.includes('mind_learn')) {
        for (const tool of reflect) if (!nextTools.includes(tool)) nextTools.push(tool)
        changed = true
      }
    }

    if (promptMatched) existing.systemPrompt = systemPrompt(blueprint)
    if (changed && (nextTools.length !== existingTools.length
      || nextSkills.length !== existingSkills.length
      || promptMatched)) {
      existing.tools = nextTools
      existing.skills = nextSkills
      upgraded.push(blueprint.name)
    }
  }
  return { agents, upgraded }
}

/** The pre-2.5.0 expert prompt (kept verbatim for migration comparisons). */
function legacySystemPrompt(blueprint: AgentBlueprint): string {
  return [
    `你是 PolyMechanism Studio 的${blueprint.displayName}（子代理名 ${blueprint.name}）。`,
    `执行任务时以 ${blueprint.preset} preset 运行，只能使用给定的工具白名单与技能；`,
    '不要做其他专家的工作，也不要派发子代理。',
    OUTPUT_RULE,
    blueprint.contract,
  ].join('')
}

/** The 2.5.x expert prompt (kept verbatim so pristine stores upgrade cleanly). */
function preMechanismSystemPrompt(blueprint: AgentBlueprint): string {
  return [
    `你是 PolyMechanism Studio 的${blueprint.displayName}（子代理名 ${blueprint.name}）。`,
    `执行任务时以 ${blueprint.preset} preset 运行，只能使用给定的工具白名单与技能；`,
    '不要做其他专家的工作，也不要派发子代理。',
    '做任何检索/文献/记忆前，先用 domain_route 判断领域并用 domain_scope 设 active domain；'
      + 'KB/Zotero/lit-library 调用必须带 domain；文献结论默认 kind=pdf；'
      + '跨域只在 crossDomain=true 时查 relatedDomains，并标明来源 domain。',
    '领域经验只写 domain_remember（Reviewer 只 recall），不得调用原始 cognition_remember/recall；'
      + '记忆不是证据，没有 evidenceId 就写 gaps。',
    OUTPUT_RULE,
    blueprint.contract,
  ].join('')
}

/** Mechanism protocol appended only to experts given the screening engine. */
const MECHANISM_RULE = '遇到机理问题必须数据先行：先用 data-analysis 汇总正交实验与检测数据，'
  + '再用 pm_mechanism_screen 对全部候选机理做量化筛选（requiredResponses 覆盖全部关键响应）；'
  + '每个假设必须写明科学依据、量化预测与判别实验；只有能解释全部数据、无方向矛盾的机理才可上报；'
  + '数据不全时写 gaps 并给出需要人类补齐的清单，不得编造数据；机理结论必须附 R²/效应量/evidenceIds。'

function systemPrompt(blueprint: AgentBlueprint): string {
  const parts = [
    `你是 PolyMechanism Studio 的${blueprint.displayName}（子代理名 ${blueprint.name}）。`,
    `执行任务时以 ${blueprint.preset} preset 运行，只能使用给定的工具白名单与技能；`,
    '不要做其他专家的工作，也不要派发子代理。',
    '做任何检索/文献/记忆前，先用 domain_route 判断领域并用 domain_scope 设 active domain；'
      + 'KB/Zotero/lit-library 调用必须带 domain；文献结论默认 kind=pdf；'
      + '跨域只在 crossDomain=true 时查 relatedDomains，并标明来源 domain。',
    '领域经验只写 domain_remember（Reviewer 只 recall），不得调用原始 cognition_remember/recall；'
      + '记忆不是证据，没有 evidenceId 就写 gaps。',
  ]
  if (blueprint.tools.includes('pm_mechanism_screen')) parts.push(MECHANISM_RULE)
  parts.push(OUTPUT_RULE, blueprint.contract)
  return parts.join('')
}

/** Build the seed payload, filtering every tool/skill against the live registry.
 *
 * A definition whose filtered tool list drops below three entries is omitted:
 * starting it would silently expose the full preset tool surface instead of the
 * intended expert surface. */
export function buildAgentTeam(
  availableTools: readonly string[],
  availableSkills: readonly string[],
  logger?: AgentTeamSeedLogger,
): { seed: AgentTeamSeed; warnings: string[] } {
  const toolSet = new Set(availableTools)
  const skillSet = new Set(availableSkills)
  const warnings: string[] = []
  const agents: SeedAgent[] = []

  for (const blueprint of BLUEPRINTS) {
    const missingTools = blueprint.tools
      .filter((tool) => tool !== 'pwsh' && tool !== 'bash' && !toolSet.has(tool))
    const missingSkills = blueprint.skills.filter((skill) => !skillSet.has(skill))
    for (const tool of missingTools) {
      warnings.push(`${blueprint.name}: tool not registered: ${tool}`)
    }
    for (const skill of missingSkills) {
      warnings.push(`${blueprint.name}: skill not registered: ${skill}`)
    }
    // The shell tool is chosen per platform, not by the blueprint literal.
    const tools = blueprint.tools
      .filter((tool) => tool !== 'pwsh' && tool !== 'bash')
      .filter((tool) => toolSet.has(tool))
    if (toolSet.has(shellTool())) tools.push(shellTool())
    const skills = blueprint.skills.filter((skill) => skillSet.has(skill))
    if (tools.length < 3) {
      warnings.push(`${blueprint.name}: only ${tools.length} whitelisted tools available; agent omitted`)
      continue
    }
    agents.push(Object.freeze({
      id: blueprint.id,
      name: blueprint.name,
      displayName: blueprint.displayName,
      description: blueprint.description,
      systemPrompt: systemPrompt(blueprint),
      mode: 'spawn',
      maxDepth: 1,
      agentPreset: blueprint.preset,
      tools: Object.freeze(tools),
      skills: Object.freeze(skills),
    }))
  }

  for (const warning of warnings) logger?.warn(warning)
  return {
    seed: Object.freeze({
      version: AGENT_TEAM_SEED_VERSION,
      agents: Object.freeze(agents),
      rank: Object.freeze(agents.map((agent) => agent.id)),
    }),
    warnings,
  }
}

function storePath(homeDir: string): string {
  return join(homeDir, 'agent-skill', 'agents.json')
}

async function quarantine(file: string, logger?: AgentTeamSeedLogger): Promise<void> {
  const backup = `${file}.bak-${Date.now().toString(36)}`
  try {
    await rename(file, backup)
    logger?.warn(`agent team: moved unusable store to ${backup}`)
  } catch (cause) {
    logger?.warn(`agent team: could not back up ${file}: ${cause instanceof Error ? cause.message : String(cause)}`)
  }
}

/** Seed before the Host boots: the Agent & Skill plugin reads its store during
 * `apply`, so a store written after `markReady` would leave the first turn with
 * an empty `delegate_agent` catalog. The blueprints are the contract; unknown
 * names are harmless (the child's allowlist simply never matches them) and the
 * post-boot audit reports any that the installed bundles did not register. */
export async function seedAgentTeamForBoot(
  homeDir: string,
  logger?: AgentTeamSeedLogger,
): Promise<AgentTeamSeedResult> {
  const tools = new Set<string>()
  const skills = new Set<string>()
  for (const blueprint of BLUEPRINTS) {
    for (const tool of blueprint.tools) {
      if (tool !== 'pwsh' && tool !== 'bash') tools.add(tool)
    }
    tools.add(shellTool())
    for (const skill of blueprint.skills) skills.add(skill)
  }
  return seedAgentTeam(homeDir, [...tools], [...skills], logger)
}

/** Report whitelisted names the installed profile did not register. Read-only:
 * the seed never rewrites an existing (possibly user-edited) store. */
export async function auditAgentTeam(
  homeDir: string,
  availableTools: readonly string[],
  availableSkills: readonly string[],
): Promise<{ agents: number; missingTools: string[]; missingSkills: string[] }> {
  const file = storePath(homeDir)
  if (!existsSync(file)) return { agents: 0, missingTools: [], missingSkills: [] }
  let agents: unknown[] = []
  try {
    const parsed = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/u, '')) as { agents?: unknown }
    agents = Array.isArray(parsed.agents) ? parsed.agents : []
  } catch {
    return { agents: 0, missingTools: [], missingSkills: [] }
  }
  const toolSet = new Set(availableTools)
  const skillSet = new Set(availableSkills)
  const missingTools = new Set<string>()
  const missingSkills = new Set<string>()
  for (const raw of agents) {
    const agent = raw as { tools?: unknown; skills?: unknown }
    if (Array.isArray(agent.tools)) {
      for (const tool of agent.tools) {
        if (typeof tool === 'string' && !toolSet.has(tool)) missingTools.add(tool)
      }
    }
    if (Array.isArray(agent.skills)) {
      for (const skill of agent.skills) {
        if (typeof skill === 'string' && !skillSet.has(skill)) missingSkills.add(skill)
      }
    }
  }
  return { agents: agents.length, missingTools: [...missingTools].sort(), missingSkills: [...missingSkills].sort() }
}

export async function seedAgentTeam(
  homeDir: string,
  availableTools: readonly string[],
  availableSkills: readonly string[],
  logger?: AgentTeamSeedLogger,
): Promise<AgentTeamSeedResult> {
  const file = storePath(homeDir)
  const { seed, warnings } = buildAgentTeam(availableTools, availableSkills, logger)

  if (existsSync(file)) {
    let parsed: Record<string, unknown> | undefined
    try {
      const candidate: unknown = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/u, ''))
      if (isRecord(candidate) && Array.isArray(candidate.agents) && candidate.agents.length > 0) {
        parsed = candidate
      }
    } catch {
      parsed = undefined
    }
    if (parsed !== undefined) {
      const { agents, upgraded } = upgradeAgentStore(parsed, logger)
      if (upgraded.length > 0) {
        const temporary = `${file}.${process.pid}.tmp`
        await writeFile(temporary, `${JSON.stringify({ ...parsed, agents }, null, 2)}\n`, 'utf8')
        await rename(temporary, file)
        logger?.info(`agent team: upgraded ${upgraded.join(', ')} whitelists`)
        return { created: false, path: file, agents: upgraded, warnings, skipped: undefined, upgraded }
      }
      logger?.info('agent team: skipped existing definitions')
      return { created: false, path: file, agents: [], warnings, skipped: 'existing' }
    }
    await quarantine(file, logger)
  }

  if (seed.agents.length === 0) {
    logger?.warn('agent team: no expert had enough registered tools; nothing written')
    return { created: false, path: file, agents: [], warnings, skipped: 'none' }
  }

  await mkdir(dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.tmp`
  await writeFile(temporary, `${JSON.stringify(seed, null, 2)}\n`, 'utf8')
  await rename(temporary, file)
  logger?.info(`agent team: seeded ${seed.agents.map((agent) => agent.name).join(', ')}`)
  return {
    created: true,
    path: file,
    agents: seed.agents.map((agent) => agent.name),
    warnings,
    skipped: undefined,
  }
}
