# LocalShare

A small local-network file transfer tool: one Node.js process on the PC, opened in a desktop browser and on phones on the same Wi-Fi. Pick a nearby device, send a file, watch it arrive. No account, no cloud, no upload folder.

## What it does

### Desktop
- Shows devices online on the same network with name, kind and LAN IP.
- Send one or more files to a selected device by dropping them or choosing them. Multi-file sends are offered as one batch; the receiver accepts or declines the batch once and then downloads the files one at a time.
- Live transfer cards use the Obsidian &amp; Gold 8 × 40 pixel wall: a staggered opening beat, gold squares filling row by row, percentage, bytes, speed, ETA, Cancel / Tap to save, and a gold check + spark landing on completion.
- Manual Accept or **Auto-accept** for incoming files, with a five-second "Tap to save" recovery if the browser suppresses a download.
- Active transfers can be cancelled.

### Mobile
- Purpose-built phone layout with three tabs: **Send**, **Explore**, **Transfers** (not the desktop page squeezed onto a phone).
- Send multiple files to any online device, or accept/decline incoming batch offers as a group.
- **Auto-accept**: incoming offers skip the Accept row and start downloading at once, strictly one file at a time so each file gets the full Wi-Fi link. A one-time helper explains how to let Chrome on Android save several files without asking each time.
- **HTTPS with a local CA**: the phone warns "File can't be downloaded securely" for downloads over plain HTTP. When OpenSSL is available, LocalShare also serves HTTPS (port 3443) from a per-machine LocalShare CA; the mobile page links to the one-time CA certificate download and the HTTPS address.
- **Explore host**: unlock the Node host PC with the Explorer Key, browse its readable drives and folders, preview common images/video/audio/PDF, and download files to the phone.

### Look
- Utility-paper theme ("Fieldnote"): warm paper, ink text, one vermilion accent, real light and dark palettes that follow the system.
- Local bundled fonts (Newsreader, IBM Plex Sans, IBM Plex Mono) — no runtime CDN requests.
- Fieldnote pages use flat paper surfaces, no gradients, decorative numbers, emoji icons or coloured status-dot decorations. The owner-approved transfer card is the exception: obsidian glass with gold border/type, gold pixel glow and landing sparks.
- Transfer card uses the owner-approved Obsidian &amp; Gold treatment (dark obsidian glass, champagne-gold type and border, gold pixel wall) on both light and dark pages.
- Respects `prefers-reduced-motion` (even 8 × 40 wall with no opening, particles, sparks, check animation or vibration).

## Transfer behaviour

Normal device-to-device transfers are **not saved to disk by the Node server**. After the receiver accepts, the sender's HTTP upload stream is connected directly to the receiver's HTTP download response. The Node process is a streaming relay only.

- No application-configured file-size cap.
- No application-configured bandwidth throttle. Sockets enable TCP_NODELAY/keep-alive and the relay uses 1 MB stream buffers, so loopback transfers run at link speed.
- Batches are accepted and downloaded strictly one file at a time on the receiver, so one file never competes with the next for Wi-Fi bandwidth.
- No upload folder or temporary transfer file.

Actual throughput is limited by Wi-Fi, device storage, browser, operating system and hardware.

## Android "File can't be downloaded securely"

