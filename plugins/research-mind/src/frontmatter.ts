/** Minimal Markdown + YAML-compatible frontmatter parser/serializer for vault files.
 *
 * The vault is human-editable: files written here must stay readable in any
 * editor and accepted by YAML tooling too. Strings are emitted plain when safe
 * and JSON-quoted otherwise; arrays/objects are emitted as JSON flow values,
 * which are a subset of YAML. Parsing accepts both plain and JSON values.
 */

/** Parsed document: frontmatter key/value map plus the Markdown body. */
export interface ParsedDocument {
  readonly data: Readonly<Record<string, unknown>>
  readonly body: string
  readonly warnings: readonly string[]
}

const FENCE = '---'

function normalizeNewlines(raw: string): string {
  return raw.replace(/\r\n?/gu, '\n')
}

/** Parse one frontmatter scalar/flow value; falls back to the raw string. */
function parseValue(raw: string): { readonly value: unknown; readonly failed: boolean } {
  const value = raw.trim()
  if (value === '') return { value: '', failed: false }
  const first = value.charAt(0)
  if (first === '[' || first === '{' || first === '"') {
    try {
      return { value: JSON.parse(value) as unknown, failed: false }
    } catch {
      return { value, failed: true }
    }
  }
  if (value === 'true') return { value: true, failed: false }
  if (value === 'false') return { value: false, failed: false }
  if (/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/u.test(value)) return { value: Number(value), failed: false }
  return { value, failed: false }
}

/**
 * Parse a Markdown file with `---` frontmatter.
 * @param raw - file contents.
 * @returns parsed data + body, or undefined when the file has no frontmatter block.
 */
export function parseDocument(raw: string): ParsedDocument | undefined {
  const text = normalizeNewlines(raw)
  if (!text.startsWith(`${FENCE}\n`)) return undefined
  const headerEnd = text.indexOf(`\n${FENCE}\n`, FENCE.length + 1)
  const closingAtEof = text.endsWith(`\n${FENCE}`)
  if (headerEnd < 0 && !closingAtEof) return undefined
  const header = headerEnd >= 0
    ? text.slice(FENCE.length + 1, headerEnd)
    : text.slice(FENCE.length + 1, text.length - FENCE.length - 1)
  const body = headerEnd >= 0 ? text.slice(headerEnd + FENCE.length + 2) : ''
  const data: Record<string, unknown> = {}
  const warnings: string[] = []
  for (const line of header.split('\n')) {
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    const index = line.indexOf(':')
    if (index <= 0) {
      warnings.push(`ignored frontmatter line: ${trimmed.slice(0, 60)}`)
      continue
    }
    const key = line.slice(0, index).trim()
    const parsed = parseValue(line.slice(index + 1))
    if (parsed.failed) warnings.push(`value for "${key}" is not plain JSON; kept as text`)
    data[key] = parsed.value
  }
  return { data, body: body.replace(/^\n+/u, '').replace(/\n+$/u, ''), warnings }
}

const PLAIN_STRING = /^[\p{L}\p{N}][^:#"\n\r[\]{}]*$/u

/** Render one string as a YAML-safe plain scalar or a JSON-quoted scalar. */
function formatString(value: string): string {
  if (value === '') return '""'
  if (PLAIN_STRING.test(value) && !['true', 'false', 'null', '~'].includes(value)
    && !/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/u.test(value)
    && value.trim() === value) {
    return value
  }
  return JSON.stringify(value)
}

/** Render one frontmatter value (undefined is omitted by the caller). */
function formatValue(value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (typeof value === 'string') return formatString(value)
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : JSON.stringify(null)
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (Array.isArray(value)) {
    if (value.length === 0) return undefined
    return JSON.stringify(value)
  }
  if (typeof value === 'object' && value !== null) {
    if (Object.keys(value as Record<string, unknown>).length === 0) return undefined
    return JSON.stringify(value)
  }
  return undefined
}

/**
 * Serialize frontmatter fields (in the order given) plus a Markdown body.
 * @param fields - ordered key/value pairs; undefined/empty-array values are skipped.
 * @param body - Markdown body (appended after the closing fence).
 * @returns complete file contents.
 */
export function serializeDocument(fields: ReadonlyArray<readonly [string, unknown]>, body: string): string {
  const lines: string[] = [FENCE]
  for (const [key, value] of fields) {
    const rendered = formatValue(value)
    if (rendered === undefined) continue
    lines.push(`${key}: ${rendered}`)
  }
  lines.push(FENCE)
  const trimmedBody = body.trim()
  if (trimmedBody !== '') lines.push('', trimmedBody)
  return `${lines.join('\n')}\n`
}
