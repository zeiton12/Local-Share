# LocalShare — unslop redesign + receiver-friendly transfers (design)

Date: 2026-12-22
Status: Awaiting owner approval (nothing built yet)
Scope: `D:\LocalShare` — `server.js`, `public/{common.js,desktop.html,desktop.css,desktop.js,mobile.html,mobile.css,mobile.js}`, `README.md`. No new runtime dependencies.

## Intent and why

`LocalShare` is a small LAN file-transfer tool: one Node process on the PC, open in a desktop browser and on an Android phone on the same Wi-Fi. Its core job is: pick a nearby device, send a file, watch it arrive. Today the flow works, but the UI reads as generated (blue/purple gradients, glassy dark cards, Inter only, decorative 01/02/03 labels, tracked-caps eyebrows, emoji/glyph icons, 9–12 px mobile text, colored status dots, glow shadows) and the receiving experience on Android makes the owner tap through Chrome's "want to download?" prompt for every auto-accepted file. The owner asked, in one pass:

1. Run `erkamyaman/unslop-anything` thinking over the app so it looks like a deliberate small utility, not an AI template.
2. On Android, with Auto Accept on, stop showing the incoming "Accept" card and stop the per-file download prompt as far as the browser allows; any sender (PC or another device) to an Android recipient must behave the same.
3. Improve the visual design on both desktop and mobile.
4. Make uploading/downloading animations feel rewarding, in the spirit of Sean Galt's "upload animation that motivates you to upload more" (`x.com/seanaiux/status/2134348056061477058`): motion as the main event on the transfer card.

## Goals

- Both pages pass unslop-anything's 24-point review with a healthy/heavy-improved score and the static detector returns 0 unwaived findings on changed files.
- Mobile Auto Accept: no incoming Accept row is shown for an auto-accepted offer; the download starts immediately; a one-time, in-app helper explains and triggers Chrome Android's "Automatic downloads" site permission so later files save without a prompt. Applies to every sender → Android recipient.
- A shared, motion-first transfer card on desktop and mobile with a clear reward on completion.
- Keep every existing route, socket event, element ID used by JS, file-explorer feature, Explorer Key security and streaming architecture intact. `record.js --check` must be clean.

## Non-goals

- No native Android app/APK (owner chose the browser helper + one-time permission route).
- No change to transfer server logic (streaming relay stays in RAM; no upload storage; no size limit/throttle added).
- No accounts, cloud, analytics, telemetry, CDN/webfont network calls at runtime.
- No new JS dependencies; no framework; keep vanilla JS + Express + Socket.IO.
- No Stories/noise-suppression/other InTeraNet work in this change.

## Anti-goals

- Do not swap the old purple gradient for the "tasteful default" (white cards, thin gray borders, one blue accent, icon in a tinted square on every row, colored dot beside every label).
- No purple/indigo/pink gradients, glassmorphism, glow shadows, 900 weights, decorative numbers, tracked-caps eyebrows, emoji-as-icons, tiny text.
- Do not change business logic, data flow, routes or remove user-facing features.
- Do not invent stats, quotes or claims.

## Constraints

- App is offline/LAN-first: fonts and all assets must be self-hosted under `public/` (no Google Fonts requests). Icons are inline SVG (one stroke weight, currentColor).
- Must keep `prefers-reduced-motion` support; all motion transform/opacity only.
- Mobile must allow pinch zoom, have ≥44×44 px touch targets for primary controls, contrast ≥4.5:1 body / ≥3:1 large, and be usable at 320 px width.
- `D:\LocalShare` is not a git repo. Before editing, make a backup copy of the source (e.g. `D:\LocalShare.backup-20261222`) excluding `node_modules`.
- Persisted IDs (`wifi-transfer-device-id-v2`, `wifi-transfer-device-name-v2`, `wifi-transfer-auto-accept-v2`, `wifi-transfer-explorer-session-v2`) and all API/socket names stay unchanged.

## Approaches considered (owner picked)

### Android auto-download
- A. **Browser helper + one-time permission (chosen).** Keep everything in `D:\LocalShare`. With Auto Accept on: auto-accepted offers skip the incoming list entirely and immediately trigger a real download (`<a download>` same-origin `/api/transfers/:id/download...`). Add a compact helper when Auto Accept is on (mobile): explains Chrome Android's one-time "Automatic downloads" site permission (Settings → Site settings → Automatic downloads → Allow), plus a "Test download" button (`GET /api/download-test`, tiny text attachment) so Chrome shows its permission prompt once. Shows honest copy that Chrome may still ask the first time; after Allow, files save automatically. Sends/receives from any device to Android use the same recipient-side path.
  Tradeoff: relies on the recipient granting Chrome's site permission once; no APK to install.
