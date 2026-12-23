# LocalShare unslop + receiver-friendly transfers — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign `D:\LocalShare` desktop and mobile UIs in the "Fieldnote" utility-paper system with a shared motion-first transfer card, and make Android auto-accept skip the Accept row and save files without per-file prompts once Chrome's site permission is granted.

**Architecture:** Keep the single Node/Express + Socket.IO server and vanilla JS pages. Add one shared token stylesheet (`public/tokens.css`), one shared transfer-card module (`public/transfer-ui.js`, UMD so Node tests can load its pure helpers), bundled woff2 fonts under `public/fonts/`, and one tiny `/api/download-test` route. `desktop.js` and `mobile.js` continue owning flow logic; both delegate transfer-card rendering to `LocalTransferUI`.

**Tech Stack:** Node 20+ (tested with Node 24), Express 5, Socket.IO 4, vanilla HTML/CSS/JS, `node --test`, unslop-anything static detector.

**Spec:** `D:\LocalShare\docs\superpowers\specs\2026-12-22-localshare-unslop-design.md`

## Global Constraints

- No new dependencies; no network/CDN at runtime; all fonts/icons local.
- Keep every existing route, socket event, localStorage key and JS-referenced element ID; do not delete features (device list, send, auto-accept, incoming, activity, explorer unlock/list/preview/download/ticket/lock, device rename, clear finished).
- Touch targets ≥44×44 px for primary mobile controls; body contrast ≥4.5:1; `:focus-visible` ring on every interactive element; pinch zoom allowed; 320 px usable.
- No purple/indigo/pink gradients, glow shadows, 900 weight, decorative numbering, tracked-caps eyebrows, emoji icons, status-dot sprinkles, `transition: all`, hover-scale cards, Inter-only typography.
- Motion is transform/opacity (+ SVG check stroke) only; `prefers-reduced-motion: reduce` disables travel/ripple/check-draw and `navigator.vibrate`.
- Backup `D:\LocalShare` sources (without `node_modules`) to `D:\LocalShare.backup-20261222` before the first edit.
- Auto-download recovery (`needs-tap` after 5 s without progress) and Chrome-only helper gating follow the spec's "Builder-check resolutions".

## Review Focus

- Auto-accepted transfer where the browser never requests the download → card becomes `needs-tap` within ~5 s with "Tap to save", sender stays in waiting text, tapping re-requests the same URL.
- Chrome Android vs other mobile browsers → Chrome-specific helper + test button only on Android Chrome; others see the neutral note and still get the `needs-tap` path.
- Toggling Auto Accept on with pending offers → all pending offers auto-accept; toggling off → remaining offers manual.
- Transfer card re-renders every ~180 ms → progress is float-clamped 0..1, no division by zero when `size=0`, DOM element identity is kept, completion animation plays once.
- XSS → every file/device/name/reason/path string goes through `W.escapeHtml`; URLs passed to download helper are app-relative only.

---

### Task 1: Backup, wiring record, and static server additions

**Files:**
- Create: `D:\LocalShare.backup-20261222\` (source copy)
- Modify: `D:\LocalShare\server.js`
- Modify: `D:\LocalShare\package.json` (test script)
- Test: `D:\LocalShare\test\server-download-test.test.js` (optional HTTP smoke; may be a shell curl step if no supertest)

**Interfaces:**
- Produces: `GET /api/download-test?n=<digits>` → 200 `text/plain; charset=utf-8`, `Content-Disposition: attachment; filename="LocalShare-download-test-<n>.txt"`, `Cache-Control: no-store`, body starts `LocalShare download test`.

- [ ] Copy sources (excluding `node_modules`) to `D:\LocalShare.backup-20261222`; run `node $T/record.js D:/LocalShare/public/desktop.html D:/LocalShare/public/mobile.html D:/LocalShare/public/common.js D:/LocalShare/public/desktop.js D:/LocalShare/public/mobile.js D:/LocalShare/server.js` (save output under `.unslop-anything/`).
- [ ] Start server on a test port, `curl -i http://127.0.0.1:PORT/api/download-test?n=1`, assert headers/body; assert existing `/api/info` 200.
- [ ] Add route, keep all existing middleware; `npm run check` passes.

### Task 2: Tokens + fonts + shared base CSS

**Files:**
- Create: `public/tokens.css`, `public/fonts/*` + `public/fonts/LICENSES.txt`
- Test: `node --check` is N/A; verify CSS loads via curl and detector.

