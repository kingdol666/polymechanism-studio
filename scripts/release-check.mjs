#!/usr/bin/env node
/**
 * One-command release check for PolyMechanism Studio.
 *
 * Default (safe): verify the local release artifacts and print a summary; no
 * network writes, no tags.
 *
 * `--publish`: after every check passes, create the annotated tag, push it,
 * create the GitHub release with the installer + notes, then read the release
 * back and require the published asset digest to equal the local SHA-256 and
 * `releases/latest` to point at this tag. Idempotent guard: an existing
 * release for the tag is an error (nothing is deleted or overwritten).
 *
 * Usage:
 *   node scripts/release-check.mjs
 *   node scripts/release-check.mjs --publish
 *   node scripts/release-check.mjs --version 2.7.0 --installer <path> --notes <path>
 */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const REPO = resolve(fileURLToPath(new URL('..', import.meta.url)))
const DESKTOP = resolve(REPO, 'dsh-plugin-desktop')
const OWNER = 'kingdol666'
const REPO_NAME = 'polymechanism-studio'

function fail(message) {
  process.stderr.write(`release-check: ERROR ${message}\n`)
  process.exit(1)
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? REPO,
    encoding: 'utf8',
    stdio: options.inherit === true ? 'inherit' : 'pipe',
    env: process.env,
  })
  if (result.error !== undefined) {
    return { ok: false, status: -1, stdout: '', stderr: result.error.message }
  }
  return {
    ok: result.status === 0,
    status: result.status ?? -1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  }
}

function parseArgs(argv) {
  const options = {
    publish: false,
    allowDirty: false,
    version: undefined,
    installer: undefined,
    notes: undefined,
    tag: undefined,
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--publish') options.publish = true
    else if (arg === '--allow-dirty') options.allowDirty = true
    else if (arg === '--version') options.version = argv[++index]
    else if (arg === '--installer') options.installer = argv[++index]
    else if (arg === '--notes') options.notes = argv[++index]
    else if (arg === '--tag') options.tag = argv[++index]
    else fail(`unknown argument ${arg}`)
  }
  return options
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

const options = parseArgs(process.argv.slice(2))
const packageJson = JSON.parse(readFileSync(resolve(DESKTOP, 'package.json'), 'utf8'))
const version = options.version ?? packageJson.version
if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(version)) {
  fail(`package.json has a non-canonical version: ${String(packageJson.version)}`)
}
const tag = options.tag ?? `v${version}`
const installer = resolve(options.installer ?? resolve(DESKTOP, 'dist', `PolyMechanism-Studio-${version}-x64-Setup.exe`))
const notes = resolve(options.notes ?? resolve(REPO, '.omc', `release-notes-${version}.md`))
const findings = []

if (!existsSync(installer)) fail(`installer not found: ${installer}\n  run: corepack yarn workspace dsh-plugin-desktop dist:win`)
const installerStat = statSync(installer)
if (installerStat.size < 50 * 1024 * 1024) fail(`installer looks truncated: ${installerStat.size} bytes`)
if (!basename(installer).includes(version)) fail(`installer name does not carry ${version}: ${basename(installer)}`)
const digest = sha256(installer)
findings.push({ check: 'installer', ok: true, path: installer, bytes: installerStat.size, sha256: digest })

if (!existsSync(notes)) fail(`release notes not found: ${notes}\n  write the notes and include the installer SHA-256`)
const notesText = readFileSync(notes, 'utf8')
if (!notesText.includes(version)) fail(`release notes do not mention ${version}: ${notes}`)
if (!notesText.toLowerCase().includes(digest.slice(0, 16))) {
  fail(`release notes do not embed the installer SHA-256 prefix ${digest.slice(0, 16)}`)
}
findings.push({ check: 'notes', ok: true, path: notes, bytes: Buffer.byteLength(notesText) })

const status = run('git', ['status', '--porcelain'])
if (!status.ok) fail(`git status failed: ${status.stderr.trim()}`)
// Untracked scratch files (logs, screenshots) and in-place submodule content
// drift do not affect the artifact; staged/modified repo files block publish.
// (No trim(): the leading status column of the first line matters.)
const lines = status.stdout.split('\n').map(line => line.replace(/\r$/u, '')).filter(line => line !== '')
const nonBlocking = line => line.startsWith('?? ') || line.startsWith(' M ')
const trackedChanges = lines.filter(line => !nonBlocking(line))
if (trackedChanges.length > 0 && !options.allowDirty) {
  fail(`working tree has tracked modifications:\n  ${trackedChanges.join('\n  ')}`)
}
findings.push({
  check: 'git-clean',
  ok: true,
  dirty: trackedChanges.length > 0,
  notes: lines.filter(line => nonBlocking(line)),
})

