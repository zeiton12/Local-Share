'use strict';

/* LocalShare HTTPS: a persistent local CA (trusted once on Android) signed
 * leaf certificates whose SANs match the current LAN IPv4 addresses. Uses the
 * machine's OpenSSL binary — no npm dependency and no network calls. */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

function findOpenssl() {
  const candidates = [];
  if (process.env.OPENSSL_BIN) candidates.push(process.env.OPENSSL_BIN);
  candidates.push('openssl');
  if (process.platform === 'win32') {
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    candidates.push(
      path.join(pf, 'Git', 'mingw64', 'bin', 'openssl.exe'),
      path.join(pf, 'Git', 'usr', 'bin', 'openssl.exe'),
      path.join(pf86, 'Git', 'mingw64', 'bin', 'openssl.exe'),
      path.join(pf86, 'Git', 'usr', 'bin', 'openssl.exe')
    );
  }
  for (const candidate of candidates) {
    try {
      execFileSync(candidate, ['version'], { stdio: 'ignore', windowsHide: true });
      return candidate;
    } catch {}
  }
  return null;
}

function getLanIps() {
  const ips = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const net of entries || []) {
      if (net.family === 'IPv4' && !net.internal && !ips.includes(net.address)) ips.push(net.address);
    }
  }
  return ips;
}

function buildSans(hostname = os.hostname()) {
  const sans = ['DNS:localhost', 'IP:127.0.0.1'];
  const cleanHost = String(hostname || '').replace(/[^A-Za-z0-9.-]/g, '-').replace(/^-+|-+$/g, '');
  if (cleanHost) sans.push(`DNS:${cleanHost}`);
  for (const ip of getLanIps()) sans.push(`IP:${ip}`);
  return [...new Set(sans)];
}

function fileFresh(filePath, maxAgeDays) {
  if (!fs.existsSync(filePath)) return false;
  return (Date.now() - fs.statSync(filePath).mtimeMs) < maxAgeDays * 24 * 60 * 60 * 1000;
}

function ensureLocalTls(projectRoot, extraHostnames = []) {
  const openssl = findOpenssl();
  if (!openssl) return null;
  const dir = path.join(projectRoot, '.tls');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const fwd = (p) => p.replace(/\\/g, '/');
  const caKey = path.join(dir, 'localshare-ca.key');
  const caCert = path.join(dir, 'localshare-ca.crt');
  const srvKey = path.join(dir, 'server.key');
  const srvCert = path.join(dir, 'server.crt');
  const srvCsr = path.join(dir, 'server.csr');
  const extFile = path.join(dir, 'server-ext.cnf');
  const sanFile = path.join(dir, 'san.txt');
  const run = (args) => execFileSync(openssl, args, { stdio: 'ignore', windowsHide: true });

  if (!fs.existsSync(caKey) || !fs.existsSync(caCert)) {
    run([
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
      '-keyout', fwd(caKey), '-out', fwd(caCert),
      '-days', '3650', '-sha256',
      '-subj', '/CN=LocalShare Local CA/O=LocalShare',
      '-addext', 'basicConstraints=critical,CA:TRUE',
      '-addext', 'keyUsage=critical,keyCertSign,cRLSign'
    ]);
  }

  const sans = buildSans();
  for (const host of extraHostnames) {
    const clean = String(host || '').replace(/[^A-Za-z0-9.-]/g, '-').replace(/^-+|-+$/g, '');
    if (clean && !sans.includes(`DNS:${clean}`)) sans.push(`DNS:${clean}`);
  }
  const sanText = sans.join(',');
  const currentSan = fs.existsSync(sanFile) ? fs.readFileSync(sanFile, 'utf8') : '';
  const needLeaf = !fs.existsSync(srvKey) || !fs.existsSync(srvCert) || currentSan !== sanText || !fileFresh(srvCert, 300);
  if (needLeaf) {
    if (!fs.existsSync(caKey) || !fs.existsSync(caCert)) throw new Error('LocalShare CA files are missing.');
    run([
      'req', '-new', '-newkey', 'rsa:2048', '-nodes',
      '-keyout', fwd(srvKey), '-out', fwd(srvCsr),
      '-subj', '/CN=LocalShare'
    ]);
    fs.writeFileSync(extFile, [
      'basicConstraints=CA:FALSE',
      'keyUsage=digitalSignature,keyEncipherment',
      'extendedKeyUsage=serverAuth',
      `subjectAltName=${sanText}`,
      ''
    ].join('\n'));
    run([
      'x509', '-req', '-in', fwd(srvCsr),
      '-CA', fwd(caCert), '-CAkey', fwd(caKey), '-CAcreateserial',
      '-out', fwd(srvCert), '-days', '397', '-sha256', '-extfile', fwd(extFile)
    ]);
    fs.writeFileSync(sanFile, sanText);
  }

  return {
    dir,
    caCertPath: caCert,
    sans,
    key: fs.readFileSync(srvKey),
    cert: fs.readFileSync(srvCert),
    ca: fs.readFileSync(caCert)
  };
}

module.exports = { findOpenssl, getLanIps, buildSans, ensureLocalTls };