- B. Tiny native Android WebView wrapper APK with DownloadListener (true zero-prompt). Rejected for now: extra Android project, build and install; owner picked A.
- C. In-page blob/fetch only (no browser download). Rejected: cannot persist to Downloads automatically on Android without share/save tap and is memory-heavy for large files.

### Visual direction
- **Utility-paper, light + dark (chosen).** Warm paper ground, near-black ink, one vermilion accent; system-following light/dark; print-like type pairing (display serif + clean sans + mono for data). Rejected options: refined dark graphite (keeps the dark app-tool look) and editorial (more magazine than utility).
- Rejected "tasteful minimal white/gray/blue" as another generated default.

### Motion
- **Motion-first transfer card (chosen).** Dedicated transfer card whose "wire" track, traveling packet, speed-reactive fill, count-up %, speed/ETA and completion snap are the reward. Rejected restrained bar-only and "mockups first".

## Treatment direction (unslop-anything "heavy" case)

- **Product.** LocalShare, a neighbourhood file courier: send files between the PC and phone/other devices on the same Wi-Fi, no cloud, no account.
- **Use.** One-handed on a phone during quick transfers; on a PC at a desk alongside other windows. Needs large targets, legible labels, short bursts of attention; trustworthy status at a glance.
- **Character.** direct, warm, a little typewritten.
- **The bright spot.** The active transfer card — the wire between two device nodes and the packet travelling along it, ending in a crisp delivered snap.
- **Signature.** The two-node "wire" track (sender node → receiver node) used in the brand mark and in every transfer card.

### Theme tokens ("Fieldnote", utility-paper)

- Light: paper `#F3EEE4`, raised surface `#FBF8F1`, ink `#1B1A17`, muted ink `#6B665C`, rule `#D5CEC0`, accent vermilion `#C4462A`, accent-ink `#FFF7EF`, ok `#2F6F52`, danger `#A3281F`, warn `#8A5A12`.
- Dark (real palette, not inversion): paper `#121310`, raised `#1B1D18`, ink `#F0EBE0`, muted `#A59E90`, rule `#33362E`, accent `#FF7A57`, accent-ink `#1A0F0A`, ok `#7CC6A0`, danger `#FF8A7A`, warn `#D9A55C`.
- Type: display/brand `Newsreader` (woff2, bundled) — roman only, no italics in headings; body `IBM Plex Sans` (400/500/600 bundled); data (sizes, %, IP, mono timestamps) `IBM Plex Mono` (400/500 bundled). Fallback stacks: `Georgia, 'Times New Roman', serif` / `system-ui, 'Segoe UI', Roboto, sans-serif` / `ui-monospace, Consolas, monospace`. Font files live in `public/fonts/` with OFL license notes.
- Scale: 4-pt spacing (`--space-1..12`), type scale `--text-xs .. --text-3xl` (mobile minimum 12px for metadata, 14–16px body, 28–32px hero), radii 3 steps (`--radius-sm 6px`, `--radius-md 10px`, `--radius-lg 16px`), no 900 weight (max 600). Motion tokens: `--dur-1 140ms`, `--dur-2 220ms`, `--dur-3 420ms`; easings `cubic-bezier(.2,.8,.2,1)` and `cubic-bezier(.4,0,.2,1)`; only transform/opacity animated (plus SVG stroke-dashoffset for the completion check); never `transition: all`.
- Focus: every interactive element has `:focus-visible` outline 2px accent with 2px offset; never removed without replacement.
- Icons: hand-inlined SVG set (arrow-right, laptop, phone, file, folder, upload, download, eye, lock, check, x/cancel, chevron), 1.5px stroke, currentColor, one size per context; labels with text for icon-only buttons (`aria-label`).

### Component/screen plan

