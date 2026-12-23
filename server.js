'use strict';

const express = require('express');
const http = require('http');
const https = require('https');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const crypto = require('crypto');
const { Transform } = require('stream');
const { Server } = require('socket.io');
const { ensureLocalTls } = require('./lib/local-tls');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const HTTPS_PORT = process.env.HTTPS_PORT === '0' ? 0 : Number(process.env.HTTPS_PORT || 3443);
let tlsInfo = null;
let httpsServer = null;
const PUBLIC_DIR = path.join(__dirname, 'public');
const EXPLORER_KEY = String(process.env.EXPLORER_KEY || crypto.randomInt(100000, 1000000));
const EXPLORER_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const NATIVE_ORIGINS = new Set(['http://tauri.localhost', 'https://tauri.localhost']);
const DATA_DIR = process.env.LOCALSHARE_DATA_DIR ? path.resolve(process.env.LOCALSHARE_DATA_DIR) : __dirname;

function isNativeOrigin(origin) {
  return NATIVE_ORIGINS.has(String(origin || '').replace(/\/+$/, ''));
}

function isLoopbackAddress(addr) {
  const ip = String(addr || '').replace(/^::ffff:/, '');
  return ip === '127.0.0.1' || ip === '::1';
}

const TICKET_TTL_MS = 2 * 60 * 1000;
const TRANSFER_TTL_MS = 30 * 60 * 1000;

const app = express();
const server = http.createServer(app);
function tuneSocket(socket) {
  socket.setNoDelay(true);
  socket.setKeepAlive(true, 30000);
}
server.on('connection', tuneSocket);
const io = new Server(server, {
  maxHttpBufferSize: 1024 * 1024,
  pingTimeout: 30000,
  pingInterval: 20000,
  cors: {
    origin: (origin, callback) => callback(null, isNativeOrigin(origin))
  }
});

// Do not impose application-level transfer timeouts.
server.timeout = 0;
server.requestTimeout = 0;
server.keepAliveTimeout = 65000;

app.disable('x-powered-by');
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (isNativeOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Transfer-Token, X-Explorer-Session');
    res.setHeader('Access-Control-Max-Age', '600');
    if (req.method === 'OPTIONS') return res.status(204).end();
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});
app.use(express.json({ limit: '64kb' }));
app.use(express.static(PUBLIC_DIR, { etag: true, maxAge: '1h' }));

const devices = new Map(); // deviceId -> device
const socketToDevice = new Map(); // socketId -> deviceId
const transfers = new Map(); // transferId -> transfer
const explorerSessions = new Map(); // sessionToken -> { expiresAt }
const streamTickets = new Map(); // ticket -> { path, disposition, expiresAt }

function normalizeIp(ip) {
  if (!ip) return 'unknown';
  return ip.replace(/^::ffff:/, '') === '::1' ? '127.0.0.1' : ip.replace(/^::ffff:/, '');
}

function safeName(name, fallback = 'Unknown device') {
  const clean = String(name || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80);
  return clean || fallback;
}

