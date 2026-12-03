/** Run the fixed-threshold golden regression set with the science venv. */
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const root = resolve(import.meta.dirname, '..', '..')
const python = process.platform === 'win32'
  ? join(root, 'science', '.venv', 'Scripts', 'python.exe')
  : join(root, 'science', '.venv', 'bin', 'python')
if (!existsSync(python)) {
  console.error(`verify:golden — science venv interpreter not found: ${python}`)
  process.exit(2)
}
const runner = join(root, 'science', 'tests', 'golden', 'run_golden.py')
const result = spawnSync(python, ['-I', runner], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
})
process.exit(result.status ?? 1)
