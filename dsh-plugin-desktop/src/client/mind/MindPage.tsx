/** SciBrain page: browse, edit, review and synthesize the editable knowledge network, and
 * inspect the learning trace the brain captures while experts work. */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { } from '@deepseek-ai/dsh-client-ui-layout/client'
import {
  Brain, Check, Plus, RefreshCw, Save, Sparkles, TriangleAlert, X,
} from 'lucide-react'
import { fillCopy, useMindCopy, type MindCopy, type MindLocaleFace } from './copy.ts'
import {
  createUnit, fetchEpisode, fetchEpisodes, fetchGraph, fetchOverview, fetchUnit, fetchUnits, MindApiError, reviewUnit, synthesizeSkill,
  updateUnit, type EpisodeResponse, type GraphResponse, type MindCategory, type MindEpisodeSummary, type MindSignal, type MindSignalKind,
  type MindStatus, type MindType, type MindUnitFull,
  type MindUnitSummary, type OverviewResponse, type UnitDetailResponse, type UnitDraftPayload, type UnitPatchPayload,
} from './data.ts'

/** Face injected by the desktop client registration. */
export interface MindPageInjected {
  readonly locale: MindLocaleFace
}

/** Composed props for the keyed `main` slot. */
export type MindPageProps = PropsRuntime<'main'> & InjectFace<MindPageInjected>

type TabId = 'units' | 'trace' | 'review' | 'skills' | 'structure'
type Notice = { readonly tone: 'ok' | 'error'; readonly text: string }

interface UnitFormState {
  readonly title: string
  readonly summary: string
  readonly whenToUse: string
  readonly category: MindCategory
  readonly confidence: string
  readonly tags: string
  readonly domains: string
  readonly scope: string
  readonly steps: string
  readonly heuristics: string
  readonly pitfalls: string
  readonly checks: string
  readonly conditions: string
  readonly body: string
}

const EMPTY_FORM: UnitFormState = {
  title: '', summary: '', whenToUse: '', category: 'heuristic', confidence: '0.5', tags: '', domains: '', scope: 'global',
  steps: '', heuristics: '', pitfalls: '', checks: '', conditions: '', body: '',
}

const SYNTHESIZABLE: readonly MindType[] = ['paradigm', 'experience', 'concept']
const TYPE_FILTERS: readonly (MindType | '')[] = ['', 'paradigm', 'experience', 'concept', 'skill', 'source']
const STATUS_FILTERS: readonly (MindStatus | '')[] = ['', 'candidate', 'active', 'rejected', 'deprecated']
const CREATE_TYPES: readonly MindType[] = ['paradigm', 'experience', 'concept']
const CATEGORIES: readonly MindCategory[] = ['heuristic', 'pitfall', 'correction', 'rule']

function splitLines(text: string): string[] {
  return text.split(/\r?\n/u).map(line => line.trim()).filter(line => line !== '')
}

function splitList(text: string): string[] {
  return text.split(/[,，、;；\n]/u).map(item => item.trim()).filter(item => item !== '')
}

function parseConfidence(raw: string): number | undefined {
  const value = Number(raw)
  if (raw.trim() === '' || !Number.isFinite(value)) return undefined
  return Math.max(0, Math.min(1, value))
}

function formFromUnit(unit: MindUnitFull): UnitFormState {
  return {
    title: unit.title,
    summary: unit.summary,
    whenToUse: unit.whenToUse ?? '',
    category: unit.category ?? 'heuristic',
    confidence: String(unit.confidence),
    tags: unit.tags.join(', '),
    domains: unit.domains.join(', '),
    scope: unit.scope,
    steps: (unit.steps ?? []).join('\n'),
    heuristics: (unit.heuristics ?? []).join('\n'),
    pitfalls: (unit.pitfalls ?? []).join('\n'),
    checks: (unit.checks ?? []).join('\n'),
    conditions: (unit.conditions ?? []).join('\n'),
    body: unit.body,
  }
}

function draftFromForm(type: MindType, form: UnitFormState): UnitDraftPayload {
  const confidence = parseConfidence(form.confidence)
  const tags = splitList(form.tags)
  const domains = splitList(form.domains)
  const steps = splitLines(form.steps)
  const heuristics = splitLines(form.heuristics)
  const pitfalls = splitLines(form.pitfalls)
  const checks = splitLines(form.checks)
  const conditions = splitLines(form.conditions)
  return {
    type,
    title: form.title.trim(),
    summary: form.summary.trim(),
    ...(confidence === undefined ? {} : { confidence }),
    ...(tags.length === 0 ? {} : { tags }),
    ...(domains.length === 0 ? {} : { domains }),
    ...(form.scope.trim() === '' ? {} : { scope: form.scope.trim() }),
    ...(form.whenToUse.trim() === '' ? {} : { whenToUse: form.whenToUse.trim() }),
    ...(type === 'experience' ? { category: form.category } : {}),
    ...(steps.length === 0 ? {} : { steps }),
    ...(heuristics.length === 0 ? {} : { heuristics }),
    ...(pitfalls.length === 0 ? {} : { pitfalls }),
    ...(checks.length === 0 ? {} : { checks }),
    ...(type === 'concept' && conditions.length > 0 ? { conditions } : {}),
    body: form.body,
  }
}

function patchFromForm(unit: MindUnitFull, form: UnitFormState): UnitPatchPayload {
  const confidence = parseConfidence(form.confidence)
  return {
    title: form.title.trim(),
    summary: form.summary.trim(),
    ...(confidence === undefined ? {} : { confidence }),
    tags: splitList(form.tags),
    domains: splitList(form.domains),
    scope: form.scope.trim() === '' ? 'global' : form.scope.trim(),
    whenToUse: form.whenToUse.trim(),
    ...(unit.type === 'experience' ? { category: form.category } : {}),
    steps: splitLines(form.steps),
    heuristics: splitLines(form.heuristics),
    pitfalls: splitLines(form.pitfalls),
    checks: splitLines(form.checks),
    ...(unit.type === 'concept' ? { conditions: splitLines(form.conditions) } : {}),
    body: form.body,
  }
}

function typeLabel(copy: MindCopy, type: MindType): string {
  switch (type) {
    case 'source': return copy.typeSource
    case 'paradigm': return copy.typeParadigm
    case 'experience': return copy.typeExperience
    case 'concept': return copy.typeConcept
    default: return copy.typeSkill
  }
}

function statusLabel(copy: MindCopy, status: MindStatus): string {
  switch (status) {
    case 'candidate': return copy.statusCandidate
    case 'active': return copy.statusActive
    case 'rejected': return copy.statusRejected
    default: return copy.statusDeprecated
  }
}

function categoryLabel(copy: MindCopy, category: MindCategory): string {
  switch (category) {
    case 'heuristic': return copy.categoryHeuristic
    case 'pitfall': return copy.categoryPitfall
    case 'correction': return copy.categoryCorrection
    default: return copy.categoryRule
  }
}