**Interfaces:**
- Produces CSS custom properties on `:root` and `@media (prefers-color-scheme: dark)` override: `--paper`, `--surface`, `--ink`, `--muted`, `--rule`, `--accent`, `--accent-ink`, `--ok`, `--danger`, `--warn`, `--focus`, `--font-display`, `--font-body`, `--font-mono`, spacing `--sp-1..--sp-10` (4-pt), radii `--r-sm/md/lg`, durations `--dur-1/2/3`, easings `--ease-out`, `--ease-in-out`, type sizes `--t-xs..--t-3xl`.
- Produces base rules: `*{box-sizing:border-box}`, body margin, `:focus-visible{outline:2px solid var(--accent);outline-offset:2px}`, `.visually-hidden`, button/input inherit font, reduced-motion block.

- [ ] Fetch woff2 files for Newsreader (500/600), IBM Plex Sans (400/500/600), IBM Plex Mono (400/500) from Google Fonts CSS API with a Chrome UA into `public/fonts/`; record source URLs/OFL in `LICENSES.txt`; define `@font-face` with `font-display: swap` and fallback stacks. If fetch fails, use fallback stacks and record under Not checked/waiver.
- [ ] Write `tokens.css`; verify values match spec.
- [ ] Run unslop detector on `public/tokens.css` → 0 findings.

### Task 3: Shared transfer UI module (`public/transfer-ui.js`) + unit tests

**Files:**
- Create: `public/transfer-ui.js`, `test/transfer-ui.test.js`
- Modify: `package.json` `"test": "node --test"`

**Interfaces (UMD: `window.LocalTransferUI` in browser, `module.exports` in Node):**
- Pure helpers exported: `clamp01(n)`, `progressOf(bytes, size)`, `nextStatusLabel(status, direction)` → `{ state, label }` mapping: offered→"Waiting", accepted/auto-accepted→"Starting", connecting→"Connecting", transferring→"Sending"/"Receiving", complete→"Delivered"/"Received", rejected→"Declined", failed→"Failed", cancelled→"Cancelled", needs-tap→"Needs a tap"; `formatEta(remainingBytes, bytesPerSec)` → `"—"` unknown, `<1s`, `Ns`, `Nm Ss`; `isChromeAndroid(ua)` (Android && Chrome/ && not Edg|OPR|SamsungBrowser|Firefox|FxiOS).
- Class/factory `createTransferList(container, { onCancel, onSave, vibrate })` → `{ sync(activities), clear() }`; `activities` is iterable of `{ id, direction:'in'|'out', peer:{name,ip,kind}, fileName, size, bytes, status, startedAt, error }`; `.sync` reconciles by `data-id` (no innerHTML rebuild of existing cards), sets `--progress` on card, updates `.transfer__pct`, `.transfer__bytes`, `.transfer__speed`, `.transfer__eta`, `.transfer__status`, status `data-status`, adds cancel button for active states, save button for `needs-tap`; on first transition to `complete` calls `vibrate?.(12)` and keeps class `is-landed`; calls `onCancel(id)` / `onSave(id)` on button clicks. Empty state element is the container's existing `.empty`/`.empty-mobile` markup or created `<div class="transfer-empty">`.

- [ ] Write failing tests for helpers (`progressOf(0,0)===0`, clamp, status labels for in/out, `formatEta(0,…)==='<1s'`, null speed → '—', `isChromeAndroid` true for Android Chrome, false for Firefox/Samsung/iPhone/Desktop).
- [ ] Run `node --test` → fail (module missing).
- [ ] Implement module; run tests → pass.
- [ ] Run unslop detector on changed files → record any hit.

### Task 4: Mobile page rewrite (design + auto-accept + helper)

**Files:**
- Modify: `public/mobile.html`, `public/mobile.css`, `public/mobile.js`, `public/common.js`

