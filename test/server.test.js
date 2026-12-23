'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

async function waitForServer(base, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${base}/api/info`);
      if (r.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('server did not start in time');
}

test('GET /api/download-test returns a private attachment with the expected headers and body', async (t) => {
  const PORT = await getFreePort();
  const BASE = `http://127.0.0.1:${PORT}`;
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', EXPLORER_KEY: '123456', HTTPS_PORT: '0', LOCALSHARE_SHOW_HOST_KEY: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  t.after(() => { if (!child.killed) child.kill(); });
  await waitForServer(BASE);

  const info = await fetch(`${BASE}/api/info`);
  assert.equal(info.status, 200);
  const infoBody = await info.json();
  assert.equal(infoBody.noServerTransferStorage, true);
  assert.equal(infoBody.explorerKey, '123456');

  const cors = await fetch(`${BASE}/api/info`, { headers: { Origin: 'http://tauri.localhost' } });
  assert.equal(cors.headers.get('access-control-allow-origin'), 'http://tauri.localhost');
  const preflight = await fetch(`${BASE}/api/transfers/test/upload`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'http://tauri.localhost',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type,x-transfer-token'
    }
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), 'http://tauri.localhost');
  assert.match(preflight.headers.get('access-control-allow-headers') || '', /X-Transfer-Token/i);
  const foreign = await fetch(`${BASE}/api/info`, { headers: { Origin: 'https://evil.example' } });
  assert.equal(foreign.headers.get('access-control-allow-origin'), null);

  const res = await fetch(`${BASE}/api/download-test?n=1`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /text\/plain/);
  assert.match(res.headers.get('content-disposition') || '', /attachment/);
  assert.match(res.headers.get('content-disposition') || '', /LocalShare-download-test-1\.txt/);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const text = await res.text();
  assert.match(text, /^LocalShare download test/);

  const unsafe = await fetch(`${BASE}/api/download-test?n=<script>`);
  assert.equal(unsafe.status, 200);
  assert.match(unsafe.headers.get('content-disposition') || '', /LocalShare-download-test-0\.txt/);
  await unsafe.text();
});
