/**
 * PolyMechanism Studio design layer.
 *
 * Upstream paints its own CSS-module components; this sheet adds the product
 * tokens and restyles only the surfaces named by the design handoff
 * (`docs/polymechanism/design/`). Selectors avoid upstream hash prefixes by
 * matching stable class suffixes and data attributes, so an upstream rebuild
 * does not silently drop the theme. Every rule is scoped to a Desktop shell
 * mode, which also keeps an ordinary browser preview untouched.
 */

import { PM_WORKBENCH_VISUAL_CSS } from './workbench-visual.ts'

const STYLE_ID = 'pm-studio-design-styles'

const CSS = `
body[data-pm-studio] {
  --pm-brand: #254eb0;
  --pm-brand-strong: #1c3e92;
  --pm-brand-soft: #e9effc;
  --pm-brand-ink: #23468f;
  --pm-on-brand: #ffffff;
  --pm-accent: var(--pm-brand);
  --pm-brand-glow: rgba(37, 78, 176, 0.12);

  --pm-surface: #ffffff;
  --pm-surface-subtle: #f6f8fc;
  --pm-surface-rail: #eff3f9;
  --pm-surface-hover: #e7eef7;
  --pm-text-1: #16223a;
  --pm-text-2: #44546b;
  --pm-text-3: #526382;
  --pm-border: #dbe3ee;
  --pm-border-strong: #bccadb;
  --pm-radius-control: 6px;
  --pm-radius-card: 8px;
  --pm-floating-shadow: 0 12px 32px rgba(24, 35, 55, 0.16);

  --pm-teal: #0e9f87;
  --pm-teal-soft: #e5f6f1;
  --pm-amber: #b07610;
  --pm-amber-soft: #fbf2df;
  --pm-rose: #c94b5b;
  --pm-violet: #7a66e0;

  /* Semantic layer (docs 07 §2.1). Literals live only in this token block;
     components consume the named token, never a colour. */
  --pm-evidence: var(--pm-teal);
  --pm-refute: var(--pm-rose);
  --pm-candidate: var(--pm-amber);
  --pm-established: var(--pm-brand);
  --pm-pending: var(--pm-violet);
  --pm-series-1: #4c8dff;
  --pm-series-2: #23b58a;
  --pm-series-3: #e8833a;
  --pm-series-4: #b968e0;
  --pm-series-5: #e0c341;
  --pm-series-6: #3fb6d8;
  --pm-series-7: #d95f6e;
  --pm-series-8: #6fbf5a;
  --pm-series-9: #8a8fe8;
  --pm-series-10: #b08968;

  --pm-shadow-card: 0 1px 2px rgba(18, 21, 28, 0.04), 0 10px 28px rgba(18, 21, 28, 0.07);
  --pm-shadow-float: 0 8px 20px rgba(18, 21, 28, 0.10), 0 1px 2px rgba(18, 21, 28, 0.05);
  --pm-font: "Inter", "SF Pro Text", "Segoe UI Variable Text", "Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
  --pm-mono: "JetBrains Mono", "SFMono-Regular", Consolas, "Liberation Mono", monospace;
}

body[data-pm-studio][data-pm-theme="dark"] {
  --pm-brand: #9bb7ff;
  --pm-brand-strong: #b8cdff;
  --pm-brand-soft: #233351;
  --pm-brand-ink: #c0d1ff;
  --pm-on-brand: #122240;
  --pm-brand-glow: rgba(155, 183, 255, 0.14);

  --pm-surface: #141b25;
  --pm-surface-subtle: #181f2a;
  --pm-surface-rail: #111822;
  --pm-surface-hover: #202c3b;
  --pm-text-1: #edf2f9;
  --pm-text-2: #b1bed0;
  --pm-text-3: #a1b0c5;
  --pm-border: #2e3a4b;
  --pm-border-strong: #52647d;
  --pm-floating-shadow: 0 12px 32px rgba(0, 0, 0, 0.42);

  --pm-teal: #2cc3a8;
  --pm-teal-soft: #0f2b26;
  --pm-amber: #e0ac4d;
  --pm-amber-soft: #2c2314;
  --pm-rose: #ef7180;
  --pm-violet: #a392ff;

  --pm-shadow-card: 0 1px 2px rgba(0, 0, 0, 0.25), 0 12px 32px rgba(0, 0, 0, 0.35);
  --pm-shadow-float: 0 10px 26px rgba(0, 0, 0, 0.45), 0 1px 2px rgba(0, 0, 0, 0.3);
}

/* ---------- Product wordmark ---------- */

body[data-pm-studio] .pm-wordmark {
  display: inline-flex;
  align-items: baseline;
  gap: 7px;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  font-family: var(--pm-font);
}

body[data-pm-studio] .pm-wordmark-name {
  overflow: hidden;
  color: var(--pm-text-1);
  font-size: 13px;
  font-weight: 650;
  letter-spacing: -0.015em;
  text-overflow: ellipsis;
}

body[data-pm-studio] .pm-wordmark-tag {
  flex: none;
  padding: 1px 4px 0;
  border: 1px solid color-mix(in srgb, var(--pm-brand) 32%, transparent);
  border-radius: 4px;
  background: var(--pm-brand-soft);
  color: var(--pm-brand-ink);
  font-family: var(--pm-mono);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.08em;
  line-height: 1.35;
}

/* ---------- Blank-home lockup ---------- */

body[data-pm-studio] [class*="_composerHero"] [class*="_titleGroup"] {
  display: none !important;
}

body[data-pm-studio] [class*="_composerHero"] [class*="_headline"] {
  display: block;
  position: relative;
  font-size: inherit;
  line-height: inherit;
}

body[data-pm-studio] [class*="_composerHero"] [class*="_fishHitbox"] {
  display: block;
  flex: 1 1 100%;
  width: 100%;
}

body[data-pm-studio] .pm-hero-lockup {
  position: relative;
  display: grid;
  justify-items: center;
  gap: 10px;
  width: 100%;
  color: var(--pm-brand);
  font-family: var(--pm-font);
}

body[data-pm-studio] .pm-hero-lockup::before {
  content: "";
  position: absolute;
  z-index: -1;
  inset: -34px 12% auto;
  height: 170px;
  background:
    radial-gradient(60% 90% at 50% 0%, var(--pm-brand-glow), transparent 70%),
    radial-gradient(circle at 1px 1px, color-mix(in srgb, var(--pm-brand) 30%, transparent) 1px, transparent 0) 0 0 / 18px 18px;
  opacity: .7;
  pointer-events: none;
  mask-image: linear-gradient(to bottom, black, transparent);
  -webkit-mask-image: linear-gradient(to bottom, black, transparent);
}

body[data-pm-studio] .pm-hero-lockup > svg {
  margin-bottom: 4px;
  filter: drop-shadow(0 6px 18px color-mix(in srgb, var(--pm-brand) 28%, transparent));
}

body[data-pm-studio] .pm-hero-title {
  margin: 0;
  color: var(--pm-text-1);
  font-family: var(--pm-font);
  font-size: clamp(26px, 2.7vw, 40px);
  font-weight: 670;
  letter-spacing: -0.027em;
  line-height: 1.16;
  text-align: center;
  text-wrap: balance;
}

body[data-pm-studio] .pm-hero-sub {
  max-width: 43rem;
  color: var(--pm-text-2);
  font-size: 14px;
  line-height: 1.6;
  text-align: center;
  text-wrap: balance;
}

/* ---------- Research console (blank home only) ---------- */

body[data-pm-studio] .pm-console {
  display: none;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  margin: 2px 0 0;
  font-family: var(--pm-font);
}

/* The conversation root publishes its own phase; the console follows it rather
   than re-deriving "blank" from session summaries that lag the open state. */
body[data-pm-studio] [data-phase="hero"] .pm-console {
  display: flex;
}

body[data-pm-studio] .pm-console-head {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

body[data-pm-studio] .pm-console-label,
body[data-pm-studio] .pm-pulse-label {
  flex: none;
  color: var(--pm-text-3);
  font-family: var(--pm-mono);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.1em;
}

body[data-pm-studio] .pm-experts {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

body[data-pm-studio] .pm-expert {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 11px 0 9px;
  border: 1px solid var(--pm-border);
  border-radius: 999px;
  background: var(--pm-surface);
  color: var(--pm-text-2);
  font: inherit;
  font-size: 11.5px;
  font-weight: 550;
  white-space: nowrap;
  cursor: pointer;
  transition: border-color 140ms ease, background-color 140ms ease, color 140ms ease, transform 140ms ease, box-shadow 140ms ease;
  box-shadow: 0 1px 1px rgba(18, 21, 28, .03);
}

body[data-pm-studio] .pm-expert:hover {
  border-color: var(--pm-border-strong);
  color: var(--pm-text-1);
  transform: translateY(-1px);
  box-shadow: 0 4px 12px rgba(18, 21, 28, .07);
}

body[data-pm-studio] .pm-expert[aria-pressed="true"] {
  border-color: color-mix(in srgb, var(--pm-brand) 46%, var(--pm-border));
  background: var(--pm-brand-soft);
  color: var(--pm-brand-ink);
  font-weight: 650;
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--pm-brand) 26%, transparent);
}

body[data-pm-studio] .pm-expert[aria-pressed="true"] .pm-console-glyph {
  color: var(--pm-brand);
}

body[data-pm-studio] .pm-expert[aria-busy="true"] {
  opacity: 0.6;
  cursor: progress;
}

body[data-pm-studio] .pm-console-glyph {
  flex: none;
  color: var(--pm-text-3);
}

body[data-pm-studio] .pm-console-ready {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
  flex: none;
  color: var(--pm-text-3);
  font-size: 11px;
}

body[data-pm-studio] .pm-console-dot {
  width: 5px;
  height: 5px;
  flex: none;
  border-radius: 50%;
  background: var(--pm-teal);
}

body[data-pm-studio] .pm-quick-row {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

body[data-pm-studio] .pm-quick {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  padding: 11px 12px;
  border: 1px solid var(--pm-border);
  border-radius: 10px;
  background: color-mix(in srgb, var(--pm-surface) 86%, transparent);
  text-align: left;
  cursor: pointer;
  box-shadow: 0 1px 1px rgba(18, 21, 28, .03);
  transition: border-color 140ms ease, background-color 140ms ease, transform 140ms ease, box-shadow 140ms ease;
}

body[data-pm-studio] .pm-quick:hover {
  border-color: color-mix(in srgb, var(--pm-brand) 36%, var(--pm-border));
  background: var(--pm-surface);
  transform: translateY(-1px);
  box-shadow: 0 8px 20px rgba(18, 21, 28, .08);
}

body[data-pm-studio] .pm-quick-icon {
  display: grid;
  place-items: center;
  flex: none;
  width: 30px;
  height: 30px;
  border-radius: 8px;
  background: var(--pm-brand-soft);
  color: var(--pm-brand);
}

body[data-pm-studio] .pm-quick-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

body[data-pm-studio] .pm-quick-title {
  color: var(--pm-text-1);
  font-size: 12.5px;
  font-weight: 640;
  line-height: 1.35;
  letter-spacing: -.005em;
}

body[data-pm-studio] .pm-quick-hint {
  overflow: hidden;
  color: var(--pm-text-3);
  font-size: 11px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

body[data-pm-studio] .pm-pulse-row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  padding: 10px 13px;
  border: 1px solid var(--pm-border);
  border-radius: 10px;
  background: color-mix(in srgb, var(--pm-surface) 78%, transparent);
  color: var(--pm-text-2);
  font-size: 11.5px;
}

body[data-pm-studio] .pm-pulse-items {
  display: flex;
  align-items: baseline;
  gap: 0;
  flex-wrap: wrap;
}

body[data-pm-studio] .pm-pulse-item {
  padding: 0 12px;
  border-left: 1px solid var(--pm-border);
  white-space: nowrap;
}

body[data-pm-studio] .pm-pulse-item:first-child {
  padding-left: 2px;
  border-left: 0;
}

body[data-pm-studio] .pm-pulse-item b {
  margin-right: 4px;
  color: var(--pm-text-1);
  font-family: var(--pm-mono);
  font-size: 12px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}

body[data-pm-studio] .pm-pulse-empty {
  color: var(--pm-text-3);
}

body[data-pm-studio] .pm-sim {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-left: auto;
  flex: none;
  color: var(--pm-text-3);
}

body[data-pm-studio] .pm-sim .pm-console-dot {
  background: var(--pm-amber);
}

body[data-pm-studio] .pm-sim-on {
  color: var(--pm-text-2);
}

body[data-pm-studio] .pm-sim-on .pm-console-dot {
  background: var(--pm-teal);
}

body[data-pm-studio] .pm-console-note {
  min-height: 14px;
  margin: 0;
  color: var(--pm-text-3);
  font-size: 11px;
  line-height: 1.35;
}

body[data-pm-studio] .pm-console-failure {
  color: var(--pm-rose);
}

/* ---------- Composer ---------- */

/* Keep the renderer's editor, shortcut and attachment mechanics. These
   anchors only change the visual hierarchy of the existing controls. */
body[data-pm-studio] [data-conversation-region="chat"] {
  color: var(--pm-text-1);
  background-color: var(--pm-surface);
  font-family: var(--pm-font);
}

body[data-pm-studio] [class$="_header"]:has(> [data-conversation-header-leading]):not([class*="_headerBlank"]) {
  border-bottom: 1px solid var(--pm-border);
  background-color: var(--pm-surface);
}

body[data-pm-studio] [data-chat-flow] [class$="_userStack"] > [class$="_bubble"] {
  background-color: var(--pm-surface-rail);
  border: 1px solid var(--pm-border);
  border-radius: 12px 12px 4px 12px;
  color: var(--pm-text-1);
}

body[data-pm-studio] [data-composer-card] {
  border: 1px solid var(--pm-border-strong) !important;
  border-radius: 12px !important;
  background: var(--pm-surface) !important;
  box-shadow: none !important;
  transition: border-color 160ms ease;
}

body[data-pm-studio] [data-composer-card]:focus-within {
  border-color: var(--pm-brand) !important;
  box-shadow: 0 0 0 1px var(--pm-brand) !important;
}

body[data-pm-studio] [data-composer-card] button[class$="_primary"] {
  border-radius: var(--pm-radius-card) !important;
  background: var(--pm-brand) !important;
  color: var(--pm-on-brand) !important;
  box-shadow: none;
}

body[data-pm-studio] [data-composer-card] button[class$="_primary"]:not(:disabled):hover {
  background: var(--pm-brand-strong) !important;
}

body[data-pm-studio] [data-composer-card] button[class$="_primary"]:disabled {
  background: var(--pm-surface-hover) !important;
  color: var(--pm-text-3) !important;
}

body[data-pm-studio] [data-composer-placeholder] {
  color: var(--pm-text-3);
}

/* ---------- Sidebar ---------- */

body[data-pm-studio] [class*="_logoRow"] [class*="_brandName"] {
  min-width: 0;
}

body[data-pm-studio] [class*="_logoRow"] [class*="_brandMark"] {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--pm-brand);
}

body[data-pm-studio] [class*="_logoRow"] [class*="_brandMark"] > svg {
  color: var(--pm-brand);
}

/* Shared main-slot chrome lets plugin faces that consume the upstream palette
   match Studio without reaching into their components or sandboxed viewers. */
body[data-pm-studio] .dshDesktopConversationSurface {
  --dsw-alias-bg-base: var(--pm-surface);
  --dsw-alias-bg-layer-1: var(--pm-surface-subtle);
  --dsw-alias-label-primary: var(--pm-text-1);
  --dsw-alias-label-secondary: var(--pm-text-2);
  --dsw-alias-border-l1: var(--pm-border);
}

body[data-pm-studio] .dshDesktopConversationSurface,
body[data-pm-studio] .dshDesktopMacCaptionRow,
body[data-pm-studio] .dshDesktopWindowsCaptionRow {
  background-color: var(--pm-surface);
}

body[data-pm-studio] .dshDesktopSidebarSurface {
  border-color: var(--pm-border);
}

/* Preserve the native material option; only recolor opaque Web chrome. */
body[data-pm-studio]:not([data-dsh-desktop-material="transparent"]) .dshDesktopSidebarSurface,
body[data-pm-studio]:not([data-dsh-desktop-material="transparent"]) [class*="_root"]:has(> [class$="_logoRow"]) {
  --dsw-specific-sidebar-fill: var(--pm-surface-rail);
  background-color: var(--pm-surface-rail);
}

/* DockKit keeps a transparent, measurable panel mounted even at a zero-width
   track. Only paint the panel once the Desktop frame allocates it space. */
body[data-pm-studio] .dshDesktopFrame:not([data-rightbar-collapsed]) [data-sidebar-right-panel] {
  --dsw-alias-bg-base: var(--pm-surface-subtle);
  --dsw-alias-border-l1: var(--pm-border);
  background-color: var(--pm-surface-subtle);
}

body[data-pm-studio] [data-sidebar-right-panel] [data-dockkit-strip] {
  border-color: var(--pm-border);
}

body[data-pm-studio] .dshDesktopSidebarSurface [class$="_newSession"],
body[data-pm-studio] [class$="_root"]:has(> [class$="_logoRow"]) [class$="_newSession"] {
  min-height: 36px;
  border: 1px solid var(--pm-brand);
  border-radius: var(--pm-radius-control);
  background: var(--pm-brand);
  color: var(--pm-on-brand);
  /* One fill, one foreground, no animated flips when the skin or theme
     swaps underneath the button. The upstream label mask carries
     transition: all, which repaints the pill whenever React re-renders the
     sidebar row; the descendant rule below pins every part of the button. */
  transition: none !important;
  animation: none !important;
}

/* Kill upstream transitions inside the pill (label mask, shortcut chip,
   icon): a re-render that swaps label state must not animate the width or
   the mask gradient, which read as a style flicker on high-DPI windows. */
body[data-pm-studio] .dshDesktopSidebarSurface [class*="_newSession"] *,
body[data-pm-studio] [class$="_root"]:has(> [class$="_logoRow"]) [class*="_newSession"] * {
  transition: none !important;
  animation: none !important;
}

/* Upstream swaps the pill's inner structure on hover (plain label vs.
   masked label + Ctrl+Alt+N chip). Hiding the chip keeps both states
   pixel-identical, so pointer movement can never "jump" the button. */
body[data-pm-studio] .dshDesktopSidebarSurface [class*="_newSessionShortcut"],
body[data-pm-studio] [class$="_root"]:has(> [class$="_logoRow"]) [class*="_newSessionShortcut"] {
  display: none !important;
}

body[data-pm-studio] .dshDesktopSidebarSurface [class$="_newSession"]:hover,
body[data-pm-studio] [class$="_root"]:has(> [class$="_logoRow"]) [class$="_newSession"]:hover {
  border-color: var(--pm-brand-strong);
  background: var(--pm-brand-strong);
}

body[data-pm-studio] [class*="_newSessionContent"] {
  gap: 8px;
  font-weight: 600;
}

body[data-pm-studio] [class*="_panelList"] [class*="_panelRow"] {
  border-radius: var(--pm-radius-control);
}

body[data-pm-studio] [class*="_panelList"] [class*="_panelActive"] {
  background: var(--pm-brand-soft);
  color: var(--pm-brand-ink);
  box-shadow: none;
}

body[data-pm-studio] [class*="_sidebarCol"] :is([class*="_projectRow"], [class*="_sessionRow"]) {
  border-radius: var(--pm-radius-control);
}

body[data-pm-studio] [class*="_sidebarCol"] :is([class*="_projectRow"], [class*="_sessionRow"]):hover {
  background: var(--pm-surface-hover);
}

body[data-pm-studio] [class*="_sidebarCol"] [class*="_sessionRow"][class*="_selected"] {
  background: var(--pm-brand-soft);
  color: var(--pm-brand-ink);
}

body[data-pm-studio] [class*="_sidebarCol"] [class*="_sectionHeader"] {
  color: var(--pm-text-3);
  font-size: 12px;
  font-weight: 600;
}

/* ---------- Focus and motion ---------- */

body[data-pm-studio] .dshDesktopPmEvidenceButton {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 32px;
  padding-inline: 9px;
  border: 1px solid var(--pm-border);
  border-radius: var(--pm-radius-control);
  background: var(--pm-surface);
  color: var(--pm-text-1);
  font: 600 12px/1 var(--pm-font);
  white-space: nowrap;
  cursor: pointer;
}

body[data-pm-studio] .dshDesktopPmEvidenceButton:hover {
  background: var(--pm-brand-soft);
  color: var(--pm-brand-ink);
}

@media (max-width: 1100px) {
  body[data-pm-studio] .dshDesktopPmEvidenceButton > span { display: none; }
}

body[data-pm-studio] .dshDesktopPmEvidenceButton:focus-visible,
body[data-pm-studio] [data-composer-card] button:focus-visible,
body[data-pm-studio] [class$="_newSession"]:focus-visible,
body[data-pm-studio] .pm-expert:focus-visible,
body[data-pm-studio] .pm-quick:focus-visible {
  outline: 2px solid var(--pm-brand);
  outline-offset: 2px;
}

@media (prefers-reduced-motion: reduce) {
  body[data-pm-studio] .pm-expert,
  body[data-pm-studio] .pm-quick,
  body[data-pm-studio] [data-composer-card],
  body[data-pm-studio] .pm-console *,
  body[data-pm-studio] .dshDesktopPmWbLauncher *,
  body[data-pm-studio] .dshDesktopPmWbDesk * {
    transition: none !important;
    animation: none !important;
  }
}

/* Rendering: keep off-screen conversation rows cheap; reserve the bubble's
   intrinsic height so scrolling stays stable when rows are realised. */
body[data-pm-studio] [data-chat-flow] > * {
  content-visibility: auto;
  contain-intrinsic-size: auto 120px;
}

@media (max-width: 980px) {
  body[data-pm-studio] .pm-console-label,
  body[data-pm-studio] .pm-console-ready {
    display: none;
  }
  body[data-pm-studio] .pm-quick-hint {
    display: none;
  }
}
`

/** Install the studio sheet once; tolerate headless Client boot. */
export function installPmStudioStyles(): () => void {
  if (typeof document === 'undefined') return () => {}
  if (document.getElementById(STYLE_ID) !== null) return () => {}
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.dataset.plugin = 'dsh-plugin-desktop'
  style.dataset.pluginCss = 'dsh-plugin-desktop/pm-studio'
  style.textContent = CSS + PM_WORKBENCH_VISUAL_CSS
  document.head.appendChild(style)
  return () => { style.remove() }
}
