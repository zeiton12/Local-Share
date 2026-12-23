# Obsidian & Gold Night Glow Transfer Card — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace LocalShare's shared "Wire" transfer card with the approved Obsidian & Gold 8 × 40 pixel-wall card, driven by real progress, for both upload and download on desktop and mobile.

**Architecture:** `public/transfer-ui.js` (UMD) keeps its public API (`createTransferList`) and pure helpers, adds pure wall-plan helpers plus a per-card rAF animation driver. `public/transfer-ui.css` is rewritten from the approved mockup (dark card tokens scoped to `.transfer`). `desktop.html` / `mobile.html` only bump `transfer-ui.css`/`transfer-ui.js` cache-bust query to `v=5`. No server or flow-logic changes.

**Tech Stack:** Node 20+, vanilla JS/CSS, `node --test`, headless Chrome e2e.

**Spec:** `docs/superpowers/specs/2026-12-22-localshare-obsidian-gold-transfer-design.md`

## Global Constraints

- No new dependencies; all fonts/assets local; no server/socket/localStorage changes.
- Keep all existing IDs, routes, helper exports, empty-state text, button handlers, `is-landed` class name.
- Card silently uses obsidian/gold theme on both Fieldnote light and dark pages; text contrast ≥ 4.5:1; 44 px touch targets; visible `role="progressbar"` with `aria-valuenow`.
- Motion honors `prefers-reduced-motion` (linear thresholds, no opening, no burst/badge animation, no vibration).
- Rows fill left → right only; 320 cells; opening 450 ms; fast 2–6 rows; after opening fresh independent finish 78–100%.
- Back up current sources to `D:\LocalShare.backup-20261222-gold` before editing.

## Review Focus

- Progress events at 180 ms cadence → wall eases smoothly, never jumps backward or lights non-prefix cells; completion always lights all 320 cells once.
- Terminal states (`failed`, `cancelled`, `rejected`) during an active opening/interpolated wall → loop stops, hot cells clear, no late gold burst or `is-landed`; error reason remains visible.
- `complete` arriving before the 450 ms opening ends (very small files) → all 320 cells lit + landing plays exactly once.
- `prefers-reduced-motion: reduce` → no opening/particles/burst/badge animation, wall shows linear progress and all cells at 100%.
- Long file names / routes / error reasons and 320 px viewport → header/footer wrap without horizontal overflow, actions still 44 px on touch.

---

### Task 1: Backup, pure wall helpers, unit tests

