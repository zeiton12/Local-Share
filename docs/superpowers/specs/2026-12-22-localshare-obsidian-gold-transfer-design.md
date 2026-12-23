# LocalShare — Obsidian & Gold Night Glow transfer card (design)

Date: 2026-12-22
Status: Approved by owner via mockup `D:\LocalShare\docs\mockups\obsidian-gold-transfer-mockup.html` (option 01, used for both upload and download)
Scope: `public/transfer-ui.js`, `public/transfer-ui.css`, `public/desktop.html`, `public/mobile.html`, `test/transfer-ui.test.js`, `README.md`, `.unslop-anything/*`. No server/socket changes.

## Intent and why

The owner picked the **Night Glow × Pixel Wall** concept for LocalShare's shared transfer card and then chose the **Obsidian & Gold** treatment for **both upload and download**. The earlier "Wire" card (two nodes + travelling packet) is replaced by an 8 × 40 gold pixel wall inside an obsidian-and-gold card: a rewarding, legible progress animation that still tells the truth about transfer state, speed, bytes, errors and cancel/tap-to-save actions.

The fill rule was settled with the owner: a staggered opening beat where each row's first square spawns at a random moment (fast/slow tagged waves), rows move left → right while the first column fills, then the moment the last first-column square lands every row keeps its place and switches to a fresh independent random speed; all 320 squares are lit at 100%.

## Goals

- Replace the shared transfer card on desktop and mobile with the Obsidian & Gold card (same look for sending and receiving).
- Drive the wall from real progress: opening beat time-boxed at **450 ms** starting when the transfer becomes `transferring`; after that smooth progress drives the lit cells; completion lights all 320 squares and plays the gold landing (check badge, gold sparks, one 12 ms haptic where enabled).
- Keep every existing card capability: file name, size, route, status words, percentage, bytes, speed, ETA, error reason, Cancel while active, Tap to save for `needs-tap`, Clear finished, `is-landed` once, empty state.
- Keep accessibility: `role="progressbar"` with live `aria-valuenow`, visible status text (never color-only), 44 px touch targets, contrast ≥ 4.5:1 for text, `prefers-reduced-motion` support.
- Extend Node unit tests to cover the opening/post-opening fill rules.

## Non-goals

- No rainbow or Liquid Gold download variant (owner chose option 01 for both directions).
- No rainbow arc, no server changes, no new dependencies, no framework.
- No restyling of the surrounding Fieldnote pages in light/dark themes: only the transfer card becomes obsidian + gold.

## Anti-goals

- No purple/blue neon; the card stays obsidian `#0b0b0d`-family with champagne/gold accents (`#d6b25e`, `#f0d489`) and ivory text (`#f1ebdc`).
- The transfer card must not hide failure/cancel states behind animation; non-complete terminal states freeze the wall and show the plain reason.
- Do not let animation invent completion: only the server's `complete` status lights all 320 cells.

## Constraints

- Offline/LAN-only; fonts bundled in `public/fonts/`.
- Keep all existing element IDs in `desktop.html`/`mobile.html`; add no IDs. Keep `LocalTransferUI` UMD exports and existing helper names.
- Keep `record.js --check` behavior unchanged apart from cache-bust query strings (already waived in `.unslop-anything/chart.md`).
- `D:\LocalShare` is not a git repo; back up the current source before editing.

## Approaches considered

- Keep the Wire card (rejected: owner chose the pixel wall).
- Paper Parcel & Stamp (rejected by owner).
- Night Glow with live rainbow / Liquid Gold download (rejected: owner wants option 01 gold for both directions).
- **Obsidian & Gold Night Glow card for both directions (chosen).**

## Card anatomy (approved mockup, wired to real fields)

```
[thumb: file icon → gold check on complete]  file-name                [pct %]
                                            size · from → to · ip      status
[ 8 × 40 gold pixel wall: unlit dark squares, lit gold squares, white-gold hot frontier,
  per-row glow, gold micro-sparks, gold landing burst on complete                    ]
bytes / size                                            speed · eta
(error reason line when failed/cancelled)
[Cancel] [Tap to save]   (only while relevant; hidden when complete/terminal)
```