function safeFileName(name) {
  const base = path.basename(String(name || 'file'));
  return base.replace(/[\r\n"\\/]/g, '_').slice(0, 240) || 'file';
}

function publicDevice(device) {
  return {
    id: device.id,
    name: device.name,
    ip: device.ip,
    kind: device.kind,
    autoAccept: Boolean(device.autoAccept),
    connectedAt: device.connectedAt
  };
}

function emitDeviceList() {
  io.emit('devices:list', Array.from(devices.values()).map(publicDevice));
}

function getSocketForDevice(deviceId) {
  const d = devices.get(deviceId);
  return d ? io.sockets.sockets.get(d.socketId) : null;
}

function randomToken(bytes = 24) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function cleanupTransfer(id, reason) {
  const t = transfers.get(id);
  if (!t) return;
  // Mark settled before destroying streams so the pipe's close/error handlers do
  // not emit a late transfer:failed after the intentional transfer:ended.
  t.completed = true;
  t.status = 'cancelled';
  if (t.uploadReq && !t.uploadReq.destroyed) t.uploadReq.destroy();
  if (t.downloadRes && !t.downloadRes.writableEnded) t.downloadRes.destroy();
  transfers.delete(id);
  if (reason) {
    getSocketForDevice(t.fromDeviceId)?.emit('transfer:ended', { id, reason });
    getSocketForDevice(t.toDeviceId)?.emit('transfer:ended', { id, reason });
  }
}

function emitTransferProgress(t, force = false) {
  const now = Date.now();
  if (!force && now - (t.lastProgressEmit || 0) < 180) return;
  t.lastProgressEmit = now;
  const payload = {
    id: t.id,
    bytes: t.bytesTransferred,
    size: t.size,
    status: t.status,
    startedAt: t.startedAt || null
  };
  getSocketForDevice(t.fromDeviceId)?.emit('transfer:progress', payload);
  getSocketForDevice(t.toDeviceId)?.emit('transfer:progress', payload);
}

function maybeStartPipe(t) {
  if (t.pipeStarted || !t.uploadReq || !t.downloadRes) return;
  t.pipeStarted = true;
  t.status = 'transferring';
  t.startedAt = Date.now();
  t.bytesTransferred = 0;

  const counter = new Transform({
    highWaterMark: 1024 * 1024,
    transform(chunk, enc, cb) {
      t.bytesTransferred += chunk.length;
      emitTransferProgress(t, false);
      cb(null, chunk);
    }
  });

  const finishSuccess = () => {
    if (t.completed) return;
    t.completed = true;
    t.status = 'complete';
    emitTransferProgress(t, true);
    const payload = { id: t.id, status: 'complete', bytes: t.bytesTransferred, size: t.size };
    getSocketForDevice(t.fromDeviceId)?.emit('transfer:complete', payload);
    getSocketForDevice(t.toDeviceId)?.emit('transfer:complete', payload);
    setTimeout(() => transfers.delete(t.id), 60_000).unref?.();
  };

  const fail = (reason) => {
    if (t.completed) return;
    t.completed = true;
    t.status = 'failed';
    getSocketForDevice(t.fromDeviceId)?.emit('transfer:failed', { id: t.id, reason });
    getSocketForDevice(t.toDeviceId)?.emit('transfer:failed', { id: t.id, reason });
    if (t.downloadRes && !t.downloadRes.writableEnded) t.downloadRes.destroy();
    if (t.uploadReq && !t.uploadReq.destroyed) t.uploadReq.destroy();
    setTimeout(() => transfers.delete(t.id), 30_000).unref?.();
  };

  t.uploadReq.on('aborted', () => fail('Sender stopped the upload.'));
  t.uploadReq.on('error', () => fail('Sender connection failed.'));
  t.downloadRes.on('close', () => {
    if (!t.downloadRes.writableEnded && !t.completed) fail('Receiver stopped the download.');
  });
  counter.on('error', () => fail('Transfer stream failed.'));
  t.downloadRes.on('finish', finishSuccess);

  t.uploadReq.pipe(counter).pipe(t.downloadRes);
  emitTransferProgress(t, true);
}

function requireExplorerSession(req, res, next) {
  const token = String(req.headers['x-explorer-session'] || '');
  const session = explorerSessions.get(token);
  if (!session || session.expiresAt < Date.now()) {
    if (token) explorerSessions.delete(token);
    return res.status(401).json({ error: 'Explorer session is locked or expired.' });
  }
  session.expiresAt = Date.now() + EXPLORER_SESSION_TTL_MS;
  req.explorerSession = token;
  next();
}

async function getHostRoots() {
  if (process.platform === 'win32') {
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
    const checks = await Promise.all(letters.map(async (letter) => {
      const root = `${letter}:\\`;
      try {
        await fsp.access(root, fs.constants.R_OK);
        return { name: `${letter}:`, path: root, type: 'drive' };
      } catch {
        return null;
      }
    }));
    return checks.filter(Boolean);
  }

  const roots = [{ name: '/', path: '/', type: 'root' }];
  for (const candidate of ['/mnt', '/media', '/Volumes']) {
    try {
      const stat = await fsp.stat(candidate);
      if (stat.isDirectory()) roots.push({ name: candidate, path: candidate, type: 'mounts' });
    } catch {}
  }
  return roots;
}

function isAbsoluteHostPath(value) {
  if (!value || typeof value !== 'string') return false;
  return path.isAbsolute(value);
}

function mimeFromName(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const map = {
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp',
    '.bmp': 'image/bmp', '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json; charset=utf-8',
    '.pdf': 'application/pdf', '.zip': 'application/zip', '.apk': 'application/vnd.android.package-archive'
  };
  return map[ext] || 'application/octet-stream';
}

app.get('/', (req, res) => {
  const ua = String(req.headers['user-agent'] || '');
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  res.sendFile(path.join(PUBLIC_DIR, mobile ? 'mobile.html' : 'desktop.html'));
});

app.get('/desktop', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'desktop.html')));
app.get('/mobile', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'mobile.html')));