**Interfaces:**
- `W.downloadViaBrowser(url, fileName)` sets `download` when fileName provided; still appends/clicks `<a>`.
- New DOM IDs: `autoDownloadHelp` (Chrome helper block), `downloadTestButton`, `autoDownloadNote` (generic note), `incomingSection` (wrapper maybe); all existing IDs retained: `mobileStatus, mobileSettings, mobileOnlineCount, mobileDevices, mobilePick, mobileFile, mobileFileLabel, mobileSend, mobileAuto, mobileIncoming, exploreTitle, explorerLock, unlockPanel, explorerPanel, explorerKey, unlockButton, unlockError, breadcrumbs, fileList, mobileActivity, settingsDialog, mobileName, saveMobileName, previewDialog, previewName, previewBody, mobileToast`.
- Auto-accept: `transfer:incoming` → create activity; if autoAccept → `acceptIncoming(id,true)` without adding to incoming list; else add to pending. `onAutoChange` when checked drains `[...incoming.keys()]` via `acceptIncoming(id,true)`.
- Download tracking: `pendingDownloads` Map id→{url,fileName,timer}; on `transfer:download`, store URL, clear activity status timer? set `activity.downloadUrl=url`, trigger `W.downloadViaBrowser(url, fileName)`, set 5000 ms timer → if activity still has no bytes and status not complete/failed, set `needs-tap`; on `transfer:progress`/`complete`, clear timer. `onSave(id)` re-triggers `W.downloadViaBrowser(url, fileName)`, sets status 'connecting', starts new timeout check. `document.visibilitychange` visible → mark auto-accepted waiting transfers as needs-tap when their timer is overdue. Cancel emits `transfer:cancel`.
- Helper visibility: on load/autoAccept change: if autoAccept && isChromeAndroid(ua) show `autoDownloadHelp`; if autoAccept && !ChromeAndroid && mobile show `autoDownloadNote`; `downloadTestButton` click triggers two test downloads 350ms apart using `?n=1&t=…`, `?n=2&t=…`. If autoAccept off hide both.
- Incoming: section shows pending only; when autoAccept on and none pending, show text "Auto-accept is on. Incoming files start saving as they arrive." (no offer card).
- Explorer/preview preserved, restyled markup where needed; labels added for inputs; icon buttons aria-labels.

- [ ] Write/adjust markup: `tokens.css` + rewritten readable `mobile.css` (paper/ink/vermilion/dark, big type, 48px targets, bottom nav SVG icons, no gradients/glow/numbering/emoji).
- [ ] Rewrite `mobile.js` flow with shared transfer list; keep explorer functions logic intact; run `node --check`.
- [ ] Run detector → 0 unwaived; record.js wiring check after.
- [ ] Browser test at 375/768: send/receive/manual+auto helper visibility/needs-tap timer (use fake timers or short test by intercepting download). Screenshots light/dark.

### Task 5: Desktop page rewrite (design + auto-accept + helper)

**Files:**
- Modify: `public/desktop.html`, `public/desktop.css`, `public/desktop.js`

**Interfaces:**
- Existing IDs kept: `hostLabel, deviceName, saveName, connectionDot, connectionText, autoAccept, onlineCount, deviceGrid, dropZone, pickFile, fileInput, selectedFile, sendButton, activityList, incomingList, incomingHint, clearFinished, toast`.
- Same download tracking/needs-tap/cancel logic as mobile (no Chrome helper; show recovery state if auto-download blocked).
- Toggling autoAccept on drains pending incoming offers (`[...incoming.keys()]` acceptIncoming(id,true)).

- [ ] Rewrite `desktop.html` structure (header identity bar, Send + Transfers two-column, incoming only when needed, inline SVG icons, no sidebar/eyebrows/section numbers/emoji/glow).
- [ ] Rewrite readable `desktop.css` using tokens; responsive < 900px single column.
- [ ] Update `desktop.js` to use `LocalTransferUI` and shared help from `common.js`; add download URL tracking/needs-tap; keep explorer-free desktop behavior.
- [ ] `node --check`; detector 0; manual transfer test desktop→mobile and mobile→desktop.

### Task 6: End-to-end verification, screenshots, docs, visit report

**Files:**
- Modify: `README.md`; create `.unslop-anything/chart.md`, `.unslop-anything/visits/2026-12-22-localshare.md`, update `.unslop-anything/wiring.json` check; screenshots in temp only.

- [ ] `npm run check`, `node --test`, detector before/after; `record.js --check` clean.
- [ ] Start server (`PORT=3100 node server.js`), use Chrome headless (or browser tool) to load `/desktop` 1280×900 + `/mobile` 390×844 and intermediate widths; capture light + dark screenshots; verify 200% zoom/no horizontal scroll at 320px.
- [ ] E2E with two browser contexts (desktop 1280 + mobile 390, mobile Auto Accept on): send file from desktop to mobile → assert no Accept row, `transfer:download` triggered (download event/behavior logged), card reaches "Received"/`complete` with check; mobile→desktop; manual OFF path shows Accept row; needs-tap recovery simulated by blocking download request once; toggle on drains pending.
- [ ] Updated README; write unslop visit report with scores/findings/waived items; chart accepted exceptions.
- [ ] Cleanup test server and temp screenshots; final summary to owner with changed files, test results, and what remains (owner real-phone Chrome permission check).

## Self-review notes

- Spec coverage: theme tokens, desktop/mobile restructure, transfer card motion, download helper, recovery state, gating, drain pending, `/api/download-test`, README, verification all mapped.
- Types: helper names and controller API fixed in Task 3 and consumed by Tasks 4–5.
- Review Focus items each have a task/verification step (needs-tap timer, gating UA tests, drain pending, card reconciliation, escaping).