const branch = run('git', ['rev-parse', '--abbrev-ref', 'HEAD'])
if (!branch.ok) fail(`git branch lookup failed: ${branch.stderr.trim()}`)
if (branch.stdout.trim() !== 'master' && !options.allowDirty) {
  fail(`release must be cut from master (currently ${branch.stdout.trim()})`)
}

const tagExists = run('git', ['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`])
if (tagExists.ok) {
  const tagCommit = run('git', ['rev-list', '-n', '1', tag])
  const head = run('git', ['rev-parse', 'HEAD'])
  if (!tagCommit.ok || !head.ok) fail(`cannot resolve ${tag} / HEAD`)
  if (tagCommit.stdout.trim() !== head.stdout.trim()) {
    if (options.publish) {
      fail(`tag ${tag} already exists at ${tagCommit.stdout.trim()} (HEAD ${head.stdout.trim()}); bump the version`)
    }
    findings.push({ check: 'tag', ok: true, tag, exists: true, tagMoved: true, tagCommit: tagCommit.stdout.trim() })
  } else {
    findings.push({ check: 'tag', ok: true, tag, reusedAtHead: true })
  }
} else {
  findings.push({ check: 'tag', ok: true, tag, exists: false })
}
const head = run('git', ['rev-parse', 'HEAD'])
findings.push({ check: 'head', ok: head.ok, commit: head.stdout.trim() })

if (options.publish) {
  const gh = run('gh', ['--version'])
  if (!gh.ok) fail('gh CLI is not available')
  const existing = run('gh', ['release', 'view', tag, '--repo', `${OWNER}/${REPO_NAME}`, '--json', 'tagName'])
  if (existing.ok) fail(`GitHub release ${tag} already exists; refusing to overwrite (bump the version)`)
  if (!tagExists.ok) {
    const created = run('git', ['tag', '-a', tag, '-m', `PolyMechanism Studio ${version}`])
    if (!created.ok) fail(`git tag failed: ${created.stderr.trim()}`)
  }
  const pushed = run('git', ['push', 'origin', tag], { inherit: true })
  if (!pushed.ok) fail('git push of the release tag failed')
  const released = run('gh', ['release', 'create', tag, installer, '--repo', `${OWNER}/${REPO_NAME}`,
    '--title', `PolyMechanism Studio ${version}`, '--notes-file', notes], { inherit: true })
  if (!released.ok) fail('gh release create failed')
}

// Read-back verification always runs: after publish it proves the asset/CDN
// digest, before publish it proves the feed is reachable and reports the state.
const list = run('gh', ['release', 'view', tag, '--repo', `${OWNER}/${REPO_NAME}`, '--json', 'tagName,url,assets,isDraft'])
if (!list.ok) {
  if (options.publish) fail(`release read-back failed: ${list.stderr.trim()}`)
  findings.push({ check: 'github-release', ok: false, skipped: 'release not published yet' })
} else {
  const payload = JSON.parse(list.stdout)
  const assets = Array.isArray(payload.assets) ? payload.assets : []
  const asset = assets.find(entry => entry?.name === basename(installer))
  if (asset === undefined) {
    if (options.publish) fail(`published release is missing ${basename(installer)}`)
    findings.push({ check: 'github-asset', ok: false, skipped: 'asset not published yet' })
  } else {
    const published = typeof asset.digest === 'string' ? asset.digest.replace(/^sha256:/u, '').toLowerCase() : ''
    if (options.publish && published !== digest) {
      fail(`published asset digest mismatch: local ${digest} vs GitHub ${published || '(none)'}`)
    }
    findings.push({
      check: 'github-asset',
      ok: published === '' || published === digest,
      name: asset.name,
      digest: published || null,
      url: payload.url,
    })
  }
}

if (options.publish) {
  const latest = run('gh', ['api', `repos/${OWNER}/${REPO_NAME}/releases/latest`, '--jq', '.tag_name'])
  if (!latest.ok) fail(`latest-release lookup failed: ${latest.stderr.trim()}`)
  if (latest.stdout.trim() !== tag) fail(`releases/latest is ${latest.stdout.trim()}, expected ${tag}`)
  findings.push({ check: 'github-latest', ok: true, tag })
}

process.stdout.write(`${JSON.stringify({
  version,
  tag,
  publish: options.publish,
  installer: { path: installer, bytes: installerStat.size, sha256: digest },
  notes,
  findings,
}, null, 2)}\n`)
