/** The desktop seeds the five polymer expert subagents exactly once and never
 * overwrites a store the user has edited. */

import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { buildAgentTeam, seedAgentTeam, seedAgentTeamForBoot, auditAgentTeam, type AgentTeamSeedLogger } from '../src/agent-team-seed.ts'

const homes: string[] = []

function home(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agent-seed-'))
  homes.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of homes.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const TOOLS = [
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
  'pm_experiment_plan',
  'pm_gate_check',
  'pm_waxs_analyze',
  'pm_ftir_analyze',
  'pm_saxs_analyze',
  'pm_hermans_analyze',
  'pm_waxs_pro',
  'pm_sim_crystallization',
  'pm_evidence_record',
  'pm_analysis_report',
  'pm_knowledge_propose',
  'pm_sim_md_run',
  'pm_mechanism_screen',
  'pm_saxs_pro',
  'pm_dsc_analyze',
  'pm_isothermal_crystallization_analyze',
  'pm_tga_analyze',
  'pm_dma_analyze',
  'pm_nucleation_analyze',
  'pm_arrhenius_fit',
  'pm_waxs_index',
  'pm_tensile_analyze',
  'pm_rheology_analyze',
  'pm_import_instrument',
  'pm_data_qc',
  'pm_fastpath',
  'pm_literature_read',
  'pm_literature_extract',
  'pm_literature_search',
  'pm_literature_screen',
  'pm_literature_download',
  'pm_literature_browser_download',
  'pm_kb_note',
  'pm_evidence_verify',
  'pm_knowledge_review',
  'kb_ingest',
  'kb_search',
  'kb_rag',
  'kb_stats',
  'lit_find',
  'lit_import',
  'lit_check',
  'lit_search',
  'lit_resolve_oa',
  'lit_sufficiency',
  'lit_harvest_run',
  'zotero_collections',
  'zotero_search',
  'zotero_browse',
  'zotero_item',
  'zotero_fulltext',
  'zotero_annotations',
  'zotero_notes',
  'zotero_download',
  'zotero_export',
  'doc_route',
  'pdf_markdown',
  'pyenv_discover',
  'pyenv_create',
  'pyenv_install',
  'pyenv_uninstall',
  'pyenv_remove',
  'ask_advisor',
  'domain_list',
  'domain_route',
  'domain_scope',
  'domain_remember',
  'domain_recall',
  'domain_bootstrap',
  'mind_recall',
  'mind_reflect',
  'mind_get',
  'mind_apply',
  'mind_learn',
  'mind_source',
  'mind_review',
  'mind_synthesize',
  'mind_stats',
  'cognition_context',
  'cognition_recall',
  'cognition_remember',
  'read',
  'write',
  'grep',
  'pwsh',
  'bash',
  'todo_write',
]

const SKILLS = [
  'polymer-physics',
  'mechanism-discovery',
  'simulation-workflow',
  'waxs-analysis',
  'ftir-analysis',
  'saxs-analysis',
  'waxs-pro-processing',
  'optics-birefringence',
  'experiment-design',
  'literature-review',
  'lit-library',
  'kb-grounded-answer',
  'scientific-review',
  'data-analysis',
  'python-env',
  'doc-routing',
  'domain-routing',
  'dsc-analysis',
  'tensile-analysis',
  'rheology-analysis',
  'instrument-import',
  'fastpath-6curve',
  'thermal-analysis',
  'waxs-indexing',
  'dma-analysis',
  'kinetics-analysis',
  'knowledge-curation',
  'research-mind',
]

function quietLogger(): {
  logger: AgentTeamSeedLogger
  info: string[]
  warn: string[]
} {
  const info: string[] = []
  const warn: string[] = []
  return {
    logger: { info: (message) => info.push(message), warn: (message) => warn.push(message) },
    info,
    warn,
  }
}

function digest(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

describe('buildAgentTeam', () => {
  it('builds five experts with the target presets and bounded tool lists', () => {
    const { seed, warnings } = buildAgentTeam(TOOLS, SKILLS)
    expect(seed.version).toBe(1)
    expect(seed.agents.map((agent) => agent.name)).toEqual([
      'physicist',
      'characterization',
      'modeler',
      'literature',
      'reviewer',
    ])
    expect(seed.rank).toEqual(seed.agents.map((agent) => agent.id))
    expect(warnings).toEqual([])
    for (const agent of seed.agents) {
      expect(agent.mode).toBe('spawn')
      expect(agent.maxDepth).toBe(1)
      expect(agent.tools.length).toBeGreaterThanOrEqual(3)
      expect(agent.tools.length).toBeLessThanOrEqual(47)
      expect(agent.agentPreset).toMatch(/^polymer-/u)
      expect(agent.systemPrompt).toContain('evidenceIds')
    }
    expect(seed.agents.map((agent) => agent.agentPreset)).toEqual([
      'polymer-physicist',
      'polymer-characterization',
      'polymer-modeler',
      'polymer-literature',
      'polymer-reviewer',
    ])
  })

  it('filters unknown tools and drops an expert whose surface would be too small', () => {
    const { seed, warnings } = buildAgentTeam(['read', 'grep'], SKILLS)
    expect(seed.agents).toEqual([])
    expect(warnings.some((warning) => warning.includes('agent omitted'))).toBe(true)
  })

  it('keeps a specialist when at least three whitelisted tools survive', () => {
    const { seed } = buildAgentTeam(
      ['pm_knowledge_review', 'pm_evidence_verify', 'pm_evidence_query'],
      ['scientific-review'],
    )
    expect(seed.agents.map((agent) => agent.name)).toEqual(['reviewer'])
    expect(seed.agents[0]?.skills).toEqual(['scientific-review'])
  })
})

describe('seedAgentTeam', () => {
  it('writes the store on first boot', async () => {
    const dir = home()
    const { logger, info } = quietLogger()
    const result = await seedAgentTeam(dir, TOOLS, SKILLS, logger)
    expect(result.created).toBe(true)
    expect(result.skipped).toBeUndefined()
    expect(result.agents).toEqual(['physicist', 'characterization', 'modeler', 'literature', 'reviewer'])
    const stored = JSON.parse(readFileSync(join(dir, 'agent-skill', 'agents.json'), 'utf8'))
    expect(stored.version).toBe(1)
    expect(stored.agents).toHaveLength(5)
    expect(stored.rank).toHaveLength(5)
    expect(info.some((line) => line.includes('seeded'))).toBe(true)  })

  it('does not overwrite an existing non-empty store', async () => {
    const dir = home()
    await seedAgentTeam(dir, TOOLS, SKILLS)
    const file = join(dir, 'agent-skill', 'agents.json')
    const before = digest(file)
    const beforeMtime = statSync(file).mtimeMs

    const result = await seedAgentTeam(dir, TOOLS, SKILLS)
    expect(result.created).toBe(false)
    expect(result.skipped).toBe('existing')
    expect(digest(file)).toBe(before)
    expect(statSync(file).mtimeMs).toBe(beforeMtime)
  })

  it('preserves a user edit on the next boot', async () => {
    const dir = home()
    await seedAgentTeam(dir, TOOLS, SKILLS)
    const file = join(dir, 'agent-skill', 'agents.json')
    const store = JSON.parse(readFileSync(file, 'utf8'))
    store.agents[0].description = 'my edited physicist'
    writeFileSync(file, JSON.stringify(store, null, 2))

    await seedAgentTeam(dir, TOOLS, SKILLS)
    const after = JSON.parse(readFileSync(file, 'utf8'))
    expect(after.agents[0].description).toBe('my edited physicist')
  })

  it('extends a pristine 2.3.0 store through 2.4.0 into 2.5.0 domain tools', async () => {
    const dir = home()
    await seedAgentTeam(dir, TOOLS, SKILLS)
    const file = join(dir, 'agent-skill', 'agents.json')
    const store = JSON.parse(readFileSync(file, 'utf8'))
    const literature = store.agents.find((agent: { name: string }) => agent.name === 'literature')
    const addedTools = [
      'zotero_collections', 'zotero_search', 'zotero_browse', 'zotero_item', 'zotero_fulltext',
      'zotero_annotations', 'zotero_notes', 'zotero_download', 'zotero_export',
      'lit_search', 'lit_resolve_oa', 'lit_sufficiency', 'lit_harvest_run', 'doc_route', 'pdf_markdown',
      'cognition_remember', 'domain_list', 'domain_route', 'domain_scope', 'domain_remember', 'domain_recall',
    ]
    literature.tools = literature.tools.filter((tool: string) => !addedTools.includes(tool))
    literature.tools.push('cognition_context', 'cognition_recall')
    literature.skills = literature.skills.filter((skill: string) => skill !== 'doc-routing' && skill !== 'domain-routing')
    writeFileSync(file, JSON.stringify(store, null, 2))

    const result = await seedAgentTeam(dir, TOOLS, SKILLS)
    expect(result.upgraded).toContain('literature')
    const after = JSON.parse(readFileSync(file, 'utf8'))
    const upgraded = after.agents.find((agent: { name: string }) => agent.name === 'literature')
    expect(upgraded.tools).toContain('zotero_search')
    expect(upgraded.tools).toContain('lit_search')
    expect(upgraded.tools).toContain('doc_route')
    expect(upgraded.tools).toContain('domain_route')
    expect(upgraded.tools).toContain('domain_remember')
    expect(upgraded.tools).not.toContain('cognition_context')
    expect(upgraded.skills).toContain('doc-routing')
    expect(upgraded.skills).toContain('domain-routing')
  })

  it('migrates a pristine 2.4.0 store to 2.5.0 and removes raw cognition', async () => {
    const dir = home()
    await seedAgentTeam(dir, TOOLS, SKILLS)
    const file = join(dir, 'agent-skill', 'agents.json')
    const store = JSON.parse(readFileSync(file, 'utf8'))
    const literature = store.agents.find((agent: { name: string }) => agent.name === 'literature')
    literature.tools = literature.tools.filter((tool: string) => !tool.startsWith('domain_') && tool !== 'domain_route')
    literature.tools.push('cognition_context', 'cognition_recall', 'cognition_remember')
    literature.skills = literature.skills.filter((skill: string) => skill !== 'domain-routing')
    writeFileSync(file, JSON.stringify(store, null, 2))

    const result = await seedAgentTeam(dir, TOOLS, SKILLS)
    expect(result.upgraded).toContain('literature')
    const after = JSON.parse(readFileSync(file, 'utf8'))
    const upgraded = after.agents.find((agent: { name: string }) => agent.name === 'literature')
    expect(upgraded.tools).toContain('domain_route')
    expect(upgraded.tools).toContain('domain_recall')
    expect(upgraded.tools).not.toContain('cognition_recall')
    expect(upgraded.skills).toContain('domain-routing')
  })

  it('adds domain bootstrap + literature evidence tools to a pristine 2.6.x store', async () => {
    const dir = home()
    await seedAgentTeam(dir, TOOLS, SKILLS)
    const file = join(dir, 'agent-skill', 'agents.json')
    const store = JSON.parse(readFileSync(file, 'utf8'))
    for (const agent of store.agents) {
      if (agent.name === 'reviewer') continue
      agent.tools = agent.tools.filter((tool: string) => tool !== 'domain_bootstrap' && tool !== 'pm_evidence_record')
    }
    writeFileSync(file, JSON.stringify(store, null, 2))

    const result = await seedAgentTeam(dir, TOOLS, SKILLS)
    expect(result.upgraded).toContain('physicist')
    expect(result.upgraded).toContain('literature')
    const after = JSON.parse(readFileSync(file, 'utf8'))
    const physics = after.agents.find((agent: { name: string }) => agent.name === 'physicist')
    const literature = after.agents.find((agent: { name: string }) => agent.name === 'literature')
    expect(physics.tools).toContain('domain_bootstrap')
    expect(literature.tools).toContain('domain_bootstrap')
    expect(literature.tools).toContain('pm_evidence_record')
    const reviewer = after.agents.find((agent: { name: string }) => agent.name === 'reviewer')
    expect(reviewer.tools).not.toContain('domain_bootstrap')
  })

  it('adds the 2.7.0 method skills to a pristine 2.6.x store', async () => {
    const dir = home()
    await seedAgentTeam(dir, TOOLS, SKILLS)
    const file = join(dir, 'agent-skill', 'agents.json')
    const store = JSON.parse(readFileSync(file, 'utf8'))
    for (const agent of store.agents) {
      agent.skills = agent.skills.filter((skill: string) => !['dma-analysis', 'kinetics-analysis', 'knowledge-curation'].includes(skill))
    }
    writeFileSync(file, JSON.stringify(store, null, 2))

    const result = await seedAgentTeam(dir, TOOLS, SKILLS)
    expect(result.upgraded).toContain('physicist')
    const after = JSON.parse(readFileSync(file, 'utf8'))
    const physics = after.agents.find((agent: { name: string }) => agent.name === 'physicist')
    const literature = after.agents.find((agent: { name: string }) => agent.name === 'literature')
    expect(physics.skills).toContain('dma-analysis')
    expect(physics.skills).toContain('kinetics-analysis')
    expect(physics.skills).toContain('knowledge-curation')
    expect(literature.skills).toContain('knowledge-curation')
    const reviewer = after.agents.find((agent: { name: string }) => agent.name === 'reviewer')
    expect(reviewer.skills).not.toContain('knowledge-curation')
  })

  it('does not upgrade a customized whitelist', async () => {
    const dir = home()
    await seedAgentTeam(dir, TOOLS, SKILLS)
    const file = join(dir, 'agent-skill', 'agents.json')
    const store = JSON.parse(readFileSync(file, 'utf8'))
    const reviewer = store.agents.find((agent: { name: string }) => agent.name === 'reviewer')
    reviewer.tools.push('my_custom_tool')
    writeFileSync(file, JSON.stringify(store, null, 2))

    const result = await seedAgentTeam(dir, TOOLS, SKILLS)
    expect(result.upgraded ?? []).not.toContain('reviewer')
    const after = JSON.parse(readFileSync(file, 'utf8'))
    const preserved = after.agents.find((agent: { name: string }) => agent.name === 'reviewer')
    expect(preserved.tools).toContain('my_custom_tool')
  })

  it('adds the mechanism screening tool to a pristine 2.5.x store', async () => {
    const dir = home()
    await seedAgentTeam(dir, TOOLS, SKILLS)
    const file = join(dir, 'agent-skill', 'agents.json')
    const store = JSON.parse(readFileSync(file, 'utf8'))
    for (const name of ['physicist', 'modeler']) {
      const agent = store.agents.find((entry: { name: string }) => entry.name === name)
      agent.tools = agent.tools.filter((tool: string) => tool !== 'pm_mechanism_screen')
    }
    writeFileSync(file, JSON.stringify(store, null, 2))

    const result = await seedAgentTeam(dir, TOOLS, SKILLS)
    expect(result.upgraded).toEqual(expect.arrayContaining(['physicist', 'modeler']))
    const after = JSON.parse(readFileSync(file, 'utf8'))
    for (const name of ['physicist', 'modeler']) {
      const upgraded = after.agents.find((entry: { name: string }) => entry.name === name)
      expect(upgraded.tools).toContain('pm_mechanism_screen')
      expect(upgraded.systemPrompt).toContain('pm_mechanism_screen')
    }
    const literature = after.agents.find((entry: { name: string }) => entry.name === 'literature')
    expect(literature.tools).not.toContain('pm_mechanism_screen')
  })

  it('leaves a customized 2.5.x physicist whitelist without the mechanism tool', async () => {
    const dir = home()
    await seedAgentTeam(dir, TOOLS, SKILLS)
    const file = join(dir, 'agent-skill', 'agents.json')
    const store = JSON.parse(readFileSync(file, 'utf8'))
    const physicist = store.agents.find((agent: { name: string }) => agent.name === 'physicist')
    physicist.tools = physicist.tools.filter((tool: string) => tool !== 'pm_mechanism_screen')
    physicist.tools.push('my_custom_tool')
    writeFileSync(file, JSON.stringify(store, null, 2))

    const result = await seedAgentTeam(dir, TOOLS, SKILLS)
    expect(result.upgraded ?? []).not.toContain('physicist')
    const after = JSON.parse(readFileSync(file, 'utf8'))
    const preserved = after.agents.find((agent: { name: string }) => agent.name === 'physicist')
    expect(preserved.tools).toContain('my_custom_tool')
    expect(preserved.tools).not.toContain('pm_mechanism_screen')
  })

  it('adds the 2.6.1 research tools to a pristine 2.6.0 store', async () => {
    const dir = home()
    await seedAgentTeam(dir, TOOLS, SKILLS)
    const file = join(dir, 'agent-skill', 'agents.json')
    const store = JSON.parse(readFileSync(file, 'utf8'))
    const addedTools = ['pm_tga_analyze', 'pm_dma_analyze', 'pm_arrhenius_fit', 'pm_waxs_index']
    for (const name of ['physicist', 'characterization', 'modeler']) {
      const agent = store.agents.find((entry: { name: string }) => entry.name === name)
      agent.tools = agent.tools.filter((tool: string) => !addedTools.includes(tool))
      agent.skills = agent.skills.filter((skill: string) => skill !== 'thermal-analysis' && skill !== 'waxs-indexing')
    }
    writeFileSync(file, JSON.stringify(store, null, 2))

    const result = await seedAgentTeam(dir, TOOLS, SKILLS)
    expect(result.upgraded).toEqual(expect.arrayContaining(['physicist', 'characterization', 'modeler']))
    const after = JSON.parse(readFileSync(file, 'utf8'))
    for (const name of ['physicist', 'characterization']) {
      const upgraded = after.agents.find((entry: { name: string }) => entry.name === name)
      for (const tool of addedTools) expect(upgraded.tools).toContain(tool)
      expect(upgraded.skills).toContain('thermal-analysis')
      expect(upgraded.skills).toContain('waxs-indexing')
    }
    const modeler = after.agents.find((entry: { name: string }) => entry.name === 'modeler')
    expect(modeler.tools).toContain('pm_arrhenius_fit')
    expect(modeler.tools).toContain('pm_waxs_index')
  })

  it('adds research-mind tools and skill to a pristine pre-mind store', async () => {
    const dir = home()
    await seedAgentTeam(dir, TOOLS, SKILLS)
    const file = join(dir, 'agent-skill', 'agents.json')
    const store = JSON.parse(readFileSync(file, 'utf8'))
    const mindTools = ['mind_recall', 'mind_reflect', 'mind_get', 'mind_apply', 'mind_learn', 'mind_source', 'mind_review', 'mind_synthesize', 'mind_stats']
    for (const agent of store.agents) {
      agent.tools = agent.tools.filter((tool: string) => !mindTools.includes(tool))
      agent.skills = agent.skills.filter((skill: string) => skill !== 'research-mind')
    }
    writeFileSync(file, JSON.stringify(store, null, 2))

    const result = await seedAgentTeam(dir, TOOLS, SKILLS)
    expect(result.upgraded).toEqual(expect.arrayContaining(['physicist', 'characterization', 'modeler', 'literature', 'reviewer']))
    const after = JSON.parse(readFileSync(file, 'utf8'))
    for (const agent of after.agents) {
      expect(agent.tools).toEqual(expect.arrayContaining(['mind_recall', 'mind_reflect', 'mind_get', 'mind_apply', 'mind_learn']))
      expect(agent.skills).toContain('research-mind')
    }
    const reviewer = after.agents.find((agent: { name: string }) => agent.name === 'reviewer')
    expect(reviewer.tools).toEqual(expect.arrayContaining(['mind_review', 'mind_synthesize', 'mind_stats']))
    const literature = after.agents.find((agent: { name: string }) => agent.name === 'literature')
    expect(literature.tools).toContain('mind_source')
  })

  it('adds mind_reflect to every expert of a pre-SciBrain store that already owns the brain', async () => {
    const dir = home()
    await seedAgentTeam(dir, TOOLS, SKILLS)
    const file = join(dir, 'agent-skill', 'agents.json')
    const store = JSON.parse(readFileSync(file, 'utf8'))
    for (const agent of store.agents) agent.tools = agent.tools.filter((tool: string) => tool !== 'mind_reflect')
    writeFileSync(file, JSON.stringify(store, null, 2))

    const result = await seedAgentTeam(dir, TOOLS, SKILLS)
    expect(result.upgraded).toEqual(expect.arrayContaining(['physicist', 'characterization', 'modeler', 'literature', 'reviewer']))
    const after = JSON.parse(readFileSync(file, 'utf8'))
    for (const agent of after.agents) {
      expect(agent.tools.filter((tool: string) => tool === 'mind_reflect')).toHaveLength(1)
      expect(agent.skills).toContain('research-mind')
    }
    // Idempotent: the next boot leaves the upgraded store untouched.
    const again = await seedAgentTeam(dir, TOOLS, SKILLS)
    expect(again.upgraded ?? []).toEqual([])
    expect(again.skipped).toBe('existing')
  })

  it('backs up and rebuilds a corrupt store', async () => {
    const dir = home()
    const file = join(dir, 'agent-skill', 'agents.json')
    const { mkdirSync } = await import('node:fs')
    mkdirSync(join(dir, 'agent-skill'), { recursive: true })
    writeFileSync(file, '{not json')

    const result = await seedAgentTeam(dir, TOOLS, SKILLS)
    expect(result.created).toBe(true)
    const backups = readdirSync(join(dir, 'agent-skill')).filter((name) => name.startsWith('agents.json.bak-'))
    expect(backups).toHaveLength(1)
    expect(JSON.parse(readFileSync(file, 'utf8')).agents).toHaveLength(5)
  })

  it('does not write an empty store when no registry is available', async () => {
    const dir = home()
    const result = await seedAgentTeam(dir, [], [])
    expect(result.created).toBe(false)
    expect(result.skipped).toBe('none')
    expect(readdirSync(dir)).toEqual([])
  })

  it('seeds before boot without waiting for a live registry', async () => {
    const dir = home()
    const result = await seedAgentTeamForBoot(dir)
    expect(result.created).toBe(true)
    const stored = JSON.parse(readFileSync(join(dir, 'agent-skill', 'agents.json'), 'utf8'))
    expect(stored.agents).toHaveLength(5)
    for (const agent of stored.agents) {
      expect(agent.tools).toContain(process.platform === 'win32' ? 'pwsh' : 'bash')
      expect(agent.tools).not.toContain(process.platform === 'win32' ? 'bash' : 'pwsh')
    }
  })

  it('audits missing whitelisted names without rewriting the store', async () => {
    const dir = home()
    await seedAgentTeamForBoot(dir)
    const file = join(dir, 'agent-skill', 'agents.json')
    const before = digest(file)
    const audit = await auditAgentTeam(dir, ['read', 'grep'], ['polymer-physics'])
    expect(audit.agents).toBe(5)
    expect(audit.missingTools).toContain('pm_gate_check')
    expect(audit.missingSkills).toContain('kb-grounded-answer')
    expect(digest(file)).toBe(before)
  })
})
