#!/usr/bin/env node
/**
 * Nightly regression smoke for PolyMechanism Studio.
 *
 * Runs the offline gates that protect the science engine and the research
 * plugin, writes a timestamped JSON report, and exits non-zero on the first
 * failure so a scheduled job surfaces drift instead of dying silently.
 *
 * Usage:
 *   node scripts/nightly-smoke.mjs
 *   node scripts/nightly-smoke.mjs --with-host     # also run the desktop Host smoke
 *   node scripts/nightly-smoke.mjs --report <path>
 */

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = resolve(fileURLToPath(new URL('..', import.meta.url)))
const args = process.argv.slice(2)
const withHost = args.includes('--with-host')
const reportIndex = args.indexOf('--report')
const reportPath = reportIndex >= 0
  ? resolve(args[reportIndex + 1] ?? '')
  : resolve(REPO, '.omc', 'nightly', `${new Date().toISOString().replace(/[:.]/gu, '-')}.json`)

function pythonPath() {
  const candidates = [
    join(REPO, 'science', '.venv', 'Scripts', 'python.exe'),
    join(REPO, 'science', '.venv', 'bin', 'python'),
  ]
  const found = candidates.find(candidate => existsSync(candidate))
  if (found === undefined) throw new Error('science/.venv interpreter not found; run the science bootstrap first')
  return found
}

function run(command, commandArgs, options = {}) {
  const started = Date.now()
  const result = spawnSync(command, commandArgs, {
    cwd: options.cwd ?? REPO,
    encoding: 'utf8',
    env: { ...process.env, ...(options.env ?? {}) },
    timeout: options.timeoutMs ?? 900_000,
  })
  const stdout = result.stdout ?? ''
  const stderr = result.stderr ?? ''
  return {
    ok: result.status === 0,
    status: result.status ?? -1,
    ms: Date.now() - started,
    stdout,
    stderr,
    error: result.error?.message,
  }
}

const report = { startedAt: new Date().toISOString(), steps: [], ok: true, withHost }
const python = pythonPath()

function record(name, outcome, detail) {
  const step = {
    name,
    ok: outcome.ok,
    ms: outcome.ms,
    ...(detail === undefined ? {} : { detail }),
    ...(outcome.ok ? {} : { stderr: outcome.stderr.slice(-1200) }),
  }
  report.steps.push(step)
  if (!outcome.ok) report.ok = false
  process.stdout.write(`${outcome.ok ? 'PASS' : 'FAIL'} ${name} (${outcome.ms} ms)${detail === undefined ? '' : ` — ${detail}`}\n`)
  return outcome.ok
}

// 1) Engine truth-recovery self-test (67 checks).
const selftest = run(python, ['-I', join(REPO, 'science', 'src', 'pm_science', 'selftest.py')])
let selftestSummary
try {
  const line = selftest.stdout.trim().split('\n').reverse().find(entry => entry.startsWith('{"summary"'))
  selftestSummary = line === undefined ? undefined : JSON.parse(line).summary
} catch {
  selftestSummary = undefined
}
const selftestPassed = selftestSummary !== undefined && Object.values(selftestSummary).every(value => value === true)
record('engine selftest', { ...selftest, ok: selftest.ok && selftestPassed },
  selftestSummary === undefined ? 'no summary line'
    : `${Object.values(selftestSummary).filter(value => value === true).length}/${Object.keys(selftestSummary).length} checks`)

// 2) Golden regression across the committed paper curves (15 entries).
const goldenJson = join(REPO, '.omc', 'nightly', 'golden-last.json')
mkdirSync(dirname(goldenJson), { recursive: true })
const golden = run(python, ['-I', join(REPO, 'science', 'tests', 'golden', 'run_golden.py'), '--json', goldenJson])
let goldenDetail
try {
  const summary = JSON.parse(readFileSync(goldenJson, 'utf8'))
  goldenDetail = `${summary.passed}/${summary.entries} entries`
} catch {
  goldenDetail = 'missing JSON summary'
}
record('golden regression', golden, goldenDetail)

// 3) Research plugin unit/integration tests.
const vitest = join(REPO, 'plugins', 'pm-research', 'node_modules', 'vitest', 'vitest.mjs')
if (!existsSync(vitest)) {
  record('pm-research tests', { ok: false, ms: 0, stderr: `vitest not found at ${vitest}` })
} else {
  const tests = run(process.execPath, [vitest, 'run', '--reporter=dot'], { cwd: join(REPO, 'plugins', 'pm-research') })
  const match = /Tests\s+(\d+) passed/u.exec(tests.stdout) ?? /(\d+) passed/u.exec(tests.stdout)
  record('pm-research tests', tests, match === undefined ? undefined : `${match[1]} tests`)
}

// 4) Optional Host composition smoke (boots the desktop profile; slower).
if (withHost) {
  const host = run(process.execPath, [join(REPO, 'dsh-plugin-desktop', 'scripts', 'verify-research-tools.mjs')], {
    cwd: join(REPO, 'dsh-plugin-desktop'),
    timeoutMs: 1_800_000,
  })
  record('desktop host smoke', host)
}

report.finishedAt = new Date().toISOString()
mkdirSync(dirname(reportPath), { recursive: true })
writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
process.stdout.write(`\nNIGHTLY ${report.ok ? 'PASS' : 'FAIL'} — report: ${reportPath}\n`)
process.exit(report.ok ? 0 : 1)