function kindLabel(copy: MindCopy, kind: MindSignalKind): string {
  switch (kind) {
    case 'task': return copy.kindTask
    case 'tool-error': return copy.kindToolError
    case 'tool-correction': return copy.kindToolCorrection
    case 'permission-denied': return copy.kindPermissionDenied
    case 'gate-blocked': return copy.kindGateBlocked
    case 'hypothesis-settled': return copy.kindHypothesisSettled
    case 'gate-verdict': return copy.kindGateVerdict
    case 'qc-flag': return copy.kindQcFlag
    case 'experience-harmful': return copy.kindExperienceHarmful
    default: return copy.kindUserCorrectionCue
  }
}

/** Scalar argument view of a captured tool call, rendered as `key=value` chips. */
function formatArgs(args: Readonly<Record<string, string | number | boolean>> | undefined): string {
  return Object.entries(args ?? {}).map(([key, value]) => `${key}=${String(value)}`).join('  ')
}

/** Short timestamp for trace rows. */
function stamp(time: string): string {
  return time.length >= 16 ? time.slice(5, 16).replace('T', ' ') : time
}

function apiErrorText(cause: unknown, fallback: string): string {
  if (cause instanceof MindApiError) {
    return cause.hint === undefined ? cause.message : `${cause.message} · ${cause.hint}`
  }
  return cause instanceof Error ? cause.message : fallback
}

function Badges({ copy, unit }: { readonly copy: MindCopy; readonly unit: Pick<MindUnitSummary, 'type' | 'status' | 'category'> }) {
  return (
    <>
      <span className="pm-mind-badge" data-type={unit.type}>{typeLabel(copy, unit.type)}</span>
      <span className="pm-mind-badge" data-status={unit.status}>{statusLabel(copy, unit.status)}</span>
      {unit.category !== undefined ? <span className="pm-mind-badge">{categoryLabel(copy, unit.category)}</span> : null}
    </>
  )
}

function FormField({ label, span2 = false, children }: { readonly label: string; readonly span2?: boolean; readonly children: ReactNode }) {
  return (
    <label className={`pm-mind-field${span2 ? ' pm-mind-span2' : ''}`}>
      <span className="pm-mind-fieldlabel">{label}</span>
      {children}
    </label>
  )
}

function UnitForm({ copy, form, type, onChange }: {
  readonly copy: MindCopy
  readonly form: UnitFormState
  readonly type: MindType
  readonly onChange: (next: UnitFormState) => void
}) {
  const set = <K extends keyof UnitFormState>(key: K, value: UnitFormState[K]): void => { onChange({ ...form, [key]: value }) }
  return (
    <div className="pm-mind-formgrid">
      <FormField label={copy.fieldTitle} span2>
        <input className="pm-mind-input" value={form.title} placeholder={copy.editTitlePlaceholder} onChange={event => { set('title', event.target.value) }} />
      </FormField>
      <FormField label={copy.fieldSummary} span2>
        <textarea className="pm-mind-textarea" value={form.summary} placeholder={copy.editSummaryPlaceholder} onChange={event => { set('summary', event.target.value) }} />
      </FormField>
      <FormField label={copy.sectionWhenToUse} span2>
        <input className="pm-mind-input" value={form.whenToUse} placeholder={copy.editWhenToUsePlaceholder} onChange={event => { set('whenToUse', event.target.value) }} />
      </FormField>
      {type === 'experience' ? (
        <FormField label={copy.sectionCategory}>
          <select className="pm-mind-select" value={form.category} onChange={event => { set('category', event.target.value as MindCategory) }}>
            {CATEGORIES.map(category => <option key={category} value={category}>{categoryLabel(copy, category)}</option>)}
          </select>
        </FormField>
      ) : null}
      <FormField label={copy.editConfidence}>
        <input className="pm-mind-input" type="number" min="0" max="1" step="0.05" value={form.confidence} onChange={event => { set('confidence', event.target.value) }} />
      </FormField>
      <FormField label={copy.sectionTags}>
        <input className="pm-mind-input" value={form.tags} placeholder={copy.editTagsPlaceholder} onChange={event => { set('tags', event.target.value) }} />
      </FormField>
      <FormField label={copy.sectionDomains}>
        <input className="pm-mind-input" value={form.domains} placeholder={copy.editDomainsPlaceholder} onChange={event => { set('domains', event.target.value) }} />
      </FormField>
      <FormField label={copy.sectionScope}>
        <input className="pm-mind-input" value={form.scope} placeholder={copy.editScopePlaceholder} onChange={event => { set('scope', event.target.value) }} />
      </FormField>
      <FormField label={copy.sectionSteps}>
        <textarea className="pm-mind-textarea" value={form.steps} placeholder={copy.editStepsPlaceholder} onChange={event => { set('steps', event.target.value) }} />
      </FormField>
      <FormField label={copy.sectionHeuristics}>
        <textarea className="pm-mind-textarea" value={form.heuristics} placeholder={copy.editHeuristicsPlaceholder} onChange={event => { set('heuristics', event.target.value) }} />
      </FormField>
      <FormField label={copy.sectionPitfalls}>
        <textarea className="pm-mind-textarea" value={form.pitfalls} placeholder={copy.editPitfallsPlaceholder} onChange={event => { set('pitfalls', event.target.value) }} />
      </FormField>
      <FormField label={copy.sectionChecks}>
        <textarea className="pm-mind-textarea" value={form.checks} placeholder={copy.editChecksPlaceholder} onChange={event => { set('checks', event.target.value) }} />
      </FormField>
      {type === 'concept' ? (
        <FormField label={copy.sectionConditions}>
          <textarea className="pm-mind-textarea" value={form.conditions} placeholder={copy.editConditionsPlaceholder} onChange={event => { set('conditions', event.target.value) }} />
        </FormField>
      ) : null}
      <FormField label={copy.sectionBody} span2>
        <textarea className="pm-mind-textarea" value={form.body} placeholder={copy.editBodyPlaceholder} onChange={event => { set('body', event.target.value) }} />
      </FormField>
    </div>
  )
}

function ListBlock({ label, items, ordered = false, checks = false }: {
  readonly label: string
  readonly items: readonly string[] | undefined
  readonly ordered?: boolean
  readonly checks?: boolean
}) {
  if (items === undefined || items.length === 0) return null
  return (
    <div className="pm-mind-field">
      <span className="pm-mind-fieldlabel">{label}</span>
      {ordered
        ? <ol className="pm-mind-ordered">{items.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}</ol>
        : <ul className="pm-mind-ordered">{items.map((item, index) => <li key={`${index}-${item}`}>{checks ? `☐ ${item}` : item}</li>)}</ul>}
    </div>
  )
}

