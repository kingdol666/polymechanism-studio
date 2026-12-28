/** Skill synthesis: merge active paradigm/experience/concept units into one
 * playbook and render the SKILL.md that the runtime skill registry serves. */

import type { MindUnit } from './types.ts'

/** Merged playbook fields distilled from a set of composed units. */
export interface SkillComposition {
  readonly steps: readonly string[]
  readonly heuristics: readonly string[]
  readonly pitfalls: readonly string[]
  readonly checks: readonly string[]
}

/** Inputs needed to render one synthesized SKILL.md. */
export interface SkillRenderInput {
  readonly title: string
  readonly slug: string
  readonly summary: string
  readonly whenToUse: string
  readonly composition: SkillComposition
  readonly units: readonly MindUnit[]
  readonly date: string
}

/** Rendered skill: full SKILL.md text and its body (frontmatter stripped). */
export interface RenderedSkill {
  readonly markdown: string
  readonly body: string
}

function dedupeStrings(values: readonly (string | undefined)[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of values) {
    if (raw === undefined) continue
    const value = raw.trim()
    if (value === '') continue
    const key = value.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(value)
  }
  return result
}

/**
 * Merge lists from composed units (in the order given) without duplicates.
 * @param units - composed units in priority order.
 * @returns merged steps/heuristics/pitfalls/checks.
 */
export function mergeSkillComposition(units: readonly MindUnit[]): SkillComposition {
  const steps: string[] = []
  const heuristics: string[] = []
  const pitfalls: string[] = []
  const checks: string[] = []
  for (const unit of units) {
    steps.push(...(unit.steps ?? []))
    heuristics.push(...(unit.heuristics ?? []))
    pitfalls.push(...(unit.pitfalls ?? []))
    checks.push(...(unit.checks ?? []))
    // A single-rule experience or concept contributes its summary as a heuristic/check so
    // nothing learned is silently dropped from the playbook.
    if (unit.type === 'experience') {
      if (unit.category === 'pitfall') pitfalls.push(unit.summary)
      else if (unit.category === 'correction' || unit.category === 'rule') checks.push(unit.summary)
      else heuristics.push(unit.summary)
    } else if (unit.type === 'concept') {
      heuristics.push(unit.summary)
      if (unit.conditions !== undefined) checks.push(...unit.conditions.map(condition => `适用条件：${condition}`))
    }
  }
  return {
    steps: dedupeStrings(steps),
    heuristics: dedupeStrings(heuristics),
    pitfalls: dedupeStrings(pitfalls),
    checks: dedupeStrings(checks),
  }
}

function provenanceLine(unit: MindUnit): string {
  const refs = (unit.sourceRefs ?? []).map(ref => {
    const title = ref.title === undefined || ref.title === '' ? '' : `《${ref.title}》`
    const locator = ref.locator === undefined || ref.locator === '' ? '' : ` (${ref.locator})`
    return `${ref.kind}:${ref.ref}${title}${locator}`
  })
  const source = refs.length > 0 ? ` — 来源：${refs.join('；')}` : ''
  return `- \`${unit.id}\`【${unit.type}】${unit.title}${source}`
}

function numbered(lines: readonly string[]): string {
  return lines.map((line, index) => `${index + 1}. ${line}`).join('\n')
}

function bullets(lines: readonly string[]): string {
  return lines.map(line => `- ${line}`).join('\n')
}

/**
 * Render the SKILL.md text (frontmatter + body) for one synthesized skill.
 * @param input - skill metadata, merged composition, composed units and date.
 * @returns full markdown and body-only text.
 */
export function renderSkillMarkdown(input: SkillRenderInput): RenderedSkill {
  const { title, slug, summary, whenToUse, composition, units, date } = input
  const sections: string[] = []
  sections.push(`# ${title}`)
  sections.push(`> 本技能由 SciBrain（科学大脑）于 ${date} 从 ${units.length} 个知识单元凝练；它是方法建议，不是证据——报告与结论仍须引用证据账本中的 evidenceIds。`)
  sections.push(`## 适用场景\n${whenToUse}`)
  sections.push(composition.steps.length > 0
    ? `## 思维框架（步骤）\n${numbered(composition.steps)}`
    : '## 思维框架（步骤）\n（未显式列步骤：按下列经验与检查清单执行）')
  if (composition.heuristics.length > 0) sections.push(`## 关键经验\n${bullets(composition.heuristics)}`)
  if (composition.pitfalls.length > 0) sections.push(`## 常见陷阱\n${bullets(composition.pitfalls)}`)
  if (composition.checks.length > 0) sections.push(`## 检查清单\n${composition.checks.map(check => `- [ ] ${check}`).join('\n')}`)
  sections.push(`## 来源与溯源\n${units.map(provenanceLine).join('\n')}`)
  const body = sections.join('\n\n')
  const frontmatter = [
    '---',
    `name: ${slug}`,
    `description: ${JSON.stringify(summary)}`,
    `whenToUse: ${JSON.stringify(whenToUse)}`,
    '---',
  ].join('\n')
  return { markdown: `${frontmatter}\n${body}\n`, body }
}

/**
 * Validate and normalize a user-supplied kebab skill slug.
 * @param raw - candidate slug.
 * @returns normalized slug or undefined when invalid.
 */
export function normalizeSlug(raw: string): string | undefined {
  const slug = raw.trim().toLowerCase()
  return /^[a-z0-9][a-z0-9-]{2,47}$/u.test(slug) ? slug : undefined
}
