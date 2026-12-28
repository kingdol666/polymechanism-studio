// @vitest-environment jsdom
/** SciBrain page: registration, bilingual copy, the human edit path with revision checks, and the learning trace. */

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import { applyMind } from '../src/client/mind/index.tsx'
import { mindCopy } from '../src/client/mind/copy.ts'
import { MindPage } from '../src/client/mind/MindPage.tsx'

interface Registered {
  readonly name: string
  readonly options: Record<string, unknown>
  readonly component: unknown
}

function fakeContext(): { ctx: ClientContext; registered: Registered[] } {
  const registered: Registered[] = []
  const ctx = {
    locale: { getSnapshot: () => ({ active: 'zh' }), subscribe: () => () => {} },
    slots: {
      inject(name: string, mount: () => unknown) {
        const options = mount() as Record<string, unknown>
        registered.push({ name, options: { ...options, name }, component: (options as { component?: unknown }).component })
        return () => {}
      },
      register(options: Record<string, unknown>, component?: unknown) {
        return { ...options, component }
      },
    },
    effect(fn: () => void) { fn(); return () => {} },
  } as unknown as ClientContext
  return { ctx, registered }
}

describe('SciBrain page registration', () => {
  it('registers the sidebar launcher and keyed main page under the SciBrain name', () => {
    const { ctx, registered } = fakeContext()
    applyMind(ctx)
    const sidebar = registered.find(entry => entry.name === 'sidebar.panellist')
    const main = registered.find(entry => entry.name === 'main')
    expect(sidebar?.options.id).toBe('pm-mind')
    expect(sidebar?.options.order).toBe(30)
    expect(main?.options.key).toBe('pm-mind')
    expect(typeof main?.component).toBe('function')
    expect(document.getElementById('pm-mind-styles')).not.toBeNull()
    const label = sidebar?.options.label as (() => string) | undefined
    expect(label?.()).toBe('SciBrain')
    expect(mindCopy('zh').title).toBe('SciBrain')
    expect(mindCopy('zh').eyebrow).toContain('科学大脑')
    expect(mindCopy('en').title).toBe('SciBrain')
    expect(mindCopy('zh').tabsTrace).toBe('学习轨迹')
    expect(mindCopy('en').kindToolCorrection).toBe('Tool correction')
    expect(Object.keys(mindCopy('zh')).sort()).toEqual(Object.keys(mindCopy('en')).sort())
    // The technical identifiers stay stable; only the product name changed.
    expect(JSON.stringify(mindCopy('zh'))).not.toContain('研究心智')
    expect(JSON.stringify(mindCopy('en'))).not.toContain('Research Mind')
  })
})

const EMPTY_COUNTS = {
  source: { candidate: 0, active: 0, rejected: 0, deprecated: 0 },
  paradigm: { candidate: 0, active: 1, rejected: 0, deprecated: 0 },
  experience: { candidate: 0, active: 0, rejected: 0, deprecated: 0 },
  concept: { candidate: 0, active: 0, rejected: 0, deprecated: 0 },
  skill: { candidate: 0, active: 0, rejected: 0, deprecated: 0 },
}

const SUMMARY = {
  id: 'PD-1-7f2a', type: 'paradigm', title: '竞争假设判别', summary: '结论成立前排除至少一个竞争假设。', status: 'active',
  confidence: 0.8, tags: ['mechanism'], domains: ['pla-phsq'], scope: 'global', whenToUse: '标 supported 之前',
  steps: ['列出竞争假设', '判别实验排除'], updatedAt: '2026-12-27T08:00:00.000Z', rev: 'rev-1',
}

const OVERVIEW = {
  ok: true,
  stats: {
    counts: EMPTY_COUNTS, total: 1, pendingReview: [], topUsed: [], harmfulFlags: [], domains: ['pla-phsq'],
    skills: [], recent: [], vaultPath: 'v', warnings: [],
  },
  skills: [], reviewQueue: [], history: [],
  learning: { episodes: 1, signals: 3, unreflected: 1, autoLearned: 1, applied: 0, helped: 0, harmful: 0 },
}

