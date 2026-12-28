import { describe, expect, it, vi } from 'vitest'
import { replaceFile } from '../src/atomic.ts'

describe('replaceFile', () => {
  it('retries transient Windows sharing violations and gives up on other errors', async () => {
    const transient = Object.assign(new Error('operation not permitted, rename'), { code: 'EPERM' })
    const rename = vi.fn<(from: string, to: string) => Promise<void>>()
      .mockRejectedValueOnce(transient)
      .mockRejectedValueOnce(Object.assign(new Error('resource busy'), { code: 'EBUSY' }))
      .mockResolvedValueOnce(undefined)
    await replaceFile('a.tmp', 'a.md', { rename: rename as never, attempts: 5 })
    expect(rename).toHaveBeenCalledTimes(3)
    expect(rename).toHaveBeenLastCalledWith('a.tmp', 'a.md')

    const stubborn = vi.fn<(from: string, to: string) => Promise<void>>().mockRejectedValue(transient)
    await expect(replaceFile('b.tmp', 'b.md', { rename: stubborn as never, attempts: 3 })).rejects.toThrow('operation not permitted')
    expect(stubborn).toHaveBeenCalledTimes(3)

    // A real failure is reported at once; retrying would only hide it.
    const missing = vi.fn<(from: string, to: string) => Promise<void>>().mockRejectedValue(Object.assign(new Error('no such file'), { code: 'ENOENT' }))
    await expect(replaceFile('c.tmp', 'c.md', { rename: missing as never })).rejects.toThrow('no such file')
    expect(missing).toHaveBeenCalledTimes(1)
  })
})