- **Shared CSS** `public/tokens.css` (tokens + reset/base + shared controls) imported by both pages; `desktop.css` and `mobile.css` rewritten readable and reduced to layout specifics. Cache-bust query strings on HTML links (`?v=3`).
- **Desktop** (`desktop.html`, `desktop.js`, `desktop.css`):
  - Header: brand mark (two-node wire SVG) + wordmark "LocalShare"; connection status as text ("Connected as <name> · <ip>" / "Reconnecting…") without decorative dot; device-name field with visible label; Auto Accept switch with clear label and helper text.
  - Main two-column (collapses below 900px): left **Send** — device list as selectable rows (device SVG, name, kind, IP; selected state via accent left rule + check), drop zone (dashed rule, upload SVG, "Drop a file here" + "Choose file" button), selected-file row, primary "Send file" button (disabled until device + file chosen). Right **Transfers** — shared transfer cards + "Clear finished". A pending **Incoming** section only renders its list when offers exist; when Auto Accept is on, offers never linger (auto-accepted) and the hint reads "Auto-accept on — files download as they arrive."
  - Remove sidebar, eyebrow `DESKTOP DASHBOARD`, section numbers, gradient/glow, pulse dot online pill, `min-width: 980px`.
  - Copy: plain verbs; status labels turned into human words.
- **Mobile** (`mobile.html`, `mobile.js`, `mobile.css`):
  - Top bar: brand + status text ("Connected · <ip>" / "Offline — reconnecting"), no emoji glyph.
  - Bottom nav: Send, Explore, Transfers — 3 tabs with inline SVG + text label, ≥48px tall, safe-area padding.
  - **Send** screen: heading "Send a file"; nearby devices as full-width rows (name, kind, IP, selected accent rule + check); "Choose file" row + file chip; primary "Send file" button; "Auto-accept incoming files" switch with honest helper; when Auto Accept is on, show the **Auto-download helper**: "Chrome asks once before saving several files. To save without the prompt: tap the site controls icon → Permissions → Automatic downloads → Allow." + "Test download" secondary button (`/api/download-test`). Incoming pending list hidden when auto-accepting; manual offers appear as rows with Accept / Decline.
  - **Transfers** screen: shared transfer cards, with human statuses.
  - **Explore** screen: same paper styling; unlock card with visible `<label>` for the key input (`inputmode="numeric"`, autoComplete off), primary "Unlock PC files", error text; breadcrumbs; file rows with file/folder SVG, name, size/date, 44px action buttons with aria-labels; preview dialog restyled with paper tokens and accessible close button.
  - Viewport: `width=device-width, initial-scale=1, viewport-fit=cover` (remove `maximum-scale=1`); font sizes raised; no pinch block; tested down to 320px.
- **Shared transfer card** `public/transfer-ui.js`:
  - Created by both desktop.js and mobile.js to render/update one card per transfer id inside the existing activity containers (`#activityList`, `#mobileActivity`), preserving their IDs.
  - Markup (semantic): `<article class="transfer" data-status="..." data-direction="in|out">` with top row (file name, size mono, status word), route line ("This PC → Pixel 8 · 192.168.1.42"), the **wire track**: two nodes + line + fill bar + traveling packet (inline SVG/CSS, `--progress: 0..1`; direction reverses for incoming), meta row (bytes / size, speed, ETA), and action row (Cancel while active — emits `transfer:cancel`; server supports it; Clear finished stays on desktop).
  - States & labels: `offered` "Waiting for <name>…", `accepted`/`auto-accepted` "Starting…", `connecting` "Connecting…", `transferring` "Sending…"/"Receiving…", `complete` "Delivered"/"Received", `rejected` "Declined", `failed` "Failed — <reason>", `cancelled` "Cancelled". (Status text is always visible, so color is never the only signal.)
  - Motion: server progress arrives ~180 ms; JS sets `--progress`, the fill uses transform scaleX with 180ms linear transition; packet translateX along the wire with same transition; packet gains a speed-based trail class when throughput is rising/high; % text uses tabular mono and updates with progress; speed and ETA computed client-side (bytes delta / elapsed; ETA = remaining / speed). On `complete`: card switches to delivered state — packet lands, destination node ring expands once, SVG check draws with stroke-dashoffset (~380ms), card settles (no bounce); `navigator.vibrate?.(12)` once on mobile. On failed/rejected/cancelled: motion stops, plain reason text. `prefers-reduced-motion: reduce`: no transform travel, no check draw animation, no vibration; final state shown immediately.
  - No gradients/glow; the wire uses rule color + accent fill; check uses `--ok`.
- **Server** `server.js` (minimal):
  - Add `GET /api/download-test` returning a ~100-byte `text/plain` attachment `LocalShare-download-test.txt` with `Cache-Control: no-store` (used by the mobile one-time permission helper).
  - Add `Cache-Control: no-store` for HTML and set static maxAge shorter/dev friendly or rely on `?v=3` query; keep ETag.
  - No transfer/socket logic changes; all routes/events preserved.