Chrome on Android warns about file downloads from plain HTTP origins. A bare self-signed certificate still triggers the warning, so LocalShare creates a persistent local CA once (with the machine's OpenSSL binary) and signs a leaf certificate whose SANs match the current LAN IPv4 addresses:

- HTTP stays available on port 3000; HTTPS listens on port 3443 by default.
- `GET /localshare-ca.crt` serves only the public CA certificate.
- On the phone's HTTP page, the **Remove the insecure-download warning** helper has a **Download certificate** button and the HTTPS address. Open the downloaded certificate in Android settings to install it as a trusted CA, then open the HTTPS address. The certificate installs once; if the PC's LAN IP changes, the leaf is regenerated automatically for the new SANs.
- Set `HTTPS_PORT=0` to disable HTTPS. If OpenSSL is not found (on Windows it is usually bundled with Git for Windows), the server logs a notice and serves HTTP only.
- The private CA key lives in `.tls/localshare-ca.key` — do not share or commit the `.tls/` folder. Ports 3000 and 3443 must both be allowed through the Windows firewall.
- HTTPS fixes the insecure-download warning, not Chrome Safe Browsing's block on dangerous file types.

## Android auto-accept and the browser download prompt

With **Auto-accept** on, the app accepts an incoming offer immediately (no Accept row) and triggers the file download itself. Android Chrome still controls file writes:

- The first time a site starts more than one download without a tap, Chrome may ask permission. On Android Chrome the in-app helper shows the manual path: site controls next to the address → **Permissions** → **Automatic downloads** → **Allow**. The **Try automatic download** button requests two tiny test files so Chrome can show its prompt; it is a smoke test, not a guarantee that Chrome will ask.
- After Chrome's permission is allowed, incoming files save to Downloads without a per-file prompt.
- Other mobile browsers (iOS Safari, Firefox, Samsung Internet, Edge) do not have that setting; the app shows a neutral note instead, still attempts the download, and falls back to a **Tap to save** button on the transfer card if the browser suppressed it.
- If a download never connects within about five seconds, the receiver's card shows **Tap to save** with the same one-use URL; the sender's card stays in "Connecting…". A transfer the browser genuinely refuses is not lost silently.
- Chrome may block some file types it considers dangerous (for example `.bin` or executables); that is Chrome's Safe Browsing rule, not LocalShare.

## Host Explorer security

The mobile host explorer can read/download from the Node host machine's readable drives. For safety it is protected by an **Explorer Key**.

Every server start prints a key such as:

```text
Explorer Key:   482731
```

Enter that key in the mobile Explore tab. The resulting explorer session lasts up to 12 hours and is invalidated when the Node server restarts.

Set a fixed key before starting:

### PowerShell
```powershell
$env:EXPLORER_KEY = "your-private-key"
npm start
```

### CMD
```bat
set EXPLORER_KEY=your-private-key
npm start
```

Do not expose this server directly to the public internet. The explorer intentionally grants broad read/download access to the host filesystem after authentication.

## Requirements

- Node.js 20 or newer
- OpenSSL (optional, for HTTPS; included with Git for Windows)
- All participating devices on a network where they can reach the host PC

If phones cannot open the displayed LAN address, check router/client-isolation settings and the host firewall.

## Start

```bash
npm install
npm start
```

The terminal prints addresses similar to:

```text
 Host PC:        http://localhost:3000
 LAN address:    http://192.168.1.25:3000
 HTTPS PC:       https://localhost:3443
 HTTPS LAN:      https://192.168.1.25:3443
 CA cert:        http://192.168.1.25:3000/localshare-ca.crt
 Explorer Key:   482731
```

Open the LAN address on the Android device and on other PCs.

- `/` serves the mobile page to mobile user agents and the desktop page to desktop browsers.
- `/mobile` forces the mobile UI.
- `/desktop` forces the desktop UI.

## Native apps (Tauri)

Both native shells reuse the same HTML/CSS/JS in `public/` so the look matches the browser version. `node scripts/prepare-native.js` copies the mobile UI into `apps/tauri/ui` (with `connect.html`/`index.html` for first-run PC pairing) and packages the Node server into `apps/tauri/src-tauri/resources/server` for Windows.

- **Windows** (`apps/tauri/src-tauri`): a Tauri window starts the bundled Node runtime + server on port 3000/3443 and loads `http://127.0.0.1:3000/desktop`, so every existing feature works unchanged. The Explorer Key is shown in the desktop header only for the local native app. Build the NSIS installer with `cargo tauri build` after running `node scripts/prepare-native.js`; it installs per-user.
- **Android** (`apps/tauri`, arm64 debug APK): the bundled `mobile.html` UI asks for the PC address (`192.168.x.x:3000`) on first launch, then connects cross-origin over HTTP. The server allows only `http(s)://tauri.localhost` origins for CORS/Socket.IO. Incoming files go through a Kotlin `DownloadPlugin` to Android `DownloadManager`, which saves to public Downloads and avoids Chrome's insecure-download warning; **Device settings → Change PC address** switches servers. Build with `cargo tauri android build --apk --debug --target aarch64` after installing Java 17+, Android SDK 37, NDK 27, and the Rust Android targets. On Windows without Developer Mode, Tauri's jniLibs symlink step fails: build the Rust `.so`, copy it to `gen/android/app/src/main/jniLibs/arm64-v8a/`, and run the generated Gradle project with the `rustBuild*` tasks excluded.
- `apps/tauri/web/connect.html` is the PC pairing screen.

## Windows firewall

The first time Node listens on the LAN, Windows may ask whether Node.js can communicate on private networks. Allow it on **Private networks** if this is your trusted home/local network.

## Scripts and tests

```bash
npm run check   # node --check on server and browser scripts
npm test        # node --test (pure helper tests + /api/download-test HTTP test)
```

## Files

- `server.js` — Express static server, optional HTTPS listener, Socket.IO presence/offers/accept/progress, streaming upload→download relay, host explorer API, `/api/download-test`, `/localshare-ca.crt`
- `lib/local-tls.js` — persistent local CA + LAN-IP leaf certificate generation using OpenSSL
- `public/tokens.css` — shared design tokens, fonts, base controls (8 states), reduced-motion rules
- `public/transfer-ui.css` — shared Obsidian &amp; Gold pixel-wall transfer card
- `public/transfer-ui.js` — shared transfer card renderer, pixel-wall animation driver and pure fill-plan helpers (UMD, tested by Node)
- `public/common.js` — device id/name, auto-accept preference storage, native base-URL + download bridge helpers, formatting, XHR upload
- `public/vendor/socket.io.min.js` — bundled Socket.IO browser client used by both web and native pages
- `apps/tauri/` — Tauri 2 project for Windows host and Android client shells (Rust `src-tauri`, Kotlin `DownloadPlugin`, generated Gradle project, `web/connect.html`)
- `scripts/prepare-native.js` — copies the shared UI into `apps/tauri/ui` and bundles the Node server/runtime resources for Windows
- `public/desktop.html` / `desktop.css` / `desktop.js` — desktop page
- `public/mobile.html` / `mobile.css` / `mobile.js` — mobile page
- `public/fonts/` — bundled woff2 fonts + `LICENSES.txt`
- `test/` — Node tests
- `.tls/` — generated local CA and leaf certificate (private; created at runtime)
- `docs/superpowers/` — design spec and implementation plan

## Architecture

- Express: static UI + streaming HTTP endpoints
- Socket.IO: presence, transfer offers/acceptance and progress metadata
- Normal transfers: sender HTTP body → Node Transform progress counter → recipient HTTP response
- Host files: `fs.createReadStream()` → authenticated one-time browser stream ticket
- No database required
- No transfer upload directory