/** SciBrain main page. */
export function MindPage({ locale }: MindPageProps) {
  const copy = useMindCopy(locale)
  const [overview, setOverview] = useState<OverviewResponse | null>(null)
  const [overviewLoading, setOverviewLoading] = useState(true)
  const [tab, setTab] = useState<TabId>('units')
  const [units, setUnits] = useState<readonly MindUnitSummary[]>([])
  const [unitsLoading, setUnitsLoading] = useState(false)
  const [query, setQuery] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<UnitDetailResponse | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [episodes, setEpisodes] = useState<readonly MindEpisodeSummary[]>([])
  const [episodesLoading, setEpisodesLoading] = useState(false)
  const [episodeId, setEpisodeId] = useState<string | null>(null)
  const [episode, setEpisode] = useState<EpisodeResponse | null>(null)
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState<UnitFormState>(EMPTY_FORM)
  const [reviewNote, setReviewNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [conflict, setConflict] = useState(false)
  const [activeUnits, setActiveUnits] = useState<readonly MindUnitSummary[]>([])
  const [graph, setGraph] = useState<GraphResponse | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [createType, setCreateType] = useState<MindType>('paradigm')
  const [createForm, setCreateForm] = useState<UnitFormState>(EMPTY_FORM)
  const [createError, setCreateError] = useState<string | null>(null)
  const [synthOpen, setSynthOpen] = useState(false)
  const [synthTitle, setSynthTitle] = useState('')
  const [synthSlug, setSynthSlug] = useState('')
  const [synthSummary, setSynthSummary] = useState('')
  const [synthWhen, setSynthWhen] = useState('')
  const [synthTags, setSynthTags] = useState('')
  const [synthIds, setSynthIds] = useState<readonly string[]>([])
  const [synthError, setSynthError] = useState<string | null>(null)
  const unitsToken = useRef(0)
  const detailToken = useRef(0)
  const episodeToken = useRef(0)

  const showError = useCallback((cause: unknown, fallback: string) => {
    setNotice({ tone: 'error', text: apiErrorText(cause, fallback) === fallback ? fallback : `${fallback}: ${apiErrorText(cause, fallback)}` })
  }, [])

  const loadOverview = useCallback(async () => {
    try {
      const response = await fetchOverview()
      setOverview(response)
    } catch (cause) {
      showError(cause, copy.errorGeneric)
    } finally {
      setOverviewLoading(false)
    }
  }, [showError, copy.errorGeneric])

  const loadUnits = useCallback(async () => {
    unitsToken.current += 1
    const token = unitsToken.current
    setUnitsLoading(true)
    try {
      const response = await fetchUnits({ q: query, type: typeFilter, status: statusFilter })
      if (token !== unitsToken.current) return
      setUnits(response.units)
    } catch (cause) {
      if (token === unitsToken.current) showError(cause, copy.errorGeneric)
    } finally {
      if (token === unitsToken.current) setUnitsLoading(false)
    }
  }, [query, typeFilter, statusFilter, showError, copy.errorGeneric])

  const loadDetail = useCallback(async (id: string) => {
    detailToken.current += 1
    const token = detailToken.current
    setDetailLoading(true)
    try {
      const response = await fetchUnit(id)
      if (token !== detailToken.current) return
      setDetail(response)
      setEditing(false)
      setReviewNote('')
      setConflict(false)
    } catch (cause) {
      if (token !== detailToken.current) return
      setDetail(null)
      showError(cause, copy.errorLoadUnit)
    } finally {
      if (token === detailToken.current) setDetailLoading(false)
    }
  }, [showError, copy.errorLoadUnit])

  const loadStructure = useCallback(async () => {
    try {
      const [active, graphResponse] = await Promise.all([fetchUnits({ status: 'active' }), fetchGraph()])
      setActiveUnits(active.units.filter(unit => SYNTHESIZABLE.includes(unit.type)))
      setGraph(graphResponse)
    } catch (cause) {
      showError(cause, copy.errorGeneric)
    }
  }, [showError, copy.errorGeneric])

  const loadEpisodes = useCallback(async () => {
    setEpisodesLoading(true)
    try {
      const response = await fetchEpisodes()
      setEpisodes(response.episodes)
      setEpisodeId(current => (current !== null && response.episodes.some(item => item.sessionId === current) ? current : (response.episodes[0]?.sessionId ?? null)))
    } catch (cause) {
      showError(cause, copy.errorGeneric)
    } finally {
      setEpisodesLoading(false)
    }
  }, [showError, copy.errorGeneric])

  const loadEpisode = useCallback(async (sessionId: string) => {
    episodeToken.current += 1
    const token = episodeToken.current
    try {
      const response = await fetchEpisode(sessionId)
      if (token !== episodeToken.current) return
      setEpisode(response)
    } catch (cause) {
      if (token !== episodeToken.current) return
      setEpisode(null)
      showError(cause, copy.errorGeneric)
    }
  }, [showError, copy.errorGeneric])

  useEffect(() => { void loadOverview() }, [loadOverview])
  useEffect(() => { if (tab === 'units') void loadUnits() }, [tab, loadUnits])
  useEffect(() => { if (selectedId !== null) void loadDetail(selectedId) }, [selectedId, loadDetail])
  useEffect(() => { if (tab === 'structure') void loadStructure() }, [tab, loadStructure])
  useEffect(() => { if (tab === 'trace') void loadEpisodes() }, [tab, loadEpisodes])
  useEffect(() => { if (tab === 'trace' && episodeId !== null) void loadEpisode(episodeId) }, [tab, episodeId, loadEpisode])

  useEffect(() => {
    if (!createOpen && !synthOpen) return
    const onKey = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setCreateOpen(false)
        setSynthOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey) }
  }, [createOpen, synthOpen])

  const unreflected = overview?.learning?.unreflected ?? 0
  const tabs = useMemo(() => ([
    { id: 'units' as const, label: copy.tabsAll },
    { id: 'trace' as const, label: `${copy.tabsTrace}${unreflected > 0 ? ` · ${String(unreflected)}` : ''}` },
    { id: 'review' as const, label: `${copy.tabsReview}${overview !== null && overview.reviewQueue.length > 0 ? ` · ${String(overview.reviewQueue.length)}` : ''}` },
    { id: 'skills' as const, label: copy.tabsSkills },
    { id: 'structure' as const, label: copy.tabsStructure },
  ]), [copy, overview, unreflected])

  const counts = overview?.stats.counts
  const countOf = (type: MindType, status: MindStatus): number => counts?.[type]?.[status] ?? 0

  const selectUnit = (id: string): void => {
    setTab('units')
    setSelectedId(id)
    setEditing(false)
    setNotice(null)
    setConflict(false)
  }

  const refreshEverything = async (): Promise<void> => {
    await loadOverview()
    if (tab === 'units') await loadUnits()
    if (tab === 'structure') await loadStructure()
    if (tab === 'trace') await loadEpisodes()
    if (selectedId !== null) await loadDetail(selectedId)
  }

  const startEdit = (): void => {
    if (detail === null) return
    setForm(formFromUnit(detail.unit))
    setEditing(true)
    setConflict(false)
    setNotice(null)
  }

  const saveEdit = async (): Promise<void> => {
    if (detail === null) return
    if (form.title.trim() === '' || form.summary.trim() === '') {
      setNotice({ tone: 'error', text: copy.titleSummaryRequired })
      return
    }
    setBusy(true)
    setNotice(null)
    setConflict(false)
    try {
      const response = await updateUnit(detail.unit.id, detail.rev, patchFromForm(detail.unit, form))
      setEditing(false)
      setNotice({ tone: 'ok', text: response.refreshedSkills.length > 0 ? `${copy.savedOk} · ${copy.skillPublished}` : copy.savedOk })
      await loadOverview()
      if (tab === 'units') await loadUnits()
      if (tab === 'structure') await loadStructure()
      await loadDetail(detail.unit.id)
    } catch (cause) {
      if (cause instanceof MindApiError && cause.code === 'REVISION_CONFLICT') {
        setConflict(true)
        setNotice({ tone: 'error', text: copy.conflictMessage })
      } else {
        showError(cause, copy.errorSave)
      }
    } finally {
      setBusy(false)
    }
  }

  const doReview = async (action: 'approve' | 'reject' | 'deprecate' | 'reopen'): Promise<void> => {
    if (detail === null) return
    const note = reviewNote.trim()
    if ((action === 'reject' || action === 'deprecate') && note === '') {
      setNotice({ tone: 'error', text: copy.reviewNoteRequired })
      return
    }
    setBusy(true)
    setNotice(null)
    try {
      const response = await reviewUnit(detail.unit.id, action, note === '' ? undefined : note)
      setReviewNote('')
      const base = action === 'approve' ? copy.noteApprove : action === 'reject' ? copy.noteReject : action === 'deprecate' ? copy.noteDeprecate : copy.noteReopen
      const suffix = response.published !== undefined ? ` · ${copy.synthSuccessPublished}` : ''
      setNotice({ tone: 'ok', text: `${base}${suffix}` })
      await loadOverview()
      if (tab === 'units') await loadUnits()
      if (tab === 'structure') await loadStructure()
      await loadDetail(detail.unit.id)
    } catch (cause) {
      showError(cause, copy.errorReview)
    } finally {
      setBusy(false)
    }
  }

  const openCreate = (): void => {
    setCreateType('paradigm')
    setCreateForm(EMPTY_FORM)
    setCreateError(null)
    setCreateOpen(true)
  }

  const submitCreate = async (): Promise<void> => {
    if (createForm.title.trim() === '' || createForm.summary.trim() === '') {
      setCreateError(copy.titleSummaryRequired)
      return
    }
    setBusy(true)
    setCreateError(null)
    try {
      const response = await createUnit(draftFromForm(createType, createForm))
      setCreateOpen(false)
      setNotice({ tone: 'ok', text: copy.createdOk })
      setTab('units')
      setSelectedId(response.unit.id)
      await loadOverview()
      await loadUnits()
    } catch (cause) {
      setCreateError(apiErrorText(cause, copy.errorCreate))
    } finally {
      setBusy(false)
    }
  }

  const openSynth = async (preselect?: readonly string[]): Promise<void> => {
    setSynthError(null)
    setSynthTitle('')
    setSynthSlug('')
    setSynthSummary('')
    setSynthWhen(detail?.unit.whenToUse ?? '')
    setSynthTags('')
    setSynthIds(preselect ?? [])
    try {
      const active = await fetchUnits({ status: 'active' })
      setActiveUnits(active.units.filter(unit => SYNTHESIZABLE.includes(unit.type)))
    } catch {
      // The modal still opens; an empty pick list explains the state.
    }
    setSynthOpen(true)
  }

  const toggleSynthId = (id: string): void => {
    setSynthIds(previous => (previous.includes(id) ? previous.filter(item => item !== id) : [...previous, id]))
  }

  const submitSynth = async (autoApprove: boolean): Promise<void> => {
    if (synthTitle.trim() === '') {
      setSynthError(copy.synthTitleRequired)
      return
    }
    if (synthIds.length === 0) {
      setSynthError(copy.selectUnitsRequired)
      return
    }
    setBusy(true)
    setSynthError(null)
    try {
      const tags = splitList(synthTags)
      const response = await synthesizeSkill({
        title: synthTitle.trim(),
        ...(synthSlug.trim() === '' ? {} : { slug: synthSlug.trim() }),
        ...(synthSummary.trim() === '' ? {} : { summary: synthSummary.trim() }),
        ...(synthWhen.trim() === '' ? {} : { whenToUse: synthWhen.trim() }),
        unitIds: synthIds,
        ...(tags.length === 0 ? {} : { tags }),
        autoApprove,
      })
      setSynthOpen(false)
      const message = autoApprove
        ? `${copy.synthSuccessPublished}${response.published === undefined ? '' : ` · ${fillCopy(copy.synthPublishedPath, { path: response.published.path })}`}`
        : copy.synthSuccessDraft
      setNotice({ tone: 'ok', text: message })
      await loadOverview()
      if (tab === 'structure') await loadStructure()
      setTab('units')
      setSelectedId(response.skill.id)
      await loadUnits()
    } catch (cause) {
      setSynthError(apiErrorText(cause, copy.errorSynth))
    } finally {
      setBusy(false)
    }
  }

  const renderDetail = (): ReactNode => {
    if (detailLoading) return <p className="pm-mind-semantics">{copy.loading}</p>
    if (detail === null) {
      return (
        <div className="pm-mind-empty">
          <strong>{copy.emptyDetail}</strong>
          <button type="button" className="pm-mind-button" onClick={openCreate}><Plus size={15} aria-hidden="true" />{copy.newUnit}</button>
        </div>
      )
    }
    const unit = detail.unit
    const needsNote = unit.status === 'candidate' || unit.status === 'active'
    return (
      <>
        <div className="pm-mind-detailhead">
          <div>
            <div className="pm-mind-rowmeta"><Badges copy={copy} unit={unit} /><span className="pm-mind-chip">{unit.id}</span>{unit.slug === undefined ? null : <span className="pm-mind-chip">{unit.slug}</span>}</div>
            <h2 className="pm-mind-detailtitle">{unit.title}</h2>
          </div>
          <div className="pm-mind-detailactions">
            {editing
              ? (
                <>
                  <button type="button" className="pm-mind-button" data-kind="primary" disabled={busy} onClick={() => { void saveEdit() }}><Save size={15} aria-hidden="true" />{busy ? copy.saving : copy.actionSave}</button>
                  <button type="button" className="pm-mind-button" disabled={busy} onClick={() => { setEditing(false); setConflict(false) }}>{copy.cancel}</button>
                </>
              )
              : (
                <>
                  <button type="button" className="pm-mind-button" onClick={startEdit}>{copy.edit}</button>
                  {SYNTHESIZABLE.includes(unit.type) ? (
                    <button type="button" className="pm-mind-button" data-kind="primary" onClick={() => { void openSynth(unit.status === 'active' ? [unit.id] : []) }}><Sparkles size={15} aria-hidden="true" />{copy.actionSynthesize}</button>
                  ) : null}
                </>
              )}
          </div>
        </div>
        <p className="pm-mind-semantics">{copy.detailSemantics}</p>
        {unit.status === 'candidate' ? <p className="pm-mind-semantics">{copy.candidateHint}</p> : null}
        {conflict
          ? (
            <div className="pm-mind-banner" data-tone="error">
              <span>{copy.conflictMessage}</span>
              <button type="button" className="pm-mind-button" onClick={() => { void loadDetail(unit.id) }}>{copy.actionReload}</button>
            </div>
          )
          : null}
        {editing
          ? (
            <>
              <UnitForm copy={copy} form={form} type={unit.type} onChange={setForm} />
              <div className="pm-mind-detailactions">
                <button type="button" className="pm-mind-button" data-kind="primary" disabled={busy} onClick={() => { void saveEdit() }}><Save size={15} aria-hidden="true" />{busy ? copy.saving : copy.actionSave}</button>
                <button type="button" className="pm-mind-button" disabled={busy} onClick={() => { setEditing(false); setConflict(false) }}>{copy.cancel}</button>
              </div>
            </>
          )
          : (
            <>
              <div className="pm-mind-field">
                <span className="pm-mind-fieldlabel">{copy.sectionSummary}</span>
                <div className="pm-mind-fieldvalue">{unit.summary}</div>
              </div>
              {unit.whenToUse !== undefined && unit.whenToUse !== '' ? (
                <div className="pm-mind-field">
                  <span className="pm-mind-fieldlabel">{copy.sectionWhenToUse}</span>
                  <div className="pm-mind-fieldvalue" data-muted>{unit.whenToUse}</div>
                </div>
              ) : null}
              <ListBlock label={copy.sectionSteps} items={unit.steps} ordered />
              <ListBlock label={copy.sectionHeuristics} items={unit.heuristics} />
              <ListBlock label={copy.sectionPitfalls} items={unit.pitfalls} />
              <ListBlock label={copy.sectionChecks} items={unit.checks} checks />
              <ListBlock label={copy.sectionConditions} items={unit.conditions} />
              <ListBlock label={copy.sectionKeyPoints} items={unit.keyPoints} />
              {unit.tags.length > 0 ? (
                <div className="pm-mind-field">
                  <span className="pm-mind-fieldlabel">{copy.sectionTags}</span>
                  <div className="pm-mind-chips">{unit.tags.map(tag => <span key={tag} className="pm-mind-chip">{tag}</span>)}</div>
                </div>
              ) : null}
              <div className="pm-mind-formgrid">
                <div className="pm-mind-field"><span className="pm-mind-fieldlabel">{copy.sectionScope}</span><div className="pm-mind-fieldvalue">{unit.scope}</div></div>
                <div className="pm-mind-field"><span className="pm-mind-fieldlabel">{copy.sectionConfidence}</span><div className="pm-mind-fieldvalue">{unit.confidence.toFixed(2)}</div></div>
                <div className="pm-mind-field"><span className="pm-mind-fieldlabel">{copy.sectionAuthor}</span><div className="pm-mind-fieldvalue">{unit.author}</div></div>
                <div className="pm-mind-field"><span className="pm-mind-fieldlabel">{copy.sectionUpdatedAt}</span><div className="pm-mind-fieldvalue">{unit.updatedAt.slice(0, 19).replace('T', ' ')}</div></div>
              </div>
              {unit.domains.length > 0 ? (
                <div className="pm-mind-field">
                  <span className="pm-mind-fieldlabel">{copy.sectionDomains}</span>
                  <div className="pm-mind-chips">{unit.domains.map(domain => <span key={domain} className="pm-mind-chip">{domain}</span>)}</div>
                </div>
              ) : null}
              <div className="pm-mind-field">
                <span className="pm-mind-fieldlabel">{copy.sectionUsage}</span>
                <div className="pm-mind-fieldvalue" data-muted>{fillCopy(copy.usageLine, { applied: detail.usage.applied, helped: detail.usage.helped, harmful: detail.usage.harmful })}</div>
              </div>
              {unit.review !== undefined ? (
                <div className="pm-mind-field">
                  <span className="pm-mind-fieldlabel">{copy.sectionReview}</span>
                  <div className="pm-mind-fieldvalue" data-muted>{`${unit.review.action} · ${unit.review.by} · ${unit.review.at.slice(0, 19).replace('T', ' ')}${unit.review.note === undefined ? '' : ` · ${unit.review.note}`}`}</div>
                </div>
              ) : null}
              {detail.neighbors.length > 0 ? (
                <div className="pm-mind-field">
                  <span className="pm-mind-fieldlabel">{copy.sectionNeighbors}</span>
                  <div className="pm-mind-chips">
                    {detail.neighbors.map(neighbor => (
                      <button key={neighbor.id} type="button" className="pm-mind-button" onClick={() => { selectUnit(neighbor.id) }}>
                        {neighbor.id} · {neighbor.title}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
              {detail.composed.length > 0 ? (
                <div className="pm-mind-field">
                  <span className="pm-mind-fieldlabel">{copy.sectionComposed}</span>
                  <div className="pm-mind-chips">
                    {detail.composed.map(component => (
                      <button key={component.id} type="button" className="pm-mind-button" onClick={() => { selectUnit(component.id) }}>
                        {component.id} · {component.title}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
              {detail.preview !== undefined ? (
                <div className="pm-mind-field">
                  <span className="pm-mind-fieldlabel">{copy.sectionPreview}</span>
                  <pre className="pm-mind-preview">{detail.preview}</pre>
                </div>
              ) : null}
              {unit.body.trim() !== '' ? (
                <div className="pm-mind-field">
                  <span className="pm-mind-fieldlabel">{copy.sectionBody}</span>
                  <div className="pm-mind-fieldvalue" data-muted>{unit.body}</div>
                </div>
              ) : null}
              <div className="pm-mind-field">
                {needsNote ? (
                  <input className="pm-mind-input" value={reviewNote} placeholder={copy.reviewNotePlaceholder} onChange={event => { setReviewNote(event.target.value) }} />
                ) : null}
                <div className="pm-mind-detailactions">
                  {unit.status === 'candidate' ? (
                    <>
                      <button type="button" className="pm-mind-button" data-kind="primary" disabled={busy} onClick={() => { void doReview('approve') }}><Check size={15} aria-hidden="true" />{copy.actionApprove}</button>
                      <button type="button" className="pm-mind-button" data-kind="danger" disabled={busy} onClick={() => { void doReview('reject') }}>{copy.actionReject}</button>
                    </>
                  ) : null}
                  {unit.status === 'active' ? (
                    <button type="button" className="pm-mind-button" data-kind="danger" disabled={busy} onClick={() => { void doReview('deprecate') }}>{copy.actionDeprecate}</button>
                  ) : null}
                  {unit.status === 'rejected' || unit.status === 'deprecated' ? (
                    <button type="button" className="pm-mind-button" disabled={busy} onClick={() => { void doReview('reopen') }}>{copy.actionReopen}</button>
                  ) : null}
                </div>
              </div>
            </>
          )}
      </>
    )
  }

  const renderUnitsTab = (): ReactNode => (
    <div className="pm-mind-split">
      <aside className="pm-mind-list" aria-label={copy.tabsAll}>
        <div className="pm-mind-filters">
          <input className="pm-mind-input pm-mind-search" value={query} placeholder={copy.searchPlaceholder} onChange={event => { setQuery(event.target.value) }} />
          <select className="pm-mind-select" value={typeFilter} aria-label={copy.fieldType} onChange={event => { setTypeFilter(event.target.value) }}>
            {TYPE_FILTERS.map(value => <option key={value} value={value}>{value === '' ? copy.filterTypeAll : typeLabel(copy, value)}</option>)}
          </select>
          <select className="pm-mind-select" value={statusFilter} aria-label={copy.filterStatusAll} onChange={event => { setStatusFilter(event.target.value) }}>
            {STATUS_FILTERS.map(value => <option key={value} value={value}>{value === '' ? copy.filterStatusAll : statusLabel(copy, value)}</option>)}
          </select>
        </div>
        <p className="pm-mind-semantics">{fillCopy(copy.listCount, { n: units.length })}</p>
        {unitsLoading && units.length === 0 ? <p className="pm-mind-semantics">{copy.loading}</p> : null}
        {!unitsLoading && units.length === 0
          ? <div className="pm-mind-empty"><strong>{copy.emptyList}</strong><span>{copy.emptyListHint}</span></div>
          : units.map(unit => (
            <button key={unit.id} type="button" className="pm-mind-row" data-selected={unit.id === selectedId ? '' : undefined} onClick={() => { selectUnit(unit.id) }}>
              <div className="pm-mind-rowmeta"><Badges copy={copy} unit={unit} /></div>
              <span className="pm-mind-rowtitle">{unit.title}</span>
              <span className="pm-mind-rowsummary">{unit.summary}</span>
              {unit.tags.length > 0 ? <span className="pm-mind-chips">{unit.tags.slice(0, 4).map(tag => <span key={tag} className="pm-mind-chip">{tag}</span>)}</span> : null}
            </button>
          ))}
      </aside>
      <section className="pm-mind-detail" aria-label={copy.tabsAll}>
        {renderDetail()}
      </section>
    </div>
  )

  const renderReviewTab = (): ReactNode => {
    const queue = overview?.reviewQueue ?? []
    if (queue.length === 0) {
      return <div className="pm-mind-empty"><strong>{copy.emptyReview}</strong><span>{copy.emptyReviewHint}</span></div>
    }
    return (
      <div className="pm-mind-list">
        {queue.map(unit => (
          <div key={unit.id} className="pm-mind-row">
            <div className="pm-mind-rowmeta"><Badges copy={copy} unit={unit} /><span className="pm-mind-chip">{unit.id}</span></div>
            <span className="pm-mind-rowtitle">{unit.title}</span>
            <span className="pm-mind-rowsummary">{unit.summary}</span>
            {unit.whenToUse !== undefined ? <span className="pm-mind-rowsummary">{copy.sectionWhenToUse}: {unit.whenToUse}</span> : null}
            <div className="pm-mind-detailactions">
              <button type="button" className="pm-mind-button" data-kind="primary" onClick={() => { selectUnit(unit.id) }}>{copy.openUnit}</button>
            </div>
          </div>
        ))}
      </div>
    )
  }

  const renderSkillsTab = (): ReactNode => {
    const skills = overview?.skills ?? []
    if (skills.length === 0) {
      return <div className="pm-mind-empty"><strong>{copy.emptySkills}</strong><span>{copy.emptySkillsHint}</span></div>
    }
    return (
      <div className="pm-mind-list">
        {skills.map(skill => (
          <div key={skill.id} className="pm-mind-row">
            <div className="pm-mind-rowmeta"><Badges copy={copy} unit={skill} /><span className="pm-mind-chip">{skill.slug}</span></div>
            <span className="pm-mind-rowtitle">{skill.title}</span>
            <span className="pm-mind-rowsummary">{skill.summary}</span>
            <div className="pm-mind-detailactions">
              <button type="button" className="pm-mind-button" onClick={() => { selectUnit(skill.id) }}>{copy.openUnit}</button>
            </div>
          </div>
        ))}
      </div>
    )
  }

  const renderSignal = (signal: MindSignal): ReactNode => {
    if (signal.kind === 'task') {
      return (
        <div key={signal.id} className="pm-mind-signal" data-kind={signal.kind}>
          <div className="pm-mind-rowmeta"><span className="pm-mind-badge" data-kind={signal.kind}>{kindLabel(copy, signal.kind)}</span><span className="pm-mind-chip">{stamp(signal.at)}</span></div>
          <span className="pm-mind-rowsummary">{signal.detail === '' ? copy.traceUntitledTask : signal.detail}</span>
        </div>
      )
    }
    const state = signal.reflected
      ? (signal.unitIds !== undefined && signal.unitIds.length > 0 ? `${copy.traceStateReflected} · ${copy.traceAutoUnit}` : copy.traceStateReflected)
      : signal.resolvedBy !== undefined ? `${copy.traceStatePending} · ${copy.traceStateResolved}` : copy.traceStatePending
    return (
      <div key={signal.id} className="pm-mind-signal" data-kind={signal.kind} data-reflected={signal.reflected ? '' : undefined}>
        <div className="pm-mind-rowmeta">
          <span className="pm-mind-badge" data-kind={signal.kind}>{kindLabel(copy, signal.kind)}</span>
          <span className="pm-mind-badge" data-state={signal.reflected ? 'done' : 'pending'}>{state}</span>
          {signal.preset !== undefined ? <span className="pm-mind-chip">{signal.preset}</span> : null}
          <span className="pm-mind-chip">{stamp(signal.at)}</span>
        </div>
        <span className="pm-mind-rowtitle">{signal.title}</span>
        <span className="pm-mind-rowsummary pm-mind-signaldetail">{signal.detail}</span>
        {signal.args !== undefined ? <span className="pm-mind-rowsummary">{copy.traceFailedArgs}: {formatArgs(signal.args)}</span> : null}
        {signal.fixArgs !== undefined ? <span className="pm-mind-rowsummary">{copy.traceFixArgs}: {formatArgs(signal.fixArgs)}</span> : null}
        {signal.changedKeys !== undefined && signal.changedKeys.length > 0 ? (
          <span className="pm-mind-chips">
            {signal.changedKeys.map(key => {
              const value = signal.fixedValues?.[key]
              return <span key={key} className="pm-mind-chip">{copy.traceChange}: {key}{value === undefined ? '' : `=${value}`}</span>
            })}
          </span>
        ) : null}
        {signal.unitIds !== undefined && signal.unitIds.length > 0 ? (
          <span className="pm-mind-rowsummary">{copy.traceUnits}: {signal.unitIds.join('、')}</span>
        ) : null}
      </div>
    )
  }

  const renderTraceTab = (): ReactNode => (
    <div className="pm-mind-split">
      <aside className="pm-mind-list" aria-label={copy.tabsTrace}>
        <p className="pm-mind-semantics">{fillCopy(copy.listCount, { n: episodes.length })}</p>
        {episodesLoading && episodes.length === 0 ? <p className="pm-mind-semantics">{copy.loading}</p> : null}
        {!episodesLoading && episodes.length === 0
          ? <div className="pm-mind-empty"><strong>{copy.traceEmpty}</strong><span>{copy.traceEmptyHint}</span></div>
          : episodes.map(item => (
            <button key={item.sessionId} type="button" className="pm-mind-row" data-selected={item.sessionId === episodeId ? '' : undefined} onClick={() => { setEpisodeId(item.sessionId) }}>
              <span className="pm-mind-rowtitle">{item.task === '' ? copy.traceUntitledTask : item.task}</span>
              <span className="pm-mind-rowsummary">{fillCopy(copy.traceEpisodeCount, { signals: item.signals, unreflected: item.unreflected })}</span>
              <span className="pm-mind-rowmeta">
                <span className="pm-mind-chip">{stamp(item.lastAt)}</span>
                {item.autoLearned > 0 ? <span className="pm-mind-chip">{copy.traceAutoUnit} {String(item.autoLearned)}</span> : null}
              </span>
            </button>
          ))}
      </aside>
      <section className="pm-mind-detail" aria-label={copy.traceSignals}>
        {episodeId === null
          ? <div className="pm-mind-empty"><span>{copy.traceEmptyHint}</span></div>
          : episode === null
            ? <p className="pm-mind-semantics">{copy.loading}</p>
            : (
              <>
                <div className="pm-mind-detailhead">
                  <div>
                    <h2 className="pm-mind-detailtitle">{episode.episode.task === '' ? copy.traceUntitledTask : episode.episode.task}</h2>
                    <div className="pm-mind-rowmeta"><span className="pm-mind-chip">{episode.episode.sessionId}</span></div>
                  </div>
                </div>
                <p className="pm-mind-semantics">{fillCopy(copy.traceEpisodeCount, { signals: episode.episode.signals, unreflected: episode.episode.unreflected })}</p>
                <div className="pm-mind-signals">
                  {episode.signals.map(renderSignal)}
                  {episode.signals.length > 1
                    ? (
                      <div className="pm-mind-chips">
                        {[...new Set(episode.signals.flatMap(signal => signal.unitIds ?? []))].map(id => (
                          <button key={id} type="button" className="pm-mind-button" onClick={() => { selectUnit(id) }}>{id}</button>
                        ))}
                      </div>
                    )
                    : null}
                </div>
              </>
            )}
      </section>
    </div>
  )

  const renderStructureTab = (): ReactNode => {
    const paradigms = activeUnits.filter(unit => unit.type === 'paradigm')
    const experiences = activeUnits.filter(unit => unit.type === 'experience')
    const concepts = activeUnits.filter(unit => unit.type === 'concept')
    const activeSkills = (overview?.skills ?? []).filter(skill => skill.status === 'active')
    const edges = graph?.edges.length ?? 0
    const nodes = graph?.nodes.length ?? 0
    return (
      <div className="pm-mind-structure">
        <div className="pm-mind-card">
          <h3>{copy.structureStats.replace('{nodes}', String(nodes)).replace('{edges}', String(edges))}</h3>
          <div className="pm-mind-history">
            {(overview?.history ?? []).slice(-8).reverse().map((entry, index) => (
              <span key={`${entry.at}-${index}`}><code>{entry.action}</code> {entry.actor} {entry.unitId === undefined ? '' : `· ${entry.unitId}`}</span>
            ))}
          </div>
          {(overview?.stats.topUsed ?? []).length > 0 ? (
            <div className="pm-mind-history">
              {overview?.stats.topUsed.map(item => (
                <span key={item.id}><code>{item.id}</code> {item.title} · {fillCopy(copy.usageLine, { applied: item.usage.applied, helped: item.usage.helped, harmful: item.usage.harmful })}</span>
              ))}
            </div>
          ) : null}
        </div>
        <div className="pm-mind-card">
          <h3>{copy.structureParadigms} · {paradigms.length}</h3>
          {paradigms.length === 0 ? <span className="pm-mind-semantics">{copy.structureEmpty}</span> : paradigms.map(unit => (
            <div key={unit.id} className="pm-mind-carditem">
              <strong>{unit.title}</strong>
              <span>{unit.summary}</span>
              {unit.steps !== undefined && unit.steps.length > 0 ? <span>{unit.steps.join(' → ')}</span> : null}
              <span>{unit.tags.join(' · ')}</span>
            </div>
          ))}
        </div>
        <div className="pm-mind-card">
          <h3>{copy.structureExperiences} · {experiences.length}</h3>
          {experiences.length === 0 ? <span className="pm-mind-semantics">{copy.noSectionData}</span> : experiences.map(unit => (
            <div key={unit.id} className="pm-mind-carditem">
              <strong>{unit.title}</strong>
              <span>{unit.summary}</span>
            </div>
          ))}
          <h3>{copy.structureConcepts} · {concepts.length}</h3>
          {concepts.length === 0 ? <span className="pm-mind-semantics">{copy.noSectionData}</span> : concepts.map(unit => (
            <div key={unit.id} className="pm-mind-carditem">
              <strong>{unit.title}</strong>
              <span>{unit.summary}</span>
            </div>
          ))}
        </div>
        <div className="pm-mind-card">
          <h3>{copy.structureSkills} · {activeSkills.length}</h3>
          {activeSkills.length === 0 ? <span className="pm-mind-semantics">{copy.emptySkillsHint}</span> : activeSkills.map(skill => (
            <div key={skill.id} className="pm-mind-carditem">
              <strong>{skill.title}</strong>
              <span>{skill.slug} · {skill.summary}</span>
            </div>
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className="pm-mind-page">
      <header className="pm-mind-header">
        <div>
          <p className="pm-mind-eyebrow"><Brain size={14} aria-hidden="true" />{copy.eyebrow}</p>
          <h1 className="pm-mind-title">{copy.title}</h1>
          <p className="pm-mind-subtitle">{copy.subtitle}</p>
        </div>
        <div className="pm-mind-headeractions">
          <button type="button" className="pm-mind-button" onClick={() => { void refreshEverything() }} aria-label={copy.refresh}><RefreshCw size={15} aria-hidden="true" />{copy.refresh}</button>
          <button type="button" className="pm-mind-button" data-kind="primary" onClick={openCreate}><Plus size={15} aria-hidden="true" />{copy.newUnit}</button>
        </div>
      </header>

      <div className="pm-mind-stats">
        <div className="pm-mind-stat"><span>{copy.statParadigm}</span><b>{countOf('paradigm', 'active')}</b><small>{countOf('paradigm', 'candidate')} {copy.statusCandidate}</small></div>
        <div className="pm-mind-stat"><span>{copy.statExperience}</span><b>{countOf('experience', 'active')}</b><small>{countOf('experience', 'candidate')} {copy.statusCandidate}</small></div>
        <div className="pm-mind-stat"><span>{copy.statConcept}</span><b>{countOf('concept', 'active')}</b><small>{countOf('concept', 'candidate')} {copy.statusCandidate}</small></div>
        <div className="pm-mind-stat"><span>{copy.statSkill}</span><b>{countOf('skill', 'active')}</b><small>{countOf('skill', 'candidate')} {copy.statusCandidate}</small></div>
        <div className="pm-mind-stat" data-tone="pending"><span>{copy.statPending}</span><b>{overview?.reviewQueue.length ?? 0}</b><small>{overview === null ? copy.loading : copy.statPendingHint}</small></div>
        <div className="pm-mind-stat" data-tone="learning"><span>{copy.statSignals}</span><b>{overview?.learning?.signals ?? 0}</b><small>{overview?.learning === undefined ? copy.loading : fillCopy(copy.learningLine, { ...overview.learning })}</small></div>
      </div>

      <div className="pm-mind-tabs" role="tablist">
        {tabs.map(item => (
          <button key={item.id} type="button" role="tab" className="pm-mind-tab" aria-selected={tab === item.id} data-active={tab === item.id ? '' : undefined} onClick={() => { setTab(item.id) }}>
            {item.label}
          </button>
        ))}
      </div>

      {notice !== null ? (
        <div className="pm-mind-banner" data-tone={notice.tone === 'ok' ? 'ok' : 'error'} role="status">
          <span>{notice.text}</span>
          <button type="button" className="pm-mind-button" onClick={() => { setNotice(null) }} aria-label={copy.close}><X size={14} aria-hidden="true" /></button>
        </div>
      ) : null}
      {overview !== null && overview.stats.warnings.length > 0 ? (
        <div className="pm-mind-banner" role="status">
          <span><TriangleAlert size={14} aria-hidden="true" /> {copy.warningsTitle}: {overview.stats.warnings.slice(0, 3).join(' · ')}</span>
        </div>
      ) : null}

      {tab === 'units' ? renderUnitsTab() : null}
      {tab === 'trace' ? renderTraceTab() : null}
      {tab === 'review' ? renderReviewTab() : null}
      {tab === 'skills' ? renderSkillsTab() : null}
      {tab === 'structure' ? renderStructureTab() : null}
      {overviewLoading && overview === null ? <p className="pm-mind-semantics">{copy.loading}</p> : null}

      {createOpen ? (
        <div className="pm-mind-modalbackdrop" onClick={event => { if (event.target === event.currentTarget) setCreateOpen(false) }}>
          <div className="pm-mind-modal" role="dialog" aria-modal="true" aria-label={copy.createTitle}>
            <div className="pm-mind-detailhead">
              <h2>{copy.createTitle}</h2>
              <button type="button" className="pm-mind-button" onClick={() => { setCreateOpen(false) }} aria-label={copy.close}><X size={15} aria-hidden="true" /></button>
            </div>
            <p>{copy.createHint}</p>
            <FormField label={copy.fieldType}>
              <select className="pm-mind-select" value={createType} onChange={event => { setCreateType(event.target.value as MindType) }}>
                {CREATE_TYPES.map(value => <option key={value} value={value}>{typeLabel(copy, value)}</option>)}
              </select>
            </FormField>
            <UnitForm copy={copy} form={createForm} type={createType} onChange={setCreateForm} />
            {createError !== null ? <div className="pm-mind-banner" data-tone="error"><span>{createError}</span></div> : null}
            <div className="pm-mind-detailactions">
              <button type="button" className="pm-mind-button" data-kind="primary" disabled={busy} onClick={() => { void submitCreate() }}>{copy.createSubmit}</button>
              <button type="button" className="pm-mind-button" disabled={busy} onClick={() => { setCreateOpen(false) }}>{copy.cancel}</button>
            </div>
          </div>
        </div>
      ) : null}

      {synthOpen ? (
        <div className="pm-mind-modalbackdrop" onClick={event => { if (event.target === event.currentTarget) setSynthOpen(false) }}>
          <div className="pm-mind-modal" role="dialog" aria-modal="true" aria-label={copy.synthTitle}>
            <div className="pm-mind-detailhead">
              <h2>{copy.synthTitle}</h2>
              <button type="button" className="pm-mind-button" onClick={() => { setSynthOpen(false) }} aria-label={copy.close}><X size={15} aria-hidden="true" /></button>
            </div>
            <p>{copy.synthHint}</p>
            <FormField label={copy.synthName}>
              <input className="pm-mind-input" value={synthTitle} placeholder={copy.synthNamePlaceholder} onChange={event => { setSynthTitle(event.target.value) }} />
            </FormField>
            <div className="pm-mind-formgrid">
              <FormField label={copy.synthSlug}>
                <input className="pm-mind-input" value={synthSlug} placeholder={copy.synthSlugPlaceholder} onChange={event => { setSynthSlug(event.target.value) }} />
              </FormField>
              <FormField label={copy.synthTags}>
                <input className="pm-mind-input" value={synthTags} placeholder={copy.editTagsPlaceholder} onChange={event => { setSynthTags(event.target.value) }} />
              </FormField>
              <FormField label={copy.synthDescription} span2>
                <input className="pm-mind-input" value={synthSummary} onChange={event => { setSynthSummary(event.target.value) }} />
              </FormField>
              <FormField label={copy.synthWhenToUse} span2>
                <input className="pm-mind-input" value={synthWhen} onChange={event => { setSynthWhen(event.target.value) }} />
              </FormField>
            </div>
            <div className="pm-mind-field">
              <span className="pm-mind-fieldlabel">{copy.synthPick}</span>
              {activeUnits.length === 0
                ? <div className="pm-mind-empty"><span>{copy.synthNoCandidates}</span></div>
                : (
                  <div className="pm-mind-picklist">
                    {activeUnits.map(unit => {
                      const order = synthIds.indexOf(unit.id)
                      return (
                        <label key={unit.id} className="pm-mind-pick">
                          <input type="checkbox" checked={order >= 0} onChange={() => { toggleSynthId(unit.id) }} />
                          <span className="pm-mind-pickorder">{order >= 0 ? String(order + 1) : '·'}</span>
                          <span>
                            <strong>{unit.title}</strong>
                            <span className="pm-mind-rowsummary"> {typeLabel(copy, unit.type)} · {unit.summary}</span>
                          </span>
                        </label>
                      )
                    })}
                  </div>
                )}
            </div>
            {synthError !== null ? <div className="pm-mind-banner" data-tone="error"><span>{synthError}</span></div> : null}
            <div className="pm-mind-detailactions">
              <button type="button" className="pm-mind-button" data-kind="primary" disabled={busy} onClick={() => { void submitSynth(true) }}><Sparkles size={15} aria-hidden="true" />{copy.synthPublish}</button>
              <button type="button" className="pm-mind-button" disabled={busy} onClick={() => { void submitSynth(false) }}>{copy.synthDraft}</button>
              <button type="button" className="pm-mind-button" disabled={busy} onClick={() => { setSynthOpen(false) }}>{copy.cancel}</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
