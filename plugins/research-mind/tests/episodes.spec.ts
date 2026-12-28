import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { EpisodeStore, episodeFileName, normalizeSignal } from '../src/episodes.ts'
import { taskSignal, userCorrectionSignal, type SignalDraft } from '../src/signals.ts'

const roots: string[] = []

async function setup(): Promise<{ store: EpisodeStore; dir: string }> {
  const root = await mkdtemp(join(tmpdir(), 'mind-episodes-'))
  roots.push(root)
  const store = new EpisodeStore(root)
  return { store, dir: store.dir }
}

const error = (tool = 'pm_dsc_analyze'): SignalDraft => ({ kind: 'tool-error', tool, title: `${tool} failed`, detail: 'INVALID_ARGUMENT', errorCode: 'INVALID_ARGUMENT' })

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

describe('EpisodeStore', () => {
  it('appends signals with session-scoped ids and reads them back in order', async () => {
    const { store, dir } = await setup()
    const first = await store.append('session-a', taskSignal('分析 PLA 的 DSC'))
    const second = await store.append('session-a', error())
    expect(first).toMatchObject({ sessionId: 'session-a', kind: 'task', reflected: true })
    expect(first?.id).toMatch(/^SG-1-[a-f0-9]{4}$/u)
    expect(second).toMatchObject({ kind: 'tool-error', reflected: false })
    expect(second?.id).toMatch(/^SG-2-[a-f0-9]{4}$/u)
    expect((await store.read('session-a')).map(signal => signal.kind)).toEqual(['task', 'tool-error'])
    const raw = await readFile(join(dir, episodeFileName('session-a')), 'utf8')
    expect(raw.trim().split('\n')).toHaveLength(2)
    expect(raw).toContain('"sessionId":"session-a"')
  })

  it('summarizes episodes per session, newest activity first', async () => {
    const { store } = await setup()
    await store.append('session-a', taskSignal('任务 A'))
    await store.append('session-a', error())
    await store.append('session-a', userCorrectionSignal('不对'))
    await store.append('session-b', { kind: 'qc-flag', tool: 'pm_data_qc', title: 'QC WARN', detail: '' })
    const list = await store.list()
    expect(list.map(item => item.sessionId).sort()).toEqual(['session-a', 'session-b'])
    expect(list.find(item => item.sessionId === 'session-a')).toMatchObject({
      task: '任务 A', signals: 2, unreflected: 2, autoLearned: 0,
      byKind: { 'tool-error': 1, 'user-correction-cue': 1 },
    })
    expect(['session-a', 'session-b']).toContain((await store.latestUnreflected())?.sessionId)
  })

  it('marks signals reflected (merging unit ids) and resolved by a correction', async () => {
    const { store } = await setup()
    await store.append('s', error())
    const failed = (await store.read('s'))[0] as { id: string }
    const correction = await store.append('s', { kind: 'tool-correction', tool: 'pm_dsc_analyze', title: 'fixed', detail: '' })
    await store.markResolved('s', failed.id, correction?.id ?? '')
    const marked = await store.markReflected('s', [correction?.id ?? ''], ['EX-1-aaaa'])
    expect(marked).toHaveLength(1)
    await store.markReflected('s', [correction?.id ?? ''], ['EX-2-bbbb', 'EX-1-aaaa'])
    const signals = await store.read('s')
    expect(signals[0]).toMatchObject({ resolvedBy: correction?.id, reflected: false })
    expect(signals[1]).toMatchObject({ reflected: true, unitIds: ['EX-1-aaaa', 'EX-2-bbbb'] })
    // The resolved failure rides on its correction: nothing is left to reflect.
    expect(await store.unreflected('s')).toEqual([])
    expect((await store.list())[0]?.unreflected).toBe(0)
    expect(await store.markReflected('s', ['SG-99-zzzz'], ['EX-3-cccc'])).toEqual([])
  })

  it('resolves ids across episodes and isolates sessions sharing a safe file name', async () => {
    const { store } = await setup()
    const a = await store.append('sess/one', error())
    await store.append('sess:one', error('pm_tga_analyze'))
    expect(episodeFileName('sess/one')).toBe(episodeFileName('sess:one'))
    expect((await store.read('sess/one')).map(signal => signal.tool)).toEqual(['pm_dsc_analyze'])
    expect((await store.read('sess:one')).map(signal => signal.tool)).toEqual(['pm_tga_analyze'])
    const found = await store.find([a?.id ?? '', 'SG-404-nope'])
    expect(found.get(a?.id ?? '')?.sessionId).toBe('sess/one')
    expect(found.has('SG-404-nope')).toBe(false)
    expect((await store.list()).map(item => item.sessionId).sort()).toEqual(['sess/one', 'sess:one'])
  })

  it('skips malformed lines and caps a runaway episode', async () => {
    const { store, dir } = await setup()
    await store.append('s', taskSignal('t'))
    const path = join(dir, episodeFileName('s'))
    await writeFile(path, `${await readFile(path, 'utf8')}not json\n{"id":"SG-9-ffff","kind":"bogus"}\n`, 'utf8')
    expect(await store.read('s')).toHaveLength(1)
    expect(normalizeSignal({ id: 'SG-1-abcd', kind: 'task' })).toBeUndefined()
    for (let index = 0; index < 450; index += 1) await store.append('s', error(`tool-${String(index)}`))
    // The cap counts the episode header too.
    expect(await store.read('s')).toHaveLength(400)
    expect(await store.append('s', error())).toBeUndefined()
  }, 30_000)
})
