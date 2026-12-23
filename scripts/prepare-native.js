'use strict';

/* Builds the runtime assets shared by the Tauri shells:
 *  - apps/tauri/ui        bundled mobile UI + connect screen (Android)
 *  - apps/tauri/src-tauri/resources/server  bundled Node host (Windows)
 * Run from anywhere: node scripts/prepare-native.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const TAURI = path.join(ROOT, 'apps', 'tauri');
const PUBLIC = path.join(ROOT, 'public');
const UI = path.join(TAURI, 'ui');
const WEB = path.join(TAURI, 'web');
const SERVER_RES = path.join(TAURI, 'src-tauri', 'resources', 'server');

function rmrf(p) { fs.rmSync(p, { recursive: true, force: true }); }
function copy(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(src, dest, { recursive: true, dereference: true });
}

// 1. Vendor the Socket.IO browser client so the app UI does not depend on the host for it.
const socketClient = path.join(ROOT, 'node_modules', 'socket.io', 'client-dist', 'socket.io.min.js');
if (!fs.existsSync(socketClient)) throw new Error('socket.io browser client not found (run npm install).');
copy(socketClient, path.join(PUBLIC, 'vendor', 'socket.io.min.js'));

// 2. Bundled mobile UI for Android.
rmrf(UI);
fs.mkdirSync(UI, { recursive: true });
copy(PUBLIC, UI);
for (const name of ['index.html', 'connect.html']) {
  copy(path.join(WEB, name), path.join(UI, name));
}

// 3. Bundled host server for Windows (Node runtime + app + production dependencies).
rmrf(SERVER_RES);
fs.mkdirSync(SERVER_RES, { recursive: true });
copy(process.execPath, path.join(SERVER_RES, 'node.exe'));
for (const name of ['server.js', 'package.json', 'package-lock.json']) {
  copy(path.join(ROOT, name), path.join(SERVER_RES, name));
}
copy(path.join(ROOT, 'lib'), path.join(SERVER_RES, 'lib'));
copy(PUBLIC, path.join(SERVER_RES, 'public'));

// Copy only production dependencies (keep dev dependencies out of the installer).
const nmSrc = path.join(ROOT, 'node_modules');
const nmDest = path.join(SERVER_RES, 'node_modules');
fs.mkdirSync(nmDest, { recursive: true });
function copyDep(name) {
  const src = path.join(nmSrc, name);
  if (!fs.existsSync(src)) return;
  const dest = path.join(nmDest, name);
  if (fs.existsSync(dest)) return;
  copy(src, dest);
  // Follow npm's flat node_modules: copy nested node_modules too.
  const nested = path.join(src, 'node_modules');
  if (fs.existsSync(nested)) {
    for (const child of fs.readdirSync(nested)) {
      const target = path.join(nmDest, child);
      if (!fs.existsSync(target)) copy(path.join(nested, child), target);
    }
  }
}
// Runtime dependency graph required by server.js.
const queue = ['express', 'socket.io'];
const seen = new Set();
while (queue.length) {
  const name = queue.shift();
  if (seen.has(name)) continue;
  seen.add(name);
  copyDep(name);
  const pkgFile = path.join(nmSrc, name, 'package.json');
  if (!fs.existsSync(pkgFile)) continue;
  const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
  for (const dep of Object.keys(pkg.dependencies || {})) queue.push(dep);
}
// Copy any remaining top-level runtime packages that the flat graph missed.
for (const entry of fs.readdirSync(nmSrc)) {
  if (entry.startsWith('.')) continue;
  const pkgFile = path.join(nmSrc, entry, 'package.json');
  if (!fs.existsSync(pkgFile)) continue;
  const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
  if (pkg.devDependencies && pkg.name && pkg.name.includes('tauri')) continue;
  copyDep(entry);
}

console.log(`Prepared Tauri UI at ${UI}`);
console.log(`Prepared host server at ${SERVER_RES}`);