const EPISODE = {
  sessionId: 'sess-1', task: '分析 PLA 的 DSC 数据', signals: 3, unreflected: 1, autoLearned: 1,
  byKind: { 'tool-error': 1, 'tool-correction': 1, 'gate-blocked': 1 }, firstAt: '2026-12-28T01:00:00.000Z', lastAt: '2026-12-28T01:05:00.000Z',
}

const SIGNALS = [
  { id: 'SG-1-aaaa', at: '2026-12-28T01:00:00.000Z', sessionId: 'sess-1', kind: 'task', title: '分析 PLA 的 DSC 数据', detail: '分析 PLA 的 DSC 数据，算结晶度', reflected: true },
  {
    id: 'SG-2-bbbb', at: '2026-12-28T01:01:00.000Z', sessionId: 'sess-1', kind: 'tool-error', tool: 'pm_dsc_analyze', title: 'pm_dsc_analyze 调用失败：INVALID_ARGUMENT',
    detail: 'sampleMassMg required', errorCode: 'INVALID_ARGUMENT', args: { dataPath: 'dsc.csv' }, reflected: false, resolvedBy: 'SG-3-cccc',
  },
  {
    id: 'SG-3-cccc', at: '2026-12-28T01:02:00.000Z', sessionId: 'sess-1', kind: 'tool-correction', tool: 'pm_dsc_analyze', preset: 'polymer-characterization',
    title: 'pm_dsc_analyze 纠错：INVALID_ARGUMENT → 成功', detail: 'sampleMassMg required\n修正后调用成功', args: { dataPath: 'dsc.csv' },
    fixArgs: { dataPath: 'dsc.csv', sampleMassMg: 5.1 }, changedKeys: ['sampleMassMg'], reflected: true, unitIds: ['PD-1-7f2a'],
  },
]

const DETAIL = {
  ok: true, unit: { ...SUMMARY, author: 'human', createdAt: '2026-12-27T08:00:00.000Z', body: '' },
  rev: 'rev-1', usage: { applied: 0, helped: 0, harmful: 0, notApplicable: 0 }, neighbors: [], composed: [],
}

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

function envelope(value: unknown): Response {
  return new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } })
}

async function click(label: string): Promise<HTMLButtonElement> {
  const button = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
    .find(node => (node.getAttribute('aria-label') ?? node.textContent?.trim()) === label)
  expect(button, label).toBeDefined()
  await act(async () => button!.click())
  return button!
}

async function clickRow(text: string): Promise<HTMLButtonElement> {
  const button = Array.from(container.querySelectorAll<HTMLButtonElement>('button.pm-mind-row'))
    .find(node => node.textContent?.includes(text) === true)
  expect(button, text).toBeDefined()
  await act(async () => button!.click())
  return button!
}