app.get('/api/info', (req, res) => {
  const info = {
    hostname: os.hostname(),
    platform: process.platform,
    noServerTransferStorage: true,
    httpsEnabled: Boolean(tlsInfo),
    httpsPort: tlsInfo ? HTTPS_PORT : null,
    caCertUrl: tlsInfo ? '/localshare-ca.crt' : null
  };
  if (process.env.LOCALSHARE_SHOW_HOST_KEY === '1' && isLoopbackAddress(req.socket.remoteAddress)) {
    info.explorerKey = EXPLORER_KEY;
  }
  res.json(info);
});

// Public LocalShare CA certificate (no private key) for one-time Android trust.
app.get('/localshare-ca.crt', (_req, res) => {
  if (!tlsInfo) return res.status(404).send('HTTPS is not enabled.');
  res.setHeader('Content-Type', 'application/x-x509-ca-cert');
  res.setHeader('Content-Disposition', 'attachment; filename="localshare-ca.crt"');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(tlsInfo.caCertPath, { dotfiles: 'allow' });
});

// Tiny attachment used by the mobile "allow automatic downloads" helper.
// It is only a smoke test / prompt provocation: no data leaves the device.
app.get('/api/download-test', (req, res) => {
  const n = String(req.query.n || '1').replace(/[^0-9]/g, '').slice(0, 3) || '0';
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="LocalShare-download-test-${n}.txt"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send('LocalShare download test\r\n');
});

app.post('/api/host/unlock', (req, res) => {
  const supplied = String(req.body?.key || '').trim();
  const a = Buffer.from(supplied);
  const b = Buffer.from(EXPLORER_KEY);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(403).json({ error: 'Incorrect Explorer Key.' });
  }
  const token = randomToken(32);
  explorerSessions.set(token, { expiresAt: Date.now() + EXPLORER_SESSION_TTL_MS });
  res.json({ sessionToken: token, expiresInMs: EXPLORER_SESSION_TTL_MS });
});

app.post('/api/host/lock', requireExplorerSession, (req, res) => {
  explorerSessions.delete(req.explorerSession);
  res.json({ ok: true });
});

app.get('/api/host/roots', requireExplorerSession, async (_req, res) => {
  try {
    res.json({ roots: await getHostRoots() });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Unable to enumerate host drives.' });
  }
});

app.get('/api/host/list', requireExplorerSession, async (req, res) => {
  const requested = String(req.query.path || '');
  if (!isAbsoluteHostPath(requested)) return res.status(400).json({ error: 'An absolute host path is required.' });
  try {
    const entries = await fsp.readdir(requested, { withFileTypes: true });
    const rows = await Promise.all(entries.map(async (entry) => {
      const fullPath = path.join(requested, entry.name);
      let size = null;
      let modifiedAt = null;
      try {
        const stat = await fsp.stat(fullPath);
        size = stat.isFile() ? stat.size : null;
        modifiedAt = stat.mtimeMs;
      } catch {}
      return {
        name: entry.name,
        path: fullPath,
        kind: entry.isDirectory() ? 'directory' : entry.isFile() ? 'file' : 'other',
        size,
        modifiedAt
      };
    }));
    rows.sort((a, b) => {
      if (a.kind === 'directory' && b.kind !== 'directory') return -1;
      if (a.kind !== 'directory' && b.kind === 'directory') return 1;
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    });
    const parent = path.dirname(requested);
    res.json({ path: requested, parent: parent === requested ? null : parent, entries: rows });
  } catch (err) {
    const status = err.code === 'EACCES' || err.code === 'EPERM' ? 403 : err.code === 'ENOENT' ? 404 : 500;
    res.status(status).json({ error: err.message || 'Unable to open this folder.' });
  }
});

