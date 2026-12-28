/** Preset permission matrix for the mind_* tools (docs 13 §5, §12.8). */

/** All polymer expert presets known to the matrix. */
export const MIND_PRESET_IDS: readonly string[] = Object.freeze([
  'polymer-scientist',
  'polymer-physicist',
  'polymer-characterization',
  'polymer-modeler',
  'polymer-literature',
  'polymer-reviewer',
])

const ALL_EXPERTS = MIND_PRESET_IDS

/** Preset identities allowed per mind tool. Absence = no preset may call it. */
export const MIND_TOOL_PERMISSIONS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  mind_source: ALL_EXPERTS,
  mind_learn: ALL_EXPERTS,
  mind_recall: ALL_EXPERTS,
  mind_get: ALL_EXPERTS,
  mind_apply: ALL_EXPERTS,
  mind_update: ALL_EXPERTS,
  mind_reflect: ALL_EXPERTS,
  mind_synthesize: ALL_EXPERTS,
  mind_stats: ALL_EXPERTS,
  mind_review: Object.freeze(['polymer-reviewer']),
})

/** Resolve the live preset from the Agent's composed registry binding. */
export type MindPresetResolver = (exec: { readonly agent?: unknown }) => string | undefined

/**
 * Resolve the preset actually executing a tool call, from runtime attribution only:
 * live preset registry → committed session header. Arguments the model writes are never
 * consulted — a self-declared `preset` would let any session grant itself reviewer rights.
 * @param exec - tool execution context.
 * @param resolve - optional live registry lookup.
 * @returns the acting preset id, if any.
 */
export function mindActingPreset(
  exec: { readonly agent?: unknown },
  resolve?: MindPresetResolver,
): string | undefined {
  const live = resolve?.(exec)
  if (live !== undefined && live.length > 0) return live
  const agent = exec.agent as {
    readonly session?: { readonly header?: { readonly agentPreset?: unknown } }
  } | undefined
  const committed = agent?.session?.header?.agentPreset
  if (typeof committed === 'string' && committed.length > 0) return committed
  return undefined
}

/**
 * Whether `presetId` may invoke `tool`. Unknown presets are denied closed.
 * @param tool - mind tool name.
 * @param presetId - acting preset identity.
 * @returns true when the matrix allows the call.
 */
export function canUseMindTool(tool: string, presetId: string | undefined): boolean {
  const allowed = MIND_TOOL_PERMISSIONS[tool]
  if (allowed === undefined) return false
  if (presetId === undefined || presetId.length === 0) return false
  return allowed.includes(presetId)
}