describe('SciBrain page behavior', () => {
  it('loads overview and units, saves an edit with expectedRev and re-fetches the unit', async () => {
    const calls: Array<{ path: string; method: string; body?: string }> = []
    const fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      calls.push({ path, method, ...(typeof init?.body === 'string' ? { body: init.body } : {}) })
      if (path === '/api/pm-mind/overview') return envelope(OVERVIEW)
      if (path.startsWith('/api/pm-mind/units')) return envelope({ ok: true, units: [SUMMARY], total: 1 })
      if (path.startsWith('/api/pm-mind/unit?id=')) return envelope(DETAIL)
      if (path === '/api/pm-mind/update') return envelope({ ok: true, unit: { ...DETAIL.unit, title: '新标题' }, rev: 'rev-2', refreshedSkills: [], withdrawnSkills: [] })
      throw new Error(`Unexpected request: ${path}`)
    })
    vi.stubGlobal('fetch', fetchMock)
    const locale = { getSnapshot: () => ({ active: 'en' }), subscribe: () => () => {} }
    await act(async () => root.render(createElement(MindPage, { locale } as never)))
    expect(container.textContent).toContain('SciBrain')
    expect(container.textContent).toContain('Learning signals')
    expect(container.textContent).toContain('auto-learned 1')
    // The pending-reflection count is surfaced on the learning-trace tab.
    expect(Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]')).map(node => node.textContent)).toContain('Learning trace · 1')
    expect(container.textContent).toContain('竞争假设判别')
    await clickRow('竞争假设判别')
    expect(container.textContent).toContain('When to use')
    expect(container.textContent).toContain('列出竞争假设')
    await click('Edit')
    const detailPanel = container.querySelector('.pm-mind-detail')
    const titleInput = detailPanel?.querySelector<HTMLInputElement>('input.pm-mind-input')
    expect(titleInput?.value).toBe('竞争假设判别')
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(titleInput, '竞争假设判别（修订）')
      titleInput!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await click('Save changes')
    const updateCall = calls.find(call => call.path === '/api/pm-mind/update')
    expect(updateCall?.method).toBe('POST')
    const payload = JSON.parse(updateCall?.body ?? '{}') as { id: string; expectedRev: string; patch: { title: string; steps: string[] } }
    expect(payload.id).toBe('PD-1-7f2a')
    expect(payload.expectedRev).toBe('rev-1')
    expect(payload.patch.title).toBe('竞争假设判别（修订）')
    expect(payload.patch.steps).toEqual(['列出竞争假设', '判别实验排除'])
    expect(container.textContent).toContain('Saved')
    expect(calls.filter(call => call.path.startsWith('/api/pm-mind/unit?id=')).length).toBeGreaterThanOrEqual(2)
  })

  it('shows the learning trace: sessions, captured signals, their state, and jumps to the unit they distilled', async () => {
    const fetchMock = vi.fn(async (path: string) => {
      if (path === '/api/pm-mind/overview') return envelope(OVERVIEW)
      if (path.startsWith('/api/pm-mind/units')) return envelope({ ok: true, units: [SUMMARY], total: 1 })
      if (path === '/api/pm-mind/episodes') return envelope({ ok: true, episodes: [EPISODE], learning: OVERVIEW.learning })
      if (path === '/api/pm-mind/episode?session=sess-1') return envelope({ ok: true, episode: EPISODE, signals: SIGNALS })
      if (path.startsWith('/api/pm-mind/unit?id=')) return envelope(DETAIL)
      throw new Error(`Unexpected request: ${path}`)
    })
    vi.stubGlobal('fetch', fetchMock)
    const locale = { getSnapshot: () => ({ active: 'en' }), subscribe: () => () => {} }
    await act(async () => root.render(createElement(MindPage, { locale } as never)))
    await click('Learning trace · 1')
    expect(fetchMock.mock.calls.map(call => call[0])).toContain('/api/pm-mind/episodes')
    expect(fetchMock.mock.calls.map(call => call[0])).toContain('/api/pm-mind/episode?session=sess-1')
    const list = container.querySelector('.pm-mind-list')
    expect(list?.textContent).toContain('分析 PLA 的 DSC 数据')
    expect(list?.textContent).toContain('3 signals · 1 unreflected')
    const signals = container.querySelectorAll('.pm-mind-signal')
    expect(signals.length).toBe(3)
    expect(signals[0]?.getAttribute('data-kind')).toBe('task')
    expect(signals[1]?.textContent).toContain('Tool failure')
    expect(signals[1]?.textContent).toContain('pending · resolved')
    expect(signals[1]?.textContent).toContain('failed args: dataPath=dsc.csv')
    const correction = signals[2]
    expect(correction?.textContent).toContain('Tool correction')
    expect(correction?.textContent).toContain('reflected · auto-learned')
    expect(correction?.textContent).toContain('changed: sampleMassMg')
    expect(correction?.textContent).toContain('successful args: dataPath=dsc.csv  sampleMassMg=5.1')
    expect(correction?.getAttribute('data-reflected')).not.toBeNull()
    await click('PD-1-7f2a')
    expect(container.querySelector('.pm-mind-detail')?.textContent).toContain('竞争假设判别')
  })
})
