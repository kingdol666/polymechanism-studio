import { describe, expect, it } from 'vitest'
import { parseDocument, serializeDocument } from '../src/frontmatter.ts'

describe('frontmatter parser/serializer', () => {
  it('round-trips plain, quoted, numeric, boolean and JSON flow values', () => {
    const fields = [
      ['id', 'PD-1-7f2a'],
      ['title', '竞争假设判别'],
      ['summary', '结论前必须排除至少一个竞争假设: 这是规则'],
      ['confidence', 0.8],
      ['status', 'candidate'],
      ['tags', ['mechanism', '假设 判别']],
      ['sourceRefs', [{ kind: 'doi', ref: '10.1000/x', title: 'A: paper' }]],
      ['whenToUse', 'true'],
      ['empty', undefined],
      ['emptyList', []],
    ] as const
    const text = serializeDocument(fields as unknown as ReadonlyArray<readonly [string, unknown]>, '## 备注\n\n正文第一行。\n')
    expect(text.startsWith('---\n')).toBe(true)
    expect(text).not.toContain('empty:')
    expect(text).not.toContain('emptyList:')
    const parsed = parseDocument(text)
    expect(parsed).toBeDefined()
    expect(parsed?.warnings).toEqual([])
    expect(parsed?.data.id).toBe('PD-1-7f2a')
    expect(parsed?.data.title).toBe('竞争假设判别')
    expect(parsed?.data.summary).toBe('结论前必须排除至少一个竞争假设: 这是规则')
    expect(parsed?.data.confidence).toBe(0.8)
    expect(parsed?.data.tags).toEqual(['mechanism', '假设 判别'])
    expect(parsed?.data.sourceRefs).toEqual([{ kind: 'doi', ref: '10.1000/x', title: 'A: paper' }])
    // "true" as a string must stay a string after quoting.
    expect(parsed?.data.whenToUse).toBe('true')
    expect(parsed?.body).toBe('## 备注\n\n正文第一行。')
  })

  it('accepts CRLF files and hand-written plain frontmatter', () => {
    const raw = '---\r\nid: EX-1-aa11\r\ntitle: 手写标题\r\nsummary: "带: 冒号"\r\nsteps: ["一", "二"]\r\n---\r\n正文\r\n第二行\r\n'
    const parsed = parseDocument(raw)
    expect(parsed?.data.title).toBe('手写标题')
    expect(parsed?.data.summary).toBe('带: 冒号')
    expect(parsed?.data.steps).toEqual(['一', '二'])
    expect(parsed?.body).toBe('正文\n第二行')
  })

  it('reports malformed values instead of throwing and rejects files without frontmatter', () => {
    expect(parseDocument('no frontmatter here')).toBeUndefined()
    const parsed = parseDocument('---\nid: X\ntags: [not json\nplain line\n---\nbody\n')
    expect(parsed?.data.id).toBe('X')
    expect(parsed?.warnings.length).toBeGreaterThanOrEqual(2)
    expect(parsed?.body).toBe('body')
  })
})
