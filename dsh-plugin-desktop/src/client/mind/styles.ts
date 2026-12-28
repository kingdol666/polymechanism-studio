/** Namespaced SciBrain page styles, owned by the desktop client effect. */

const STYLE_ID = 'pm-mind-styles'

const CSS = `
body[data-pm-studio] .pm-mind-page {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 14px;
  height: 100%;
  min-height: 0;
  padding: 22px clamp(16px, 3vw, 40px) 28px;
  overflow: auto;
  color: var(--pm-text-1);
  background:
    radial-gradient(90% 380px at 100% 0%, var(--pm-brand-glow), transparent 70%),
    var(--pm-surface);
  font-family: var(--pm-font);
  font-size: 13px;
  line-height: 1.55;
  scrollbar-gutter: stable;
}
body[data-pm-studio] .pm-mind-page * { box-sizing: border-box; }
body[data-pm-studio] .pm-mind-page button,
body[data-pm-studio] .pm-mind-page input,
body[data-pm-studio] .pm-mind-page select,
body[data-pm-studio] .pm-mind-page textarea { font: inherit; color: inherit; }
body[data-pm-studio] .pm-mind-page :is(button, input, select, textarea):focus-visible {
  outline: 2px solid var(--pm-accent);
  outline-offset: 2px;
}
body[data-pm-studio] .pm-mind-header {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}
body[data-pm-studio] .pm-mind-eyebrow {
  display: flex; align-items: center; gap: 7px;
  margin: 0 0 4px;
  color: var(--pm-brand-ink);
  font-family: var(--pm-mono);
  font-size: 11px; font-weight: 600; letter-spacing: .04em;
}
body[data-pm-studio] .pm-mind-title {
  margin: 0;
  font-size: clamp(24px, 2.3vw, 32px); font-weight: 680; letter-spacing: -.035em; line-height: 1.15;
}
body[data-pm-studio] .pm-mind-subtitle { max-width: 760px; margin: 6px 0 0; color: var(--pm-text-2); }
body[data-pm-studio] .pm-mind-headeractions { display: flex; gap: 8px; align-items: center; }
body[data-pm-studio] .pm-mind-button {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  min-height: 30px; padding: 5px 12px;
  border: 1px solid var(--pm-border); border-radius: var(--pm-radius-control);
  background: var(--pm-surface); color: var(--pm-text-1); cursor: pointer;
  font-size: 13px; white-space: nowrap;
}
body[data-pm-studio] .pm-mind-button:hover { background: var(--pm-surface-hover); }
body[data-pm-studio] .pm-mind-button[data-kind="primary"] { background: var(--pm-brand); border-color: var(--pm-brand); color: var(--pm-on-brand); }
body[data-pm-studio] .pm-mind-button[data-kind="primary"]:hover { background: var(--pm-brand-strong); }
body[data-pm-studio] .pm-mind-button[data-kind="danger"] { color: var(--pm-refute); border-color: var(--pm-border-strong); }
body[data-pm-studio] .pm-mind-button:disabled { opacity: .55; cursor: not-allowed; }
body[data-pm-studio] .pm-mind-stats {
  display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 8px;
}
body[data-pm-studio] .pm-mind-stat {
  display: flex; flex-direction: column; gap: 1px;
  padding: 9px 12px;
  border: 1px solid var(--pm-border); border-radius: var(--pm-radius-card);
  background: var(--pm-surface-subtle);
}
body[data-pm-studio] .pm-mind-stat span { color: var(--pm-text-2); font-size: 11px; letter-spacing: .02em; }
body[data-pm-studio] .pm-mind-stat b { font-size: 20px; font-weight: 640; font-variant-numeric: tabular-nums; }
body[data-pm-studio] .pm-mind-stat small { color: var(--pm-text-3); font-size: 11px; }
body[data-pm-studio] .pm-mind-stat[data-tone="pending"] b { color: var(--pm-candidate); }
body[data-pm-studio] .pm-mind-stat[data-tone="learning"] { border-color: var(--pm-brand); }
body[data-pm-studio] .pm-mind-stat[data-tone="learning"] b { color: var(--pm-brand-ink); }
body[data-pm-studio] .pm-mind-tabs {
  display: flex; gap: 2px; padding: 3px;
  border: 1px solid var(--pm-border); border-radius: var(--pm-radius-card);
  background: var(--pm-surface-subtle); width: fit-content;
}
body[data-pm-studio] .pm-mind-tab {
  border: 0; background: transparent; cursor: pointer;
  padding: 5px 12px; border-radius: var(--pm-radius-control); color: var(--pm-text-2); font-size: 12px;
}
body[data-pm-studio] .pm-mind-tab[data-active] { background: var(--pm-surface); color: var(--pm-text-1); box-shadow: var(--pm-shadow-card); font-weight: 600; }
body[data-pm-studio] .pm-mind-banner {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 10px;
  padding: 8px 12px;
  border: 1px solid var(--pm-border-strong); border-radius: var(--pm-radius-control);
  background: var(--pm-surface-subtle);
}
body[data-pm-studio] .pm-mind-banner[data-tone="error"] { border-color: var(--pm-refute); color: var(--pm-refute); }
body[data-pm-studio] .pm-mind-banner[data-tone="ok"] { border-color: var(--pm-established); }
body[data-pm-studio] .pm-mind-split {
  display: grid; grid-template-columns: 320px minmax(0, 1fr); gap: 12px; min-height: 0;
}
body[data-pm-studio] .pm-mind-list, body[data-pm-studio] .pm-mind-detail {
  display: flex; flex-direction: column; gap: 8px;
  min-height: 0; max-height: 62vh; overflow: auto;
  padding: 10px;
  border: 1px solid var(--pm-border); border-radius: var(--pm-radius-card);
  background: var(--pm-surface);
}
body[data-pm-studio] .pm-mind-detail { padding: 14px 16px; }
body[data-pm-studio] .pm-mind-filters { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
body[data-pm-studio] .pm-mind-input, body[data-pm-studio] .pm-mind-select, body[data-pm-studio] .pm-mind-textarea {
  width: 100%; padding: 6px 8px;
  border: 1px solid var(--pm-border); border-radius: var(--pm-radius-control);
  background: var(--pm-surface-subtle);
}
body[data-pm-studio] .pm-mind-textarea { resize: vertical; min-height: 68px; font-family: var(--pm-font); line-height: 1.5; }
body[data-pm-studio] .pm-mind-search { grid-column: 1 / -1; }
body[data-pm-studio] .pm-mind-row {
  display: flex; flex-direction: column; gap: 3px;
  width: 100%; padding: 8px 9px; text-align: left;
  border: 1px solid var(--pm-border); border-radius: var(--pm-radius-card);
  background: var(--pm-surface); cursor: pointer;
}
body[data-pm-studio] .pm-mind-row:hover { background: var(--pm-surface-hover); }
body[data-pm-studio] .pm-mind-row[data-selected] { border-color: var(--pm-accent); background: var(--pm-brand-soft); }
body[data-pm-studio] .pm-mind-rowtitle { font-weight: 600; font-size: 13px; line-height: 1.35; }
body[data-pm-studio] .pm-mind-rowsummary { color: var(--pm-text-2); font-size: 12px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
body[data-pm-studio] .pm-mind-rowmeta { display: flex; flex-wrap: wrap; gap: 5px; align-items: center; }
body[data-pm-studio] .pm-mind-badge {
  display: inline-flex; align-items: center;
  padding: 1px 7px; border-radius: 999px;
  border: 1px solid var(--pm-border); background: var(--pm-surface-subtle);
  color: var(--pm-text-2); font-size: 11px; font-weight: 600; line-height: 1.5; white-space: nowrap;
}
body[data-pm-studio] .pm-mind-badge[data-type="paradigm"] { color: var(--pm-brand-ink); border-color: var(--pm-brand); }
body[data-pm-studio] .pm-mind-badge[data-type="experience"] { color: var(--pm-amber); border-color: var(--pm-amber); }
body[data-pm-studio] .pm-mind-badge[data-type="concept"] { color: var(--pm-violet); border-color: var(--pm-violet); }
body[data-pm-studio] .pm-mind-badge[data-type="skill"] { color: var(--pm-teal); border-color: var(--pm-teal); }
body[data-pm-studio] .pm-mind-badge[data-status="candidate"] { color: var(--pm-candidate); border-color: var(--pm-candidate); }
body[data-pm-studio] .pm-mind-badge[data-status="active"] { color: var(--pm-established); border-color: var(--pm-established); }
body[data-pm-studio] .pm-mind-badge[data-status="rejected"] { color: var(--pm-refute); border-color: var(--pm-refute); }
body[data-pm-studio] .pm-mind-badge[data-status="deprecated"] { color: var(--pm-text-3); border-style: dashed; }
body[data-pm-studio] .pm-mind-badge[data-kind="task"] { color: var(--pm-brand-ink); border-color: var(--pm-brand); }
body[data-pm-studio] .pm-mind-badge[data-kind="tool-error"], body[data-pm-studio] .pm-mind-badge[data-kind="gate-blocked"],
body[data-pm-studio] .pm-mind-badge[data-kind="experience-harmful"], body[data-pm-studio] .pm-mind-badge[data-kind="qc-flag"] { color: var(--pm-refute); border-color: var(--pm-refute); }
body[data-pm-studio] .pm-mind-badge[data-kind="tool-correction"], body[data-pm-studio] .pm-mind-badge[data-kind="hypothesis-settled"] { color: var(--pm-established); border-color: var(--pm-established); }
body[data-pm-studio] .pm-mind-badge[data-kind="user-correction-cue"], body[data-pm-studio] .pm-mind-badge[data-kind="gate-verdict"],
body[data-pm-studio] .pm-mind-badge[data-kind="permission-denied"] { color: var(--pm-amber); border-color: var(--pm-amber); }
body[data-pm-studio] .pm-mind-badge[data-state="pending"] { border-style: dashed; }
body[data-pm-studio] .pm-mind-badge[data-state="done"] { color: var(--pm-established); }
/* Learning trace: one card per captured signal; a pending one keeps its accent, a reflected one fades. */
body[data-pm-studio] .pm-mind-signals { display: flex; flex-direction: column; gap: 6px; }
body[data-pm-studio] .pm-mind-signal {
  display: flex; flex-direction: column; gap: 3px;
  padding: 8px 10px;
  border: 1px solid var(--pm-border); border-left-width: 3px;
  border-radius: var(--pm-radius-card);
  background: var(--pm-surface-subtle);
}
body[data-pm-studio] .pm-mind-signal[data-reflected] { opacity: .62; border-left-color: var(--pm-established); }
body[data-pm-studio] .pm-mind-signal[data-kind="tool-error"], body[data-pm-studio] .pm-mind-signal[data-kind="gate-blocked"] { border-left-color: var(--pm-refute); }
body[data-pm-studio] .pm-mind-signal[data-kind="tool-correction"], body[data-pm-studio] .pm-mind-signal[data-kind="hypothesis-settled"] { border-left-color: var(--pm-established); }
body[data-pm-studio] .pm-mind-signal[data-kind="user-correction-cue"], body[data-pm-studio] .pm-mind-signal[data-kind="gate-verdict"],
body[data-pm-studio] .pm-mind-signal[data-kind="qc-flag"], body[data-pm-studio] .pm-mind-signal[data-kind="permission-denied"] { border-left-color: var(--pm-amber); }
body[data-pm-studio] .pm-mind-signal[data-kind="task"] { border-left-color: var(--pm-brand); }
body[data-pm-studio] .pm-mind-signaldetail { -webkit-line-clamp: 4; white-space: pre-wrap; }
body[data-pm-studio] .pm-mind-detailhead { display: flex; justify-content: space-between; gap: 10px; align-items: flex-start; flex-wrap: wrap; }
body[data-pm-studio] .pm-mind-detailtitle { margin: 2px 0 0; font-size: 18px; font-weight: 660; line-height: 1.3; }
body[data-pm-studio] .pm-mind-detailactions { display: flex; gap: 6px; flex-wrap: wrap; }
body[data-pm-studio] .pm-mind-semantics { color: var(--pm-text-3); font-size: 11px; margin: 0; }
body[data-pm-studio] .pm-mind-field { display: flex; flex-direction: column; gap: 2px; }
body[data-pm-studio] .pm-mind-fieldlabel { color: var(--pm-text-3); font-size: 11px; font-weight: 600; letter-spacing: .02em; }
body[data-pm-studio] .pm-mind-fieldvalue { color: var(--pm-text-1); white-space: pre-wrap; }
body[data-pm-studio] .pm-mind-fieldvalue[data-muted] { color: var(--pm-text-2); }
body[data-pm-studio] .pm-mind-chips { display: flex; flex-wrap: wrap; gap: 4px; }
body[data-pm-studio] .pm-mind-chip {
  display: inline-flex; padding: 1px 7px; border-radius: 999px;
  background: var(--pm-surface-subtle); border: 1px solid var(--pm-border);
  color: var(--pm-text-2); font-size: 11px;
}
body[data-pm-studio] .pm-mind-ordered { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 2px; }
body[data-pm-studio] .pm-mind-ordered li { white-space: pre-wrap; }
body[data-pm-studio] .pm-mind-formgrid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 10px; }
body[data-pm-studio] .pm-mind-formgrid .pm-mind-span2 { grid-column: 1 / -1; }
body[data-pm-studio] .pm-mind-preview {
  margin: 0; padding: 10px 12px; max-height: 280px; overflow: auto;
  border: 1px solid var(--pm-border); border-radius: var(--pm-radius-control);
  background: var(--pm-surface-subtle); font-family: var(--pm-mono); font-size: 12px; line-height: 1.5; white-space: pre-wrap;
}
body[data-pm-studio] .pm-mind-empty {
  display: flex; flex-direction: column; gap: 4px; align-items: center; justify-content: center;
  padding: 28px 16px; text-align: center; color: var(--pm-text-2);
  border: 1px dashed var(--pm-border-strong); border-radius: var(--pm-radius-card);
}
body[data-pm-studio] .pm-mind-empty strong { color: var(--pm-text-1); font-size: 14px; }
body[data-pm-studio] .pm-mind-empty span { max-width: 420px; font-size: 12px; color: var(--pm-text-2); }
body[data-pm-studio] .pm-mind-modalbackdrop {
  position: fixed; inset: 0; z-index: 60;
  display: flex; align-items: center; justify-content: center;
  padding: 20px; background: rgba(10, 14, 22, .45);
}
body[data-pm-studio] .pm-mind-modal {
  display: flex; flex-direction: column; gap: 10px;
  width: min(720px, 100%); max-height: 86vh; overflow: auto;
  padding: 18px 20px;
  border: 1px solid var(--pm-border-strong); border-radius: var(--pm-radius-card);
  background: var(--pm-surface); box-shadow: var(--pm-shadow-float);
}
body[data-pm-studio] .pm-mind-modal h2 { margin: 0; font-size: 17px; font-weight: 640; }
body[data-pm-studio] .pm-mind-modal p { margin: 0; color: var(--pm-text-2); font-size: 12px; }
body[data-pm-studio] .pm-mind-picklist {
  display: flex; flex-direction: column; gap: 4px; max-height: 220px; overflow: auto;
  padding: 8px; border: 1px solid var(--pm-border); border-radius: var(--pm-radius-control); background: var(--pm-surface-subtle);
}
body[data-pm-studio] .pm-mind-pick {
  display: flex; gap: 8px; align-items: flex-start; padding: 4px 6px; border-radius: 6px; cursor: pointer;
}
body[data-pm-studio] .pm-mind-pick:hover { background: var(--pm-surface-hover); }
body[data-pm-studio] .pm-mind-pickorder { color: var(--pm-brand-ink); font-family: var(--pm-mono); font-size: 11px; min-width: 18px; }
body[data-pm-studio] .pm-mind-structure { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
body[data-pm-studio] .pm-mind-card {
  display: flex; flex-direction: column; gap: 6px;
  padding: 12px 14px; border: 1px solid var(--pm-border); border-radius: var(--pm-radius-card); background: var(--pm-surface);
}
body[data-pm-studio] .pm-mind-card h3 { margin: 0; font-size: 12px; font-weight: 600; color: var(--pm-text-2); letter-spacing: .02em; }
body[data-pm-studio] .pm-mind-carditem { display: flex; flex-direction: column; gap: 2px; padding: 6px 0; border-top: 1px solid var(--pm-border); }
body[data-pm-studio] .pm-mind-carditem:first-of-type { border-top: 0; padding-top: 0; }
body[data-pm-studio] .pm-mind-carditem strong { font-size: 13px; }
body[data-pm-studio] .pm-mind-carditem span { color: var(--pm-text-2); font-size: 12px; }
body[data-pm-studio] .pm-mind-history { display: flex; flex-direction: column; gap: 3px; font-size: 12px; color: var(--pm-text-2); }
body[data-pm-studio] .pm-mind-history code { font-family: var(--pm-mono); color: var(--pm-text-1); }
@media (max-width: 1080px) {
  body[data-pm-studio] .pm-mind-stats { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  body[data-pm-studio] .pm-mind-split { grid-template-columns: 1fr; }
  body[data-pm-studio] .pm-mind-structure { grid-template-columns: 1fr; }
  body[data-pm-studio] .pm-mind-list, body[data-pm-studio] .pm-mind-detail { max-height: none; }
}
`

/** Inject the SciBrain stylesheet once; returns a disposer. */
export function installMindStyles(): () => void {
  if (typeof document === 'undefined') return () => {}
  if (document.getElementById(STYLE_ID) !== null) return () => {}
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.dataset.plugin = 'dsh-plugin-desktop'
  style.dataset.pluginCss = 'dsh-plugin-desktop/mind'
  style.textContent = CSS
  document.head.appendChild(style)
  return () => { style.remove() }
}