app.post('/api/host/ticket', requireExplorerSession, async (req, res) => {
  const requested = String(req.body?.path || '');
  const disposition = req.body?.disposition === 'inline' ? 'inline' : 'attachment';
  if (!isAbsoluteHostPath(requested)) return res.status(400).json({ error: 'An absolute host path is required.' });
  try {
    const stat = await fsp.stat(requested);
    if (!stat.isFile()) return res.status(400).json({ error: 'Only files can be streamed.' });
    const token = randomToken(32);
    streamTickets.set(token, { path: requested, disposition, expiresAt: Date.now() + TICKET_TTL_MS });
    res.json({ url: `/api/host/stream/${encodeURIComponent(token)}`, size: stat.size, expiresInMs: TICKET_TTL_MS });
  } catch (err) {
    const status = err.code === 'EACCES' || err.code === 'EPERM' ? 403 : err.code === 'ENOENT' ? 404 : 500;
    res.status(status).json({ error: err.message || 'Unable to open this file.' });
  }
});

app.get('/api/host/stream/:ticket', async (req, res) => {
  const ticket = String(req.params.ticket || '');
  const item = streamTickets.get(ticket);
  streamTickets.delete(ticket); // one use
  if (!item || item.expiresAt < Date.now()) return res.status(410).send('This stream ticket expired.');
  try {
    const stat = await fsp.stat(item.path);
    if (!stat.isFile()) return res.status(404).send('File not found.');
    const name = safeFileName(item.path);
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Content-Type', mimeFromName(item.path));
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Accept-Ranges', 'none');
    res.setHeader('Content-Disposition', `${item.disposition}; filename*=UTF-8''${encodeURIComponent(name)}`);
    const stream = fs.createReadStream(item.path);
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end('Unable to read file.');
      else res.destroy();
    });
    stream.pipe(res);
  } catch {
    res.status(404).send('File not found.');
  }
});

// Sender HTTP upload: the body is piped directly into the waiting recipient response.
app.post('/api/transfers/:id/upload', (req, res) => {
  const t = transfers.get(String(req.params.id));
  const token = String(req.headers['x-transfer-token'] || '');
  if (!t || token !== t.uploadToken) return res.status(404).json({ error: 'Transfer not found.' });
  if (t.status !== 'accepted' && t.status !== 'waiting-stream' && t.status !== 'transferring') {
    return res.status(409).json({ error: `Transfer is ${t.status}.` });
  }
  if (t.uploadReq) return res.status(409).json({ error: 'Upload stream already connected.' });

  t.uploadReq = req;
  t.uploadAckRes = res;
  t.status = 'waiting-stream';
  maybeStartPipe(t);

  req.on('end', () => {
    if (!res.writableEnded) res.json({ ok: true, bytes: t.bytesTransferred });
  });
  req.on('error', () => {
    if (!res.headersSent) res.status(500).json({ error: 'Upload connection failed.' });
  });
});