- **README.md**: update the feature list/UI description and the browser auto-download limitation to describe the new helper + one-time Chrome Automatic downloads permission (and that it's still the browser's rule). Mention the new brand name LocalShare and unchanged security/explorer behavior.

## Tests and verification

1. `npm run check` (node --check all JS) passes.
2. New small Node test `test/localshare.test.js` (node --test) for pure logic shared in `public/transfer-ui.js`/`common.js` if exported (e.g. status label mapping, speed/ETA formatting, progress clamping) — run with `node --test`.
3. Run `node <unslop>/detect.js D:/LocalShare/public --platform web --json` before/after: after = 0 findings on changed files or each kept hit explained/waived in `.unslop-anything/chart.md` and report.
4. `node <unslop>/record.js --check` clean after edits (no IDs/links/handlers/routes lost).
5. Manual/e2e in a browser (desktop + mobile viewport tabs):
   - Screenshots at 375/768/1280/1920 widths in light and dark (`prefers-color-scheme` emulation), plus 200% zoom check.
   - Desktop → mobile with Auto Accept on: no Accept row, browser download initiated once, transfer card animates to "Received", completion check + haptic path.
   - Mobile → desktop and "other device" → mobile: same auto-receive path.
   - Auto Accept off: pending offer shown with Accept/Decline; manual accept downloads.
   - Explorer unlock/roots/list/preview/download still work.
   - Reduced-motion: final state shown without travel/ripple/vibrate.
6. Save the unslop visit report to `.unslop-anything/visits/2026-12-22-localshare.md` and chart to `.unslop-anything/chart.md`.
7. Backup original source to `D:\LocalShare.backup-20261222` before any edit.

## Builder-check resolutions (my calls, 2026-12-22)

A fresh reviewer read this doc and raised four gaps. Resolved as follows (can be overridden before build):

1. **If Chrome suppresses the download after auto-accept.** The receiver keeps the download URL. If no progress byte arrives within ~5 s of auto-accept (or the page becomes visible again and the transfer is still unstarted), the transfer card changes from "Starting…" to a recovery state with one plain button: **"Tap to save <file>"** — a user-gesture click on the same `/api/transfers/:id/download?token=…` URL. The sender's card reads "Waiting for <name>'s phone to start saving…" until the receiver requests the stream, then progresses normally. No transfer server logic change. Card state added: `needs-tap`.
2. **"Test download" helper.** A single download cannot grant the multi-download permission, so the helper button "Allow automatic downloads" triggers **two** tiny `/api/download-test` attachments ~350 ms apart (in the button's user-activation window) to deliberately provoke Chrome's multiple-automatic-downloads prompt where Chrome chooses to show it; it is also a plain download smoke test. The helper always shows the manual path as well (site controls → Permissions → Automatic downloads → Allow) because Chrome may not prompt. Auto-download verification on its phone: owner performs one real Android Chrome check (first-run prompt + allow + second file auto-saves); automated tests cover the app's DOM/state logic only.
3. **Browser gating.** The Chrome-specific helper text/button is shown only on Android Chrome (UA contains Android + Chrome/ and not Edg/OPR/SamsungBrowser/Firefox/FxiOS). Other mobile browsers get only the neutral line "Your browser controls download prompts; files may need a tap to save." and the generic auto-download attempt/skip behavior; iOS Safari gets the same neutral line. The `needs-tap` recovery state (item 1) covers all of them.
4. **Turning Auto Accept ON with pending offers.** Flipping Auto Accept on immediately auto-accepts every pending incoming offer and starts its download path (consistent with the label). Turning it off leaves any pending offers manual. Auto-accept ON with no pending offers behaves as before.
5. **Cancel control.** Active transfer cards get a quiet "Cancel" text button (emits existing `transfer:cancel`); completed/failed rows keep no action except desktop's "Clear finished".

## Left to the builder

- Exact font files/weights to fetch (subset woff2) and their OFL notes; if download is unavailable, use the fallback stacks above and record it.
- Exact inline SVG paths for the icon set and brand mark.
- CSS structure details and whether to keep minified or readable CSS (readable preferred).
- Transfer card DOM details and rAF/tween implementation for the percent count-up.
- Whether to add an explicit light/dark manual toggle (default: follow system only).
- Any additional waived detector hits with reasons in the chart.
