# ai-slop-cleaner report — SciBrain change set (plugins/research-mind, dsh-plugin-desktop client mind, persona/presets)

Scope: files changed for SciBrain (uncommitted, vs HEAD). Behavior locked by tests before each pass; one smell per pass; targeted verification after each pass.

## Changed files
- plugins/research-mind/src/signals.ts — flat `diffKeys` replaced by `argumentChanges` (deep argument diff, bounded); `thrownCode` classifies schema rejections (`MISSING_*` / `INVALID_<PATH>`) and subagent allowlist rejections (`TOOL_NOT_ALLOWED`); `invalidArgument`; `AwaitingFailure` named type; `ArgumentChange`.
- plugins/research-mind/src/capture.ts, episodes.ts, consolidate.ts, service.ts — carry `changedKeys`/`fixedValues`/`context.scope`; one `proceduralChange` wording rule ("only what the signal shows"); `readUnits` shared by parse + explain; truncation salvage; `note` reasons.
- plugins/research-mind/src/atomic.ts (new) — `replaceFile` (retry of transient Windows rename failures), used by vault.ts and episodes.ts (was two copies of temp+rename).
- plugins/research-mind/src/runtime.ts — in-flight guard for consolidation, `states` pruned on dispose, outcome logs for every exit path, JSDoc.
- plugins/research-mind/src/index.ts — console logger with one prefix (Cordis logger has no exporter in the app).
- plugins/research-mind/src/permissions.ts, tools.ts — no model-supplied `preset`/`actor`; `authorize(tool, exec, resolve)`; actor fixed to `preset:<id>`.
- plugins/research-mind/tests/*.spec.ts (13 files, 91 tests), dsh-plugin-desktop/src/client/mind/{data.ts,MindPage.tsx}, docs/polymechanism/13, docs/polymechanism/acceptance/2026-12-28-scibrain-ustc-run.md, presets/polymer-*.patch.yml.

## Simplifications
- Dead code deleted: `REFLECTABLE_KINDS`, `currentDigest`, `rootOf`, `CorrectionPairing.awaiting`, flat `diffKeys`, `AuthArgs`, `COMMON_PARAMS`, the `ctx.logger` shim, duplicate `oneLine`.
- Duplicates removed: `markCited` reused by `learn()`; `clearTimer` shared by schedule/dispose; `replaceFile` extracted from vault + episodes; `readUnits` parsed once and `distilUnits` shared by `parseConsolidation` and `consolidate`; procedural draft common fields spread once (`common`) instead of four near-identical blocks.
- Naming/error handling: `thrownCode` makes the error key the lesson; silent exits of `consolidateRoot` now say why (no route / no llm / nothing pending / model declined / unusable JSON / cut off at token limit / drafts rejected); the in-flight claim happens before the first `await`.
- Test reinforcement: `until()` replaces fixed sleeps (5 s budget); regression tests for each real-run defect (nested argument fix, INVALID_<PATH>, allowlist rejection, truncated JSON salvage, forged preset/actor, rename retry, one-consolidation-at-a-time with rerun, disposed-state pruning).

## Behavior lock / verification run
- plugins/research-mind: vitest 13 files 91/91 (8 consecutive full-suite runs green), `tsc --noEmit` 0 errors.
- plugins/pm-research: vitest 20 files 75/75.
- dsh-plugin-desktop focused: 9 files 192/192; full `yarn build` EXIT=0.
- `verify:profile` EXIT=0, `verify:agent-team` EXIT=0, `check:desktop-variants` EXIT=0 (427 files aligned Next/Beta).
- Real app (dev Electron, CDP 9337, ustc/qwen-flash): sessions A (learn), B (apply in another expert), C5 (sleep consolidation without any mind_ call) produced the expected units; see docs/polymechanism/acceptance/2026-12-28-scibrain-ustc-run.md.

## Remaining risks
- SciBrain protocol paragraph is repeated per persona (×6 in cordis.patch.yml, ×6 presets): YAML patches cannot share a constant; the full protocol lives once in skills/research-mind/SKILL.md and both forms point to it.
- agent-team-seed.ts upgrade stages repeat the pre-existing "pristine subset gate" shape (older stages untouched to keep the diff minimal).
- Episode files are never pruned (one per root session, ≤400 signals); overview stats read all files — documented in docs 13 §12.9.
- Timing-sensitive runtime tests are now condition-based (5 s budget); one unexplained failure of the capture test was seen once in 20+ runs and could not be reproduced.
- `stringList`-style coercion helpers exist in tools.ts, vault.ts and episodes.ts (two of them pre-existing; semantics differ: trimmed vs. non-empty), left as is.
- Salvage of a cut-off answer keys on the first `"units"` occurrence; prose containing that token before the JSON would degrade the salvage to nothing (safe, unlikely: the prompt forbids prose).
- Stable only: Beta/Next variants not mirrored (fork-transition rule in AGENT.md §7; "beta mirror pending").
- `harmful` feedback and skill synthesis (loop ⑥) were not exercised in the real run; covered by unit tests only.
