'use strict';

window.WifiTransfer = (() => {
  const deviceIdKey = 'wifi-transfer-device-id-v2';
  const nameKey = 'wifi-transfer-device-name-v2';
  const autoKey = 'wifi-transfer-auto-accept-v2';
  const serverKey = 'localshare-server-origin-v1';

  function uid() {
    const existing = localStorage.getItem(deviceIdKey);
    if (existing) return existing;
    const id = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`).replace(/[^a-zA-Z0-9_-]/g, '');
    localStorage.setItem(deviceIdKey, id);
    return id;
  }

  function inferName(kind) {
    const ua = navigator.userAgent;
    if (/Android/i.test(ua)) return 'Android Phone';
    if (/iPhone|iPad|iPod/i.test(ua)) return 'iPhone / iPad';
    if (/Windows/i.test(ua)) return 'Windows PC';
    if (/Macintosh|Mac OS X/i.test(ua)) return 'Mac';
    if (/Linux/i.test(ua)) return 'Linux PC';
    return kind === 'mobile' ? 'Mobile Device' : 'Computer';
  }

  function getName(kind) {
    return localStorage.getItem(nameKey) || inferName(kind);
  }

  function setName(name) {
    localStorage.setItem(nameKey, name.trim());
  }

  function newBatchId() {
    const raw = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
    return `b-${raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)}`;
  }

  function serverOrigin() {
    return (localStorage.getItem(serverKey) || '').trim().replace(/\/+$/, '');
  }

  function setServerOrigin(value) {
    const clean = String(value || '').trim().replace(/\/+$/, '');
    if (clean) localStorage.setItem(serverKey, clean);
    else localStorage.removeItem(serverKey);
  }

  function isNativeClient() {
    return !!(window.__TAURI__ && window.__TAURI__.core && serverOrigin());
  }

  function apiUrl(path) {
    const value = String(path || '');
    if (!value || /^(https?:|blob:|data:)/i.test(value)) return value;
    const origin = serverOrigin();
    if (!origin) return value;
    return origin + (value.startsWith('/') ? value : `/${value}`);
  }

  function getAutoAccept() {
    return localStorage.getItem(autoKey) === 'true';
  }

  function setAutoAccept(value) {
    localStorage.setItem(autoKey, value ? 'true' : 'false');
  }

  function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (!Number.isFinite(n)) return '—';
    if (n < 1024) return `${n} B`;
    const units = ['KB', 'MB', 'GB', 'TB', 'PB'];
    let value = n;
    let i = -1;
    do { value /= 1024; i++; } while (value >= 1024 && i < units.length - 1);
    return `${value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2)} ${units[i]}`;
  }

  function formatSpeed(bytes, startedAt) {
    if (!startedAt) return 'waiting';
    const seconds = Math.max((Date.now() - startedAt) / 1000, 0.001);
    return `${formatBytes(bytes / seconds)}/s`;
  }

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>'"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c]));
  }

  function downloadViaBrowser(url, fileName) {
    const target = apiUrl(url);
    if (window.__TAURI__ && window.__TAURI__.core && typeof window.__TAURI__.core.invoke === 'function' && serverOrigin()) {
      window.__TAURI__.core.invoke('native_download', { url: target, fileName: fileName || '' }).catch((err) => {
        console.error('Native download failed:', err);
      });
      return;
    }
    const a = document.createElement('a');
    a.href = target;
    if (fileName) a.download = fileName;
    a.style.display = 'none';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => a.remove(), 15_000);
  }

  function xhrUpload(url, token, file, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', url, true);
      xhr.setRequestHeader('X-Transfer-Token', token);
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.upload.onprogress = (event) => onProgress?.(event.loaded, event.total || file.size);
      xhr.onerror = () => reject(new Error('Upload connection failed.'));
      xhr.onabort = () => reject(new Error('Upload cancelled.'));
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) resolve();
        else reject(new Error(`Upload failed (${xhr.status}).`));
      };
      xhr.send(file);
    });
  }

  return {
    uid,
    newBatchId,
    serverOrigin,
    setServerOrigin,
    isNativeClient,
    apiUrl,
    getName,
    setName,
    getAutoAccept,
    setAutoAccept,
    formatBytes,
    formatSpeed,
    escapeHtml,
    downloadViaBrowser,
    xhrUpload
  };
})();