**Files:**
- Create: `D:\LocalShare.backup-20261222-gold\` (source copy without `node_modules`)
- Modify: `public/transfer-ui.js` (exports), `test/transfer-ui.test.js`
- Test: `node --test`

**Interfaces (new exports from `transfer-ui.js`):**
- `GRID_COLS = 40`, `GRID_ROWS = 8`, `OPENING_MS = 450`.
- `openingPlan(rng = Math.random)` → `{ openingMs, openingEnd, rows: [{ tag: 'fast'|'slow', spawnAt, target }] }`.
- `frontierAt(rowPlan, openingEnd, elapsed)` → number of columns in the frontier (`0` before spawn, `1` at spawn, linear to target, capped at `openingEnd`; denom `<= 0.001` → `1`).
- `postOpeningPlan(frontiers, closeProgress, rng = Math.random)` → `number[8][40]` thresholds (`-1` for opening-lit cells).
- `linearWallThresholds()` → `number[8][40]` with `(col + 1) / 40` in each row.

- [ ] Write failing tests in `test/transfer-ui.test.js` using a seeded rng: opening-plan invariants over 200 seeds (tag counts 2–6 fast, spawn windows, last slow in 0.95–0.99, openingEnd = max spawn, fast frontier 4–6 and slow frontier 1–2 at openingEnd, monotonic frontier over elapsed); post-plan invariants (opening cells -1, remaining strictly increasing, all > closeProgress and ≤ 1, all lit at progress 1, monotonic over shown progress); linear thresholds at 0/0.5/1.
- [ ] Run `node --test test/transfer-ui.test.js` → new tests fail (missing exports).
- [ ] Implement helpers in `public/transfer-ui.js`; run `npm run check` and `node --test` → pass.

### Task 2: Obsidian & Gold card renderer, driver, styles, cache-bust

**Files:**
- Modify: `public/transfer-ui.js` (markup, `updateCard`, wall driver), `public/transfer-ui.css` (rewrite), `public/desktop.html`, `public/mobile.html` (`?v=5` for transfer-ui links)
- Test: `npm run check`, `node --test`

**Markup (per card, kept h3 baseline):**
- `<article class="transfer" data-id data-status data-direction>`:
  head (`.transfer__thumb` + `.transfer__done` check, `.transfer__file`, `.transfer__size`, `.transfer__route`, `.transfer__pct`, `.transfer__status`), `.transfer__field` (`.transfer__glow-layer`, `.transfer__wall[role=progressbar]`, `.transfer__particles`, `.transfer__burst`), `.transfer__meta` (`.transfer__bytes`, `.transfer__speed`, `.transfer__eta`), `.transfer__error`, `.transfer__actions` (`[data-cancel]`, `[data-save]`).
- Card keeps existing click delegation (`[data-cancel]`, `[data-save]`) and buttons hidden toggles; `.transfer__actions` hidden when both buttons hidden.

**Driver behavior:**
- Create per-card wall state in `createCard`: build 8 `.transfer__row`s × 40 `.transfer__cell`s, 8 `.transfer__row-glow`s, 38 `.transfer__particle`s.
- On sync: set actual text/pct/aria (`progressOf`), `target = p`; if status `transferring` first time → start opening (unless reduced → linear thresholds, immediate paint); if reduced → `shown = target` paint synchronously; else ensure rAF loop.
- Loop: ease `shown → target` (`dt` clamped, `τ = 120 ms`, snap < `4e-4`); before `openingEnd` paint frontiers from `frontierAt`; at `elapsed >= openingEnd` build `postOpeningPlan(frontiers, shown)` once and continue painting thresholds; update row glow (left = lit fraction, opacity visible between 0 and 40 columns) and particles (`--rp`, visibility), toggle `.is-animating`.
- `complete`: cancel loop, all cells lit, no hot, glow hidden, particles hidden, `.is-landed` added once + `vibrate(12)`.
- Terminal non-complete (`failed`/`cancelled`/`rejected`/`needs-tap` etc.): cancel loop, clear `.hot`, hide glow/particles, keep any lit cells; no landing class.
- Card removal / `clear()`: cancel any rAF loop.

**CSS:**
- Scope custom properties under `.transfer` (`--og-bg`, `--og-ivory`, `--og-gold`, `--og-gold-bright`, `--og-muted`, etc.). Copy approved mockup card shell, 8×40 wall, gold cell `.lit` / `.hot`, row glow, particles keyframes, burst 12 gold sparks, done-badge pop, complete border/percent/status/footer, 44px touch buttons, focus ring gold, reduced-motion disables particle/burst/badge animations.
- `.transfer__status` uses semantic dark-card colors; failed/rejected text rose `#ff9c8a`; `.transfer-empty` keeps Fieldnote tokens.
- Card buttons override `.btn` for dark background (`.transfer .btn--quiet`, `.transfer .btn--primary`).

- [ ] Implement markup + driver in `transfer-ui.js`; run `npm run check` and `node --test`.
- [ ] Rewrite `transfer-ui.css`; bump transfer-ui links to `?v=5` in both HTML files.
- [ ] Run unslop detector on changed `public/transfer-ui.*` (expect 0 unwaived; gold card is a deliberate owner-approved exception for dark card + glow shadows).

### Task 3: Browser verification, docs, visit report

**Files:**
- Modify: `README.md`, `.unslop-anything/chart.md`, `.unslop-anything/visits/2026-12-22-0230-localshare.md`
- Temp test scripts under `%LOCALAPPDATA%\Temp\opencode\`; screenshots in temp only.

- [ ] `npm run check`; `node --test` (all passing).
- [ ] Start server on a free port; headless Chrome: desktop `/desktop` 1280 + mobile `/mobile` 390 (light/dark): check card 3×? rows/cells = 8/40; mid-transfer lit cells form left prefixes; completion 320 cells + `is-landed` + status Delivered/Received; screenshots.
- [ ] e2e flows: auto-accept on (desktop→mobile, mobile→desktop), manual accept off, cancel active/offered stays Cancelled, needs-tap recovery after 5s, clear finished, reconnect, reduced-motion emulation, 320px no horizontal overflow, contrast audit of card text colors.
- [ ] Run unslop detector + `record.js --check` (only expected link-query waivers; verify no DOM id/route lost).
- [ ] Update README transfer-card paragraph, chart signature/waivers, visit report with verification results.