- Theme is fixed (obsidian/gold) on both light and dark Fieldnote pages; card-local CSS variables hold the gold palette.
- Buttons on the card get dark-card overrides: gold hairline ghost for Cancel, gold gradient for Tap to save, gold focus ring.
- Complete: border becomes bright gold, percentage/status/footer turn champagne, file thumb flips to gold check, 12 gold burst sparks. Status still reads "Delivered" / "Received".
- Failed/cancelled/rejected: no gold landing; wall freezes; status + reason shown in rose (`#ff9c8a`).

## Wall animation rules (pure helpers in `transfer-ui.js`)

- Grid: `GRID_COLS = 40`, `GRID_ROWS = 8` (320 cells), rows always prefix-filled left → right.
- `OPENING_MS = 450`.
- `openingPlan(rng)`:
  - tags: coin flip per row (`rng() < 0.5` = fast); clamp so 2–6 rows are fast (always ≥ 2 slow).
  - fast rows: `spawnAt = (0.02 + rng() * 0.54) * 450`, `target = 4 + rng() * 2` columns.
  - slow rows: `spawnAt = (0.44 + rng() * 0.50) * 450`, `target = 1.15 + rng() * 0.85` columns; the slow row with the latest spawn is moved to `(0.95 + rng() * 0.04) * 450` so the opening closes near 450 ms.
  - `openingEnd = max(spawnAt)` (≈ 427.5–445.5 ms).
  - `frontierAt(rowPlan, openingEnd, elapsed)`: 0 before spawn; at spawn = 1 (first square lit); linear from 1 to `target` between spawn and `openingEnd`; target at/after `openingEnd`; if `openingEnd - spawnAt <= 0.001`, returns 1.
- Opening closes at the frame where `elapsed >= openingEnd`; all first-column squares are lit then.
- `postOpeningPlan(frontiers, closeProgress, rng)`:
  - cells already lit during the opening (`c + 1 <= F + 1e-6`) get threshold `-1`;
  - each row picks `endP = 0.78 + rng() * 0.22`; if `endP <= e + 0.08`, `endP = min(1, e + 0.12 + rng() * 0.08)`;
  - remaining cells get strictly increasing thresholds across `[e, endP]` with small jitter clamped to `[prev + spacing * 0.05, endP]`; `e = closeProgress` (the wall's smoothed progress at closure).
  - At progress 1 every cell is lit; each row finishes at its own `endP`.
- `linearWallThresholds()`: for `prefers-reduced-motion`, each cell threshold = `(col + 1) / 40` (plain 8 × 40 progress wall, no opening, no sparks/badge animation, no vibration).
- Driver (real app):
  - starts the opening on the first `transferring` sync (wall-clock `performance.now()`); `shown` progress eases toward the latest actual progress with `τ = 120 ms` (server emits progress at most every 180 ms) and snaps when within `4e-4`.
  - after closure, rAF ticks paint cells from `shown` against thresholds; loop stops when `shown` converges to the target and resumes on the next progress sync.
  - `complete`: cancel loop, light all 320 cells, show gold landing once; `failed`/`cancelled`/`rejected`: cancel loop, clear hot cells, hide glow/particles, leave existing lit cells frozen.
  - percentage text, bytes, speed, ETA, `aria-valuenow` always reflect the activity's actual values.

## Verification

- `npm run check`, `node --test` (existing tests + new wall-fill tests), unslop detector on changed `public` files, `record.js --check` (expected only previous link-query waivers).
- Headless Chrome e2e (desktop 1280 + mobile 390, real server): send/receive with auto-accept on/off, cancel, needs-tap recovery, clear finished, reduced motion, light/dark screenshots, 320 px overflow check; assert card has 8 rows × 40 cells, completion lights 320 cells, `is-landed` set once.
- Update README and `.unslop-anything` visit/chart notes.
