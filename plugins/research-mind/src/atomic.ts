/** Atomic file replacement shared by the vault and the episode log. */

import { rename } from 'node:fs/promises'

/** Transient sharing violations: on Windows a scanner or indexer briefly holds the file being replaced. */
const TRANSIENT = new Set(['EPERM', 'EBUSY', 'ENOTEMPTY'])

const sleep = (ms: number): Promise<void> => new Promise(resolve => { setTimeout(resolve, ms) })

/**
 * Replace `path` with the already written `temp` file, retrying transient Windows sharing
 * violations. A lost replacement would silently drop a learned unit or a "reflected" mark,
 * because every writer on top of it is best-effort.
 * @param temp - the fully written temporary file.
 * @param path - the file to replace.
 * @param options - `rename` to use (tests inject a failing one) and how many attempts to make.
 */
export async function replaceFile(temp: string, path: string, options: { readonly rename?: typeof rename; readonly attempts?: number } = {}): Promise<void> {
  const move = options.rename ?? rename
  const attempts = options.attempts ?? 5
  for (let attempt = 1; ; attempt += 1) {
    try {
      await move(temp, path)
      return
    } catch (cause) {
      const code = (cause as { code?: unknown }).code
      if (typeof code !== 'string' || !TRANSIENT.has(code) || attempt >= attempts) throw cause
      await sleep(20 * attempt)
    }
  }
}