// Recipient HTTP download: kept open until the sender connects, then receives the upload stream directly.
app.get('/api/transfers/:id/download', (req, res) => {
  const t = transfers.get(String(req.params.id));
  const token = String(req.query.token || '');
  if (!t || token !== t.downloadToken) return res.status(404).send('Transfer not found.');
  if (t.status !== 'accepted' && t.status !== 'waiting-stream' && t.status !== 'transferring') {
    return res.status(409).send(`Transfer is ${t.status}.`);
  }
  if (t.downloadRes) return res.status(409).send('Download stream already connected.');

  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Content-Type', t.mime || 'application/octet-stream');
  res.setHeader('Content-Length', String(t.size));
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(safeFileName(t.fileName))}`);
  res.setHeader('Cache-Control', 'no-store');
  t.downloadRes = res;
  t.status = 'waiting-stream';
  maybeStartPipe(t);
});

io.on('connection', (socket) => {
  socket.on('device:register', (payload = {}, ack = () => {}) => {
    const id = safeName(payload.id, '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
    if (!id) return ack({ ok: false, error: 'Invalid device ID.' });

    const old = devices.get(id);
    if (old && old.socketId !== socket.id) {
      io.sockets.sockets.get(old.socketId)?.disconnect(true);
    }

    const device = {
      id,
      socketId: socket.id,
      name: safeName(payload.name, 'Unnamed device'),
      ip: normalizeIp(socket.handshake.address),
      kind: payload.kind === 'mobile' ? 'mobile' : 'desktop',
      autoAccept: Boolean(payload.autoAccept),
      connectedAt: Date.now()
    };
    devices.set(id, device);
    socketToDevice.set(socket.id, id);
    socket.join(`device:${id}`);
    emitDeviceList();
    ack({ ok: true, device: publicDevice(device), hostname: os.hostname() });
  });

  socket.on('device:update', (payload = {}, ack = () => {}) => {
    const id = socketToDevice.get(socket.id);
    const d = id ? devices.get(id) : null;
    if (!d) return ack({ ok: false, error: 'Device is not registered.' });
    if (payload.name !== undefined) d.name = safeName(payload.name, d.name);
    if (payload.autoAccept !== undefined) d.autoAccept = Boolean(payload.autoAccept);
    emitDeviceList();
    ack({ ok: true, device: publicDevice(d) });
  });

  socket.on('transfer:offer', (payload = {}, ack = () => {}) => {
    const fromDeviceId = socketToDevice.get(socket.id);
    const toDeviceId = String(payload.toDeviceId || '');
    const from = fromDeviceId ? devices.get(fromDeviceId) : null;
    const to = devices.get(toDeviceId);
    if (!from || !to) return ack({ ok: false, error: 'Sender or recipient is offline.' });
    if (fromDeviceId === toDeviceId) return ack({ ok: false, error: 'Choose another device.' });

    const size = Number(payload.size);
    if (!Number.isFinite(size) || size < 0) return ack({ ok: false, error: 'Invalid file size.' });

    const id = crypto.randomUUID();
    const batchId = String(payload.batchId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80) || `b-${id.slice(0, 8)}`;
    const rawIndex = Math.floor(Number(payload.batchIndex));
    const rawSize = Math.floor(Number(payload.batchSize));
    const batchIndex = Number.isFinite(rawIndex) && rawIndex >= 0 ? Math.min(9999, rawIndex) : 0;
    const batchSize = Number.isFinite(rawSize) && rawSize > 0 ? Math.min(1000, rawSize) : 1;
    const t = {
      id,
      fromDeviceId,
      toDeviceId,
      fromName: from.name,
      fromIp: from.ip,
      toName: to.name,
      toIp: to.ip,
      fileName: safeFileName(payload.fileName),
      size,
      mime: String(payload.mime || 'application/octet-stream').slice(0, 200),
      uploadToken: randomToken(32),
      downloadToken: randomToken(32),
      batchId,
      batchIndex,
      batchSize,
      status: 'offered',
      createdAt: Date.now(),
      bytesTransferred: 0
    };
    transfers.set(id, t);

    getSocketForDevice(toDeviceId)?.emit('transfer:incoming', {
      id,
      from: publicDevice(from),
      fileName: t.fileName,
      size: t.size,
      mime: t.mime,
      batchId: t.batchId,
      batchIndex: t.batchIndex,
      batchSize: t.batchSize,
      autoAcceptSuggested: Boolean(to.autoAccept)
    });

    ack({ ok: true, id, uploadToken: t.uploadToken, recipient: publicDevice(to) });
  });

  socket.on('transfer:accept', ({ id } = {}, ack = () => {}) => {
    const deviceId = socketToDevice.get(socket.id);
    const t = transfers.get(String(id || ''));
    if (!t || t.toDeviceId !== deviceId) return ack({ ok: false, error: 'Transfer not found.' });
    if (t.status !== 'offered') return ack({ ok: false, error: `Transfer is ${t.status}.` });
    t.status = 'accepted';
    getSocketForDevice(t.fromDeviceId)?.emit('transfer:accepted', {
      id: t.id,
      uploadToken: t.uploadToken,
      recipient: publicDevice(devices.get(t.toDeviceId))
    });
    socket.emit('transfer:download', {
      id: t.id,
      url: `/api/transfers/${encodeURIComponent(t.id)}/download?token=${encodeURIComponent(t.downloadToken)}`,
      fileName: t.fileName,
      size: t.size
    });
    ack({ ok: true });
  });

  socket.on('transfer:reject', ({ id } = {}, ack = () => {}) => {
    const deviceId = socketToDevice.get(socket.id);
    const t = transfers.get(String(id || ''));
    if (!t || t.toDeviceId !== deviceId) return ack({ ok: false, error: 'Transfer not found.' });
    t.status = 'rejected';
    getSocketForDevice(t.fromDeviceId)?.emit('transfer:rejected', { id: t.id, by: publicDevice(devices.get(deviceId)) });
    transfers.delete(t.id);
    ack({ ok: true });
  });

  socket.on('transfer:cancel', ({ id } = {}, ack = () => {}) => {
    const deviceId = socketToDevice.get(socket.id);
    const t = transfers.get(String(id || ''));
    if (!t || (t.fromDeviceId !== deviceId && t.toDeviceId !== deviceId)) {
      return ack({ ok: false, error: 'Transfer not found.' });
    }
    cleanupTransfer(t.id, 'Transfer cancelled.');
    ack({ ok: true });
  });

  socket.on('disconnect', () => {
    const id = socketToDevice.get(socket.id);
    socketToDevice.delete(socket.id);
    if (!id) return;
    const d = devices.get(id);
    if (d?.socketId === socket.id) devices.delete(id);
    for (const t of transfers.values()) {
      if ((t.fromDeviceId === id || t.toDeviceId === id) && !['complete', 'rejected', 'failed'].includes(t.status)) {
        cleanupTransfer(t.id, 'A device disconnected.');
      }
    }
    emitDeviceList();
  });
});

setInterval(() => {
  const now = Date.now();
  for (const [token, session] of explorerSessions) if (session.expiresAt < now) explorerSessions.delete(token);
  for (const [token, ticket] of streamTickets) if (ticket.expiresAt < now) streamTickets.delete(token);
  for (const [id, t] of transfers) {
    if (now - t.createdAt > TRANSFER_TTL_MS && !t.pipeStarted) cleanupTransfer(id, 'Transfer request expired.');
  }
}, 60_000).unref?.();

function getLanUrls() {
  const urls = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const net of entries || []) {
      if (net.family === 'IPv4' && !net.internal) urls.push(`http://${net.address}:${PORT}`);
    }
  }
  return [...new Set(urls)];
}

