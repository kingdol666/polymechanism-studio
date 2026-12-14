/** Scoped presentation for the Stable research desk and its conversation dock launcher. */

/** Append to the desktop-owned Studio stylesheet and remove with its existing effect. */
export const PM_WORKBENCH_VISUAL_CSS = `
.dshDesktopPmWbLauncher,
.dshDesktopPmWbDialog,
.dshDesktopPmWbDesk {
  color: var(--pm-text-1);
  font: 400 13px/20px var(--pm-font);
  font-variant-numeric: tabular-nums;
}
.dshDesktopPmWbLauncher {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin-block: 6px;
}
.dshDesktopPmWbLauncher button {
  gap: 8px;
  border-color: var(--pm-border-strong);
  border-radius: 999px;
  background: var(--pm-surface);
  box-shadow: 0 1px 2px rgba(18, 21, 28, .04);
  transition: border-color 140ms ease, background-color 140ms ease, transform 140ms ease;
}
.dshDesktopPmWbLauncher button:hover {
  border-color: color-mix(in srgb, var(--pm-brand) 46%, var(--pm-border));
  background: var(--pm-brand-soft);
  color: var(--pm-brand-ink);
  transform: translateY(-1px);
}
.dshDesktopPmWbLauncher > span { font-size: 11px; color: var(--pm-text-2); }
.dshDesktopPmWbDialog {
  box-sizing: border-box;
  position: fixed;
  padding: 0;
  max-width: none;
  max-height: none;
  margin: auto;
  inline-size: min(1240px, calc(100% - 40px));
  block-size: min(860px, calc(100% - 40px));
  overflow: hidden;
  border: 1px solid var(--pm-border-strong);
  border-radius: 14px;
  background: var(--pm-surface);
  box-shadow: 0 24px 70px rgba(18, 21, 28, .28), 0 2px 8px rgba(18, 21, 28, .12);
}
.dshDesktopPmWbDialog::backdrop { background: color-mix(in srgb, var(--pm-text-1) 42%, transparent); backdrop-filter: blur(3px); }
body[data-pm-theme="dark"] .dshDesktopPmWbDialog::backdrop { background: color-mix(in srgb, var(--pm-surface) 70%, transparent); }
.dshDesktopPmWbDesk {
  box-sizing: border-box;
  container: pm-workbench / inline-size;
  display: flex;
  flex-direction: column;
  inline-size: 100%;
  block-size: 100%;
  min-inline-size: 0;
  min-block-size: 0;
  overflow: hidden;
  overflow-wrap: anywhere;
  background: var(--pm-surface);
}
.dshDesktopPmWbDesk *, .dshDesktopPmWbDesk *::before { box-sizing: border-box; }
.dshDesktopPmWbDesk :where(h1,h2,h3,h4,p,dl,dd,ol) { margin: 0; }
.dshDesktopPmWbDesk :where(code,pre,time) { font-family: var(--pm-mono); }
.dshDesktopPmWbDesk svg, .dshDesktopPmWbLauncher svg { flex: none; stroke-width: 1.75; }
.dshDesktopPmWbDesk :where(button,select,a,summary,[tabindex]):focus-visible,
.dshDesktopPmWbLauncher button:focus-visible {
  outline: 2px solid var(--pm-accent, var(--pm-brand));
  outline-offset: 2px;
}
.dshDesktopPmWbDesk :where(button,select), .dshDesktopPmWbLauncher button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  max-width: 100%;
  min-height: 30px;
  padding: 4px 9px;
  border: 1px solid var(--pm-border-strong);
  border-radius: 7px;
  background: var(--pm-surface);
  color: var(--pm-text-1);
  font: inherit;
  cursor: pointer;
  transition: background-color 130ms ease, border-color 130ms ease, color 130ms ease;
}
.dshDesktopPmWbDesk :where(button,select):not(:disabled):hover,
.dshDesktopPmWbLauncher button:hover { background: var(--pm-surface-hover); }
.dshDesktopPmWbDesk select:disabled { cursor: default; color: var(--pm-text-2); }
.dshDesktopPmWbToolbar,
.dshDesktopPmWbContext,
.dshDesktopPmWbTabs {
  padding-inline: 18px;
  border-block-end: 1px solid var(--pm-border);
}
.dshDesktopPmWbToolbar {
  background:
    radial-gradient(120% 160% at 0% 0%, var(--pm-brand-glow), transparent 55%),
    var(--pm-surface);
}
.dshDesktopPmWbToolbar,
.dshDesktopPmWbControls,
.dshDesktopPmWbContext,
.dshDesktopPmWbTabs {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 10px;
}
.dshDesktopPmWbToolbar { justify-content: space-between; padding-block: 12px; }
.dshDesktopPmWbToolbar h2 { display: flex; align-items: center; gap: 8px; font-size: 13.5px; font-weight: 660; letter-spacing: -0.01em; }
.dshDesktopPmWbControls { flex: 0 1 auto; min-inline-size: 0; }
.dshDesktopPmWbControls select { display: block; max-width: min(380px, 100%); height: 32px; text-overflow: ellipsis; font-size: 12.5px; }
.dshDesktopPmWbContext { padding-block: 7px; background: var(--pm-surface-subtle); color: var(--pm-text-2); font-size: 12px; }
.dshDesktopPmWbContext strong { color: var(--pm-text-1); font-weight: 620; }
.dshDesktopPmWbContext > span:not(.dshDesktopPmWbBadge) { font-size: 12px; }
.dshDesktopPmWbContext > span:not(.dshDesktopPmWbBadge) b { color: var(--pm-text-1); }
.dshDesktopPmWbTabs { padding-block: 9px 0; gap: 2px; border-block-end: 0; }
.dshDesktopPmWbTabs button {
  position: relative;
  min-height: 34px;
  padding: 5px 11px 9px;
  border: 0;
  border-radius: 7px 7px 0 0;
  background: transparent;
  color: var(--pm-text-2);
  font-size: 12.5px;
  font-weight: 550;
}
.dshDesktopPmWbTabs button:hover { background: var(--pm-surface-hover); color: var(--pm-text-1); }
.dshDesktopPmWbTabs button[aria-pressed="true"] {
  background: var(--pm-brand-soft);
  color: var(--pm-brand-ink);
  font-weight: 660;
}
.dshDesktopPmWbTabs button[aria-pressed="true"]::after {
  content: "";
  position: absolute;
  inset-inline: 10px;
  inset-block-end: 3px;
  height: 2px;
  border-radius: 2px;
  background: var(--pm-brand);
}
.dshDesktopPmWbTabs button span {
  display: inline-grid;
  place-items: center;
  min-inline-size: 18px;
  height: 18px;
  padding-inline: 4px;
  border-radius: 999px;
  background: var(--pm-surface-hover);
  color: var(--pm-text-2);
  font: 600 10.5px/1 var(--pm-mono);
}
.dshDesktopPmWbTabs button[aria-pressed="true"] span { background: color-mix(in srgb, var(--pm-brand) 16%, transparent); color: var(--pm-brand-ink); }
.dshDesktopPmWbBody {
  flex: 1 1 auto;
  min-block-size: 0;
  overflow: auto;
  padding: clamp(14px, 2cqi, 24px) clamp(14px, 2.4cqi, 28px) 28px;
  border-block-start: 1px solid var(--pm-border);
  background:
    radial-gradient(circle at 1px 1px, color-mix(in srgb, var(--pm-border) 75%, transparent) 1px, transparent 0) 0 0 / 22px 22px,
    var(--pm-surface-subtle);
  scrollbar-gutter: stable;
}
.dshDesktopPmWbBody:focus-visible { outline-offset: -2px; }
.dshDesktopPmWbColumnStack { display: grid; gap: 14px; }
.dshDesktopPmWbOverview { display: grid; gap: 16px; }
.dshDesktopPmWbHero {
  display: grid;
  gap: 10px;
  padding: clamp(18px, 3cqi, 30px);
  border: 1px solid var(--pm-border-strong);
  border-radius: 12px;
  background:
    radial-gradient(120% 180% at 100% 0%, color-mix(in srgb, var(--pm-brand) 10%, transparent), transparent 52%),
    var(--pm-surface);
  box-shadow: 0 1px 2px rgba(18, 21, 28, .04), 0 14px 36px rgba(18, 21, 28, .07);
}
.dshDesktopPmWbHero h1 { font-size: clamp(22px, 2.7cqi, 32px); line-height: 1.16; font-weight: 680; letter-spacing: -.026em; text-wrap: balance; }
.dshDesktopPmWbHero > p:not(.dshDesktopPmWbEyebrow) { max-width: 62ch; color: var(--pm-text-2); white-space: pre-wrap; font-size: 13.5px; line-height: 1.55; }
.dshDesktopPmWbEyebrow { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; color: var(--pm-text-2); font-size: 11px; font-weight: 650; letter-spacing: .02em; }
.dshDesktopPmWbMeta { display: flex; flex-wrap: wrap; gap: 8px 28px; padding-block-start: 12px; margin-block-start: 4px; border-block-start: 1px solid var(--pm-border); }
.dshDesktopPmWbMeta > div { display: grid; gap: 2px; }
.dshDesktopPmWbMeta dt, .dshDesktopPmWbRecords dt { color: var(--pm-text-2); font-size: 11px; }
.dshDesktopPmWbMeta dd { font-weight: 550; }
.dshDesktopPmWbKpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; padding-block-start: 12px; border-block-start: 1px solid var(--pm-border); }
.dshDesktopPmWbKpi {
  display: grid;
  justify-items: start;
  gap: 2px;
  padding: 11px 13px;
  border: 1px solid var(--pm-border);
  border-radius: 10px;
  background: var(--pm-surface);
  text-align: start;
  cursor: pointer;
  transition: border-color 140ms ease, transform 140ms ease, box-shadow 140ms ease;
  box-shadow: 0 1px 2px rgba(18, 21, 28, .04);
}
button.dshDesktopPmWbKpi:hover { border-color: color-mix(in srgb, var(--pm-brand) 42%, var(--pm-border)); transform: translateY(-1px); box-shadow: 0 8px 22px rgba(18, 21, 28, .08); }
.dshDesktopPmWbKpi > span { color: var(--pm-text-2); font-size: 11px; font-weight: 600; letter-spacing: .03em; }
.dshDesktopPmWbKpi > b { color: var(--pm-text-1); font: 650 26px/1.1 var(--pm-font); font-variant-numeric: tabular-nums; letter-spacing: -.02em; }
.dshDesktopPmWbKpi > small { color: var(--pm-text-3); font-size: 10.5px; }
.dshDesktopPmWbKpi[data-tone="evidence"] { border-block-start: 3px solid var(--pm-evidence); }
.dshDesktopPmWbKpi[data-tone="hypotheses"] { border-block-start: 3px solid var(--pm-candidate); }
.dshDesktopPmWbKpi[data-tone="mechanism"] { border-block-start: 3px solid var(--pm-established); }
.dshDesktopPmWbKpi[data-tone="ledger"] { border-block-start: 3px solid var(--pm-teal); cursor: default; }
.dshDesktopPmWbColumns { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr); gap: 14px; align-items: start; }
.dshDesktopPmWbPanel {
  min-inline-size: 0;
  border: 1px solid var(--pm-border-strong);
  border-radius: 10px;
  background: var(--pm-surface);
  box-shadow: 0 1px 2px rgba(18, 21, 28, .04);
  overflow: hidden;
}
.dshDesktopPmWbPanelHead { padding: 11px 14px; border-block-end: 1px solid var(--pm-border); background: var(--pm-surface); }
.dshDesktopPmWbPanelHead h3, .dshDesktopPmWbNext h4 { font-size: 12.5px; line-height: 16px; font-weight: 660; letter-spacing: -.005em; }
.dshDesktopPmWbPanelHead p, .dshDesktopPmWbNext > p, .dshDesktopPmWbInspection > p { margin-block-start: 4px; color: var(--pm-text-2); font-size: 12px; line-height: 1.5; }
.dshDesktopPmWbPanelBody { display: grid; gap: 12px; padding: 14px; }
.dshDesktopPmWbWorkflow { padding: 6px 8px 8px; list-style: none; }
.dshDesktopPmWbWorkflow li { display: grid; grid-template-columns: 34px minmax(0, 1fr); align-items: center; gap: 6px; padding-block: 2px; }
.dshDesktopPmWbWorkflow li + li { border-block-start: 1px solid var(--pm-border); }
.dshDesktopPmWbStep { color: var(--pm-text-3); font: 600 11px/16px var(--pm-mono); letter-spacing: .04em; }
.dshDesktopPmWbWorkflow button { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 10px; width: 100%; padding: 9px 8px; border-color: transparent; border-radius: 8px; background: transparent; text-align: start; }
.dshDesktopPmWbWorkflow button:hover { background: var(--pm-surface-hover); }
.dshDesktopPmWbWorkflow button strong { font-weight: 620; }
.dshDesktopPmWbWorkflow button small { display: block; margin-block-start: 1px; font-size: 11px; color: var(--pm-text-2); }
.dshDesktopPmWbBadge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  padding: 1px 7px;
  border: 1px solid var(--pm-border-strong);
  border-radius: 999px;
  color: var(--pm-text-1);
  background: var(--pm-surface-subtle);
  font-size: 11px;
  line-height: 17px;
  font-weight: 600;
  white-space: nowrap;
}
.dshDesktopPmWbBadge[data-tone] { border-inline-start-width: 3px; }
.dshDesktopPmWbBadge:is([data-tone="supports"],[data-tone="supported"],[data-tone="approved"]) { border-inline-start-color: var(--pm-evidence); }
.dshDesktopPmWbBadge:is([data-tone="refutes"],[data-tone="refuted"],[data-tone="disputed"],[data-tone="rejected"]) { border-inline-start-color: var(--pm-refute); }
.dshDesktopPmWbBadge:is([data-tone="candidate"],[data-tone="conditional"],[data-tone="under_test"]) { border-inline-start-color: var(--pm-candidate); }
.dshDesktopPmWbBadge[data-tone="established"] { border-inline-start-color: var(--pm-established); }
.dshDesktopPmWbBadge[data-tone="pending"] { border-inline-start-color: var(--pm-pending); }
.dshDesktopPmWbRecords > div { display: grid; grid-template-columns: minmax(0, .65fr) minmax(0, 1fr); gap: 8px; padding-block: 5px; border-block-start: 1px solid var(--pm-border); }
.dshDesktopPmWbRecords dd { font-variant-numeric: tabular-nums; }
.dshDesktopPmWbHash { overflow-wrap: anywhere; font-size: 11.5px; color: var(--pm-text-2); }
.dshDesktopPmWbNext { border-block-start: 1px solid var(--pm-border); padding-block-start: 10px; }
.dshDesktopPmWbActions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-block-start: 8px; }
.dshDesktopPmWbActions > span { font-size: 11px; color: var(--pm-text-2); }
.dshDesktopPmWbActions button:first-of-type { background: var(--pm-brand-soft); color: var(--pm-brand-ink); border-color: color-mix(in srgb, var(--pm-brand) 36%, var(--pm-border)); }
.dshDesktopPmWbActions button:first-of-type:hover { background: color-mix(in srgb, var(--pm-brand) 16%, var(--pm-surface)); }
.dshDesktopPmWbTable { width: 100%; table-layout: fixed; border-collapse: collapse; text-align: start; }
.dshDesktopPmWbTable th, .dshDesktopPmWbTable td { padding: 8px 10px; text-align: start; vertical-align: top; }
.dshDesktopPmWbTable thead { color: var(--pm-text-2); font-size: 11px; letter-spacing: .02em; }
.dshDesktopPmWbTable thead th:first-child { width: 28%; }
.dshDesktopPmWbTable thead th:last-child { width: 19%; }
.dshDesktopPmWbTable tbody tr { border-block-start: 1px solid var(--pm-border); transition: background-color 120ms ease; }
.dshDesktopPmWbTable tbody tr:hover { background: color-mix(in srgb, var(--pm-surface-hover) 70%, transparent); }
.dshDesktopPmWbTable tbody tr[data-selected="true"] { background: var(--pm-brand-soft); box-shadow: inset 3px 0 0 var(--pm-brand); }
.dshDesktopPmWbTable button { padding-inline: 5px; font-size: 11px; overflow-wrap: anywhere; }
.dshDesktopPmWbTable button[aria-pressed="true"] { border-color: var(--pm-accent, var(--pm-brand)); color: var(--pm-brand-ink); }
.dshDesktopPmWbClaim { font-weight: 650; white-space: pre-wrap; line-height: 1.55; }
.dshDesktopPmWbPanelBody a { display: inline-flex; align-items: center; gap: 5px; justify-self: start; color: var(--pm-brand-ink); text-decoration: underline; text-underline-offset: 3px; }
.dshDesktopPmWbPayload { padding: 9px 10px; border: 1px solid var(--pm-border); border-radius: 8px; background: var(--pm-surface-subtle); }
.dshDesktopPmWbPayload summary { cursor: pointer; font-weight: 600; }
.dshDesktopPmWbPayload pre { margin: 6px 0 0; white-space: pre-wrap; font-size: 12px; line-height: 1.5; }
.dshDesktopPmWbList { display: grid; gap: 10px; }
.dshDesktopPmWbList > article {
  padding: 13px 15px;
  border: 1px solid var(--pm-border-strong);
  border-radius: 10px;
  background: var(--pm-surface);
  box-shadow: 0 1px 2px rgba(18, 21, 28, .04);
  content-visibility: auto;
  contain-intrinsic-size: auto 96px;
}
.dshDesktopPmWbList article header { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-block-end: 4px; }
.dshDesktopPmWbList article h3 { font-size: 13px; }
.dshDesktopPmWbList article p { white-space: pre-wrap; line-height: 1.55; }
.dshDesktopPmWbList > .dshDesktopPmWbPanelHead { padding: 4px 2px 8px; border: 0; background: transparent; box-shadow: none; }
.dshDesktopPmWbMuted { color: var(--pm-text-2); }
.dshDesktopPmWbCard { padding: 0 !important; }
.dshDesktopPmWbCard > header {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 8px;
  padding: 11px 13px;
  margin: 0 !important;
}
.dshDesktopPmWbCardToggle {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 30px;
  padding: 3px 6px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  text-align: start;
  font-weight: 650;
  color: var(--pm-text-1);
}
.dshDesktopPmWbCardToggle:hover { background: var(--pm-surface-hover); }
.dshDesktopPmWbCardToggle strong { font-weight: 640; }
.dshDesktopPmWbCardToggle code { color: var(--pm-text-2); font-size: 11px; }
.dshDesktopPmWbCardChips { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 5px; }
.dshDesktopPmWbCardSummary { padding: 0 42px 12px; margin: 0 !important; color: var(--pm-text-2); font-size: 12.5px; line-height: 1.55; }
.dshDesktopPmWbCardBody { padding: 0 15px; margin-block-end: 8px !important; }
.dshDesktopPmWbCard[data-open="true"] .dshDesktopPmWbCardBody { padding-block-start: 4px; }
.dshDesktopPmWbCard .dshDesktopPmWbToolList { padding-inline: 15px; }
.dshDesktopPmWbCard .dshDesktopPmWbActions { padding: 0 15px 13px; }
.dshDesktopPmWbToolList { padding: 8px 14px; }
.dshDesktopPmWbToolList > div { display: grid; grid-template-columns: minmax(0, 132px) minmax(0, 1fr); gap: 8px; padding-block: 6px; }
.dshDesktopPmWbToolList > div + div { border-block-start: 1px solid var(--pm-border); }
.dshDesktopPmWbToolList dt { color: var(--pm-text-2); font-size: 11px; }
.dshDesktopPmWbToolList dd { min-width: 0; overflow-wrap: anywhere; }
.dshDesktopPmWbNotice, .dshDesktopPmWbLoading {
  padding: 13px 14px;
  border: 1px solid var(--pm-border);
  border-radius: 10px;
  background: var(--pm-surface);
}
.dshDesktopPmWbBody > .dshDesktopPmWbNotice { margin-block-end: 12px; }
.dshDesktopPmWbPanel > .dshDesktopPmWbNotice { margin: 0; border: 0; }
.dshDesktopPmWbNotice h3 { font-size: 13px; }
.dshDesktopPmWbNotice[role="alert"] { border-inline-start: 3px solid var(--pm-refute); }
.dshDesktopPmWbNotice button { margin-block-start: 8px; }
.dshDesktopPmWbLoading div { display: grid; gap: 6px; padding-block-start: 8px; }
.dshDesktopPmWbLoading i { height: 10px; width: 65%; border-radius: 6px; background: var(--pm-surface-hover); animation: pm-wb-pulse 1.4s ease-in-out infinite; }
.dshDesktopPmWbLoading i:nth-child(2) { width: 52%; animation-delay: 160ms; }
.dshDesktopPmWbLoading i:nth-child(3) { width: 59%; animation-delay: 320ms; }
@keyframes pm-wb-pulse { 0%, 100% { opacity: .55 } 50% { opacity: 1 } }

/* Evidence distribution strip */
.dshDesktopPmWbStats {
  display: grid;
  gap: 8px;
  padding: 11px 14px;
  border: 1px solid var(--pm-border-strong);
  border-radius: 10px;
  background: var(--pm-surface);
  box-shadow: 0 1px 2px rgba(18, 21, 28, .04);
}
.dshDesktopPmWbStatsBar {
  display: flex;
  height: 8px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--pm-surface-hover);
}
.dshDesktopPmWbStatsBar span[data-tone="supports"] { background: var(--pm-evidence); }
.dshDesktopPmWbStatsBar span[data-tone="neutral"] { background: color-mix(in srgb, var(--pm-text-2) 45%, var(--pm-surface)); }
.dshDesktopPmWbStatsBar span[data-tone="refutes"] { background: var(--pm-refute); }
.dshDesktopPmWbStatsLegend { display: flex; flex-wrap: wrap; gap: 6px 16px; color: var(--pm-text-2); font-size: 11.5px; }
.dshDesktopPmWbStatsLegend span { display: inline-flex; align-items: center; gap: 5px; }
.dshDesktopPmWbStatsLegend i { width: 7px; height: 7px; border-radius: 2px; background: currentColor; }
.dshDesktopPmWbStatsLegend span[data-tone="supports"] { color: var(--pm-evidence); }
.dshDesktopPmWbStatsLegend span[data-tone="neutral"] { color: var(--pm-text-3); }
.dshDesktopPmWbStatsLegend span[data-tone="refutes"] { color: var(--pm-refute); }
.dshDesktopPmWbStatsLegend span[data-tone="strong"] { color: var(--pm-text-1); }
.dshDesktopPmWbStatsLegendStrength { padding-block-start: 6px; border-block-start: 1px solid var(--pm-border); }
.dshDesktopPmWbStatsLegendStrength span:first-child { color: var(--pm-text-2); }

/* Mechanism graph */
.dshDesktopPmWbGraphWrap {
  overflow-x: auto;
  padding: 12px 14px 10px;
  border: 1px solid var(--pm-border-strong);
  border-radius: 10px;
  background: var(--pm-surface);
  box-shadow: 0 1px 2px rgba(18, 21, 28, .04);
}
.dshDesktopPmWbGraph { display: block; width: 100%; min-width: 680px; height: auto; }
.dshDesktopPmWbGraphEdge { fill: none; stroke: var(--pm-border-strong); stroke-width: 1.4; opacity: .8; }
.dshDesktopPmWbGraphEdge[data-applicability="established"] { stroke: var(--pm-established); opacity: 1; stroke-width: 1.8; }
.dshDesktopPmWbGraphEdge[data-relation="decreases"] { stroke-dasharray: 5 4; }
.dshDesktopPmWbGraphNode circle { stroke: var(--pm-surface); stroke-width: 2; }
.dshDesktopPmWbGraphNode text { fill: var(--pm-text-1); font: 550 10.5px/1 var(--pm-font); }
.dshDesktopPmWbGraphLegend { display: flex; flex-wrap: wrap; gap: 6px 14px; padding-block-start: 8px; color: var(--pm-text-2); font-size: 11px; }
.dshDesktopPmWbGraphLegend span { display: inline-flex; align-items: center; gap: 5px; }
.dshDesktopPmWbGraphLegend i { width: 8px; height: 8px; border-radius: 50%; }

@media (max-width: 1024px) {
  .dshDesktopPmWbDialog { inline-size: calc(100% - 24px); block-size: calc(100% - 24px); }
}
@media (prefers-reduced-motion: reduce) {
  .dshDesktopPmWbDesk *, .dshDesktopPmWbLauncher * { transition: none !important; animation: none !important; }
}
@container pm-workbench (max-width: 860px) {
  .dshDesktopPmWbKpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@container pm-workbench (max-width: 760px) {
  .dshDesktopPmWbColumns { grid-template-columns: minmax(0, 1fr); gap: 12px; }
}
@container pm-workbench (max-width: 480px) {
  .dshDesktopPmWbToolbar, .dshDesktopPmWbContext, .dshDesktopPmWbTabs { padding-inline: 10px; }
  .dshDesktopPmWbControls { flex-basis: 100%; }
  .dshDesktopPmWbToolList > div { grid-template-columns: minmax(0, 1fr); gap: 2px; }
}
`