if (HTTPS_PORT > 0) {
  try {
    tlsInfo = ensureLocalTls(DATA_DIR);
  } catch (err) {
    console.warn(`HTTPS disabled: ${err.message}`);
    tlsInfo = null;
  }
  if (tlsInfo) {
    httpsServer = https.createServer({ key: tlsInfo.key, cert: tlsInfo.cert, ca: tlsInfo.ca }, app);
    httpsServer.on('connection', tuneSocket);
    io.attach(httpsServer);
  }
}

server.listen(PORT, HOST, () => {
  console.log('');
  console.log('Wi-Fi Direct Transfer 2.0');
  console.log('==========================');
  console.log(`Host PC:        http://localhost:${PORT}`);
  for (const url of getLanUrls()) console.log(`LAN address:    ${url}`);
  if (httpsServer) {
    console.log(`HTTPS PC:       https://localhost:${HTTPS_PORT}`);
    for (const url of getLanUrls()) console.log(`HTTPS LAN:      ${url.replace('http:', 'https:').replace(`:${PORT}`, `:${HTTPS_PORT}`)}`);
    console.log(`CA cert:        http://localhost:${PORT}/localshare-ca.crt`);
    for (const url of getLanUrls()) console.log(`CA cert:        ${url}/localshare-ca.crt`);
  } else if (HTTPS_PORT > 0) {
    console.log('HTTPS:          not started (OpenSSL not found) — run over HTTP, or install Git for Windows.');
  }
  console.log(`Explorer Key:   ${EXPLORER_KEY}`);
  console.log('');
  console.log('Transfers are streamed device-to-device through RAM/network pipes only.');
  console.log('The Node server does NOT save normal transferred files to disk.');
  console.log('Keep the Explorer Key private; it grants read/download access to host drives.');
  if (httpsServer) console.log('Android: install the CA cert once, then open the HTTPS LAN address to avoid insecure-download warnings.');
  console.log('');
}).on('error', (err) => {
  console.error(`Could not listen on HTTP port ${PORT}: ${err.message}`);
  process.exitCode = 1;
});

if (httpsServer) {
  httpsServer.on('error', (err) => {
    console.warn(`HTTPS port ${HTTPS_PORT} unavailable (${err.code || err.message}); serving HTTP only.`);
    httpsServer = null;
    tlsInfo = null;
  });
  httpsServer.listen(HTTPS_PORT, HOST);
}
