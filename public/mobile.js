'use strict';

(() => {
  const W = window.WifiTransfer;
  const U = window.LocalTransferUI;
  const socket = io(W.serverOrigin() || undefined);
  const kind = 'mobile';
  const deviceId = W.uid();
  const $ = (id) => document.getElementById(id);
  const els = Object.fromEntries([
    'mobileStatus', 'mobileSettings', 'mobileOnlineCount', 'mobileDevices', 'mobilePick', 'mobileFile',
    'mobileFileLabel', 'mobileSend', 'mobileAuto', 'mobileIncoming', 'exploreTitle', 'exploreSub',
    'explorerLock', 'unlockPanel', 'explorerPanel', 'explorerKey', 'unlockButton', 'unlockError',
    'breadcrumbs', 'fileList', 'mobileActivity', 'settingsDialog', 'mobileName', 'saveMobileName',
    'previewDialog', 'previewName', 'previewBody', 'mobileToast', 'autoDownloadHelp',
    'downloadTestButton', 'autoDownloadNote', 'saveBanner', 'saveBannerText', 'saveBannerButton',
    'mobileSelectedFiles', 'httpsHelp', 'installCaButton', 'httpsOpenLink', 'httpsHelpNote', 'changeServer'
  ].map((id) => [id, $(id)]));

  const ICONS = {
    laptop: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="10" rx="1.5"/><path d="M2.5 18.5h19"/></svg>',
    phone: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 17.5h2"/></svg>',
    device: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8"/></svg>',
    check: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.3 4.3L19 7"/></svg>',
    drive: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="6" rx="1.5"/><rect x="3" y="13" width="18" height="6" rx="1.5"/><path d="M7 8h.01M7 16h.01"/></svg>',
    folder: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
    file: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/></svg>',
    parent: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V6M6 12l6-6 6 6"/></svg>',
    eye: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z"/><circle cx="12" cy="12" r="2.5"/></svg>',
    download: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v12M7 11l5 5 5-5M5 20h14"/></svg>',
    chevron: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>'
  };

  function deviceIcon(kindName) {
    return kindName === 'mobile' ? ICONS.phone : kindName === 'desktop' ? ICONS.laptop : ICONS.device;
  }

  let devices = [];
  let selectedDeviceId = null;
  let selectedFiles = [];
  let offering = false;
  const outgoingFiles = new Map();
  const activities = new Map();
  const incoming = new Map();
  const acceptQueue = []; // [{ id, auto }]
  const acceptedBatches = new Set();
  let activeDownloadId = null;
  const downloadUrls = new Map(); // id -> { url, fileName }
  const saveTimers = new Map(); // id -> timeout
  const explorerSessionKey = 'wifi-transfer-explorer-session-v2';
  let explorerSession = localStorage.getItem(explorerSessionKey) || '';
  let currentPath = null;

  const transferList = U.createTransferList(els.mobileActivity, {
    selfLabel: 'This phone',
    selfKind: 'mobile',
    emptyText: 'No transfers yet. Send a file or wait for one to arrive.',
    formatBytes: W.formatBytes,
    formatSpeed: W.formatSpeed,
    vibrate: (ms) => {
      const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!reduce && navigator.vibrate) navigator.vibrate(ms);
    },
    onCancel: cancelTransfer,
    onSave: saveIncoming
  });

  function toast(message) {
    els.mobileToast.textContent = message;
    els.mobileToast.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => els.mobileToast.classList.remove('show'), 2600);
  }

  /* ---------- navigation ---------- */
  document.querySelectorAll('[data-nav]').forEach((btn) => btn.addEventListener('click', () => {
    document.querySelectorAll('[data-nav]').forEach((x) => x.classList.toggle('active', x === btn));
    document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.dataset.screen === btn.dataset.nav));
    if (btn.dataset.nav === 'explore' && explorerSession && !currentPath) loadRoots();
  }));

  /* ---------- presence ---------- */
  socket.on('connect', () => socket.emit('device:register', { id: deviceId, name: W.getName(kind), kind, autoAccept: W.getAutoAccept() }, (r) => {
    if (r?.ok) els.mobileStatus.textContent = `Connected · ${r.device.ip}`;
    else toast(r?.error || 'Registration failed.');
  }));
  socket.on('disconnect', () => {
    els.mobileStatus.textContent = 'Offline — reconnecting…';
    // The server drops active transfers when the socket disconnects; reconcile the UI
    // so stale cards cannot show a Tap to save button for a dead one-use URL.
    for (const [id, timer] of saveTimers) clearTimeout(timer);
    saveTimers.clear();
    downloadUrls.clear();
    incoming.clear();
    acceptQueue.length = 0;
    acceptedBatches.clear();
    activeDownloadId = null;
    for (const a of activities.values()) {
      if (!U.isTerminalStatus(a.status)) {
        a.status = 'cancelled';
        a.error = 'Connection lost. Send the file again.';
      }
    }
    renderIncoming();
    renderActivity();
  });
  socket.on('devices:list', (list) => {
    devices = list;
    const others = list.filter((d) => d.id !== deviceId);
    els.mobileOnlineCount.textContent = `${others.length} online`;
    if (selectedDeviceId && !others.some((d) => d.id === selectedDeviceId)) selectedDeviceId = null;
    renderDevices();
    updateSend();
  });

  function renderDevices() {
    const others = devices.filter((d) => d.id !== deviceId);
    if (!others.length) {
      els.mobileDevices.innerHTML = '<div class="empty-mobile">No other device is online yet. Open the LocalShare address on another device on this Wi-Fi.</div>';
      return;
    }
    els.mobileDevices.innerHTML = others.map((d) => {
      const selected = d.id === selectedDeviceId;
      return `<button type="button" class="device-row ${selected ? 'is-selected' : ''}" data-id="${W.escapeHtml(d.id)}" aria-pressed="${selected}">
        <span class="device-row__icon" aria-hidden="true">${deviceIcon(d.kind)}</span>
        <span class="device-row__text"><b>${W.escapeHtml(d.name)}</b><small>${d.kind === 'mobile' ? 'Phone or tablet' : 'Computer'} · ${W.escapeHtml(d.ip)}</small></span>
        <span class="device-row__mark" aria-hidden="true">${ICONS.check}</span>
      </button>`;
    }).join('');
    els.mobileDevices.querySelectorAll('[data-id]').forEach((b) => { b.onclick = () => { selectedDeviceId = b.dataset.id; renderDevices(); updateSend(); }; });
  }

  function updateSend() {
    els.mobileSend.disabled = offering || !(selectedDeviceId && selectedFiles.length);
    els.mobileSend.textContent = selectedFiles.length > 1 ? `Send ${selectedFiles.length} files` : 'Send file';
  }

  function renderSelectedFiles() {
    if (!selectedFiles.length) {
      els.mobileSelectedFiles.hidden = true;
      els.mobileSelectedFiles.innerHTML = '';
      els.mobileFileLabel.textContent = 'Any files from this phone';
    } else {
      const total = selectedFiles.reduce((sum, f) => sum + (Number(f.size) || 0), 0);
      els.mobileFileLabel.textContent = selectedFiles.length === 1
        ? `${selectedFiles[0].name} · ${W.formatBytes(selectedFiles[0].size)}`
        : `${selectedFiles.length} files · ${W.formatBytes(total)}`;
      els.mobileSelectedFiles.hidden = false;
      els.mobileSelectedFiles.innerHTML = selectedFiles.map((file, i) => `
        <div class="selected-file__row">
          <span class="selected-file__name">${W.escapeHtml(file.name)}</span>
          <b class="selected-file__size">${W.formatBytes(file.size)}</b>
          <button type="button" class="selected-file__remove" data-remove="${i}" aria-label="Remove ${W.escapeHtml(file.name)}" title="Remove">
            <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
          </button>
        </div>`).join('');
    }
    updateSend();
  }

  function chooseFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => f && typeof f.name === 'string');
    selectedFiles = files;
    els.mobileFile.value = '';
    renderSelectedFiles();
  }

  /* ---------- sending ---------- */
  function offerFile(toDeviceId, file, meta) {
    return new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve({ ok: false, error: 'The server did not respond.' });
      }, 8000);
      socket.emit('transfer:offer', {
        toDeviceId,
        fileName: file.name,
        size: file.size,
        mime: file.type,
        ...meta
      }, (r) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(r);
      });
    });
  }

  els.mobilePick.onclick = () => els.mobileFile.click();
  els.mobileFile.onchange = () => chooseFiles(els.mobileFile.files);
  els.mobileSelectedFiles.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove]');
    if (!btn) return;
    const index = Number(btn.dataset.remove);
    if (Number.isInteger(index) && index >= 0 && index < selectedFiles.length) {
      selectedFiles.splice(index, 1);
      els.mobileFile.value = '';
      renderSelectedFiles();
    }
  });
  els.mobileSend.onclick = async () => {
    if (offering || !selectedDeviceId || !selectedFiles.length) return;
    const files = selectedFiles.slice();
    const recipient = devices.find((d) => d.id === selectedDeviceId);
    const batchId = W.newBatchId();
    offering = true;
    updateSend();
    let offered = 0;
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const r = await offerFile(selectedDeviceId, file, { batchId, batchIndex: i, batchSize: files.length });
        if (!r?.ok) {
          toast(r?.error || 'Could not offer the file.');
          break;
        }
        outgoingFiles.set(r.id, { file, uploadToken: r.uploadToken });
        activities.set(r.id, { id: r.id, direction: 'out', peer: recipient, fileName: file.name, size: file.size, bytes: 0, status: 'offered', startedAt: null, batchId, batchIndex: i, batchSize: files.length });
        offered++;
        renderActivity();
      }
    } finally {
      offering = false;
      selectedFiles = files.slice(offered);
      els.mobileFile.value = '';
      renderSelectedFiles();
      if (offered) {
        const name = recipient?.name || 'the other device';
        toast(offered > 1 ? `Offered ${offered} files to ${name}.` : `Waiting for ${name}…`);
      }
    }
  };

  socket.on('transfer:accepted', async ({ id, uploadToken }) => {
    const item = outgoingFiles.get(id);
    const a = activities.get(id);
    if (!item || !a) return;
    a.status = 'connecting';
    renderActivity();
    try {
      // Progress and status come from the server's transfer:progress events, which
      // only advance once the recipient's download stream is connected. Browser
      // upload progress alone can run ahead while the receiver is still waiting.
      await W.xhrUpload(W.apiUrl(`/api/transfers/${encodeURIComponent(id)}/upload`), uploadToken || item.uploadToken, item.file, null);
    } catch (err) {
      if (!U.isTerminalStatus(a.status)) {
        a.status = 'failed';
        a.error = err.message;
        renderActivity();
        toast(err.message);
      }
    }
  });
  socket.on('transfer:rejected', ({ id }) => {
    const a = activities.get(id);
    if (a) { a.status = 'rejected'; renderActivity(); }
    outgoingFiles.delete(id);
    toast('The file was declined.');
  });

  /* ---------- receiving + auto-accept ---------- */
  els.mobileAuto.onchange = () => {
    W.setAutoAccept(els.mobileAuto.checked);
    socket.emit('device:update', { autoAccept: els.mobileAuto.checked });
    if (els.mobileAuto.checked) drainPendingOffers();
    updateAutoUi();
  };

  function drainPendingOffers() {
    const ordered = incomingBatches().flatMap((g) => g.items);
    for (const d of ordered) {
      incoming.delete(d.id);
      const a = activities.get(d.id);
      if (a) a.status = 'queued';
      acceptQueue.push({ id: d.id, auto: true });
    }
    renderIncoming();
    renderActivity();
    pumpReceiveQueue();
  }

  function updateAutoUi() {
    const on = W.getAutoAccept();
    if (W.isNativeClient()) {
      els.autoDownloadHelp.hidden = true;
      els.autoDownloadNote.hidden = true;
      renderIncoming();
      return;
    }
    const mode = U.mobileHelperMode(navigator.userAgent);
    els.autoDownloadHelp.hidden = !(on && mode === 'chrome');
    els.autoDownloadNote.hidden = !(on && mode === 'note');
    renderIncoming();
  }

  function offerBatchKey(d) {
    return d && d.batchId ? String(d.batchId) : `single:${d?.id || ''}`;
  }

  function incomingBatches() {
    const groups = new Map();
    for (const d of incoming.values()) {
      const key = offerBatchKey(d);
      let g = groups.get(key);
      if (!g) { g = { key, from: d.from || {}, items: [] }; groups.set(key, g); }
      g.items.push(d);
    }
    for (const g of groups.values()) {
      g.items.sort((a, b) => (Number(a.batchIndex) || 0) - (Number(b.batchIndex) || 0) || String(a.id).localeCompare(String(b.id)));
    }
    return [...groups.values()];
  }

  function queueIncoming(d, auto) {
    incoming.delete(d.id);
    acceptedBatches.add(offerBatchKey(d));
    acceptQueue.push({ id: d.id, auto });
    const a = activities.get(d.id);
    if (a) a.status = 'queued';
    renderIncoming();
    renderActivity();
    pumpReceiveQueue();
  }

  function dropFromQueue(id) {
    for (let i = acceptQueue.length - 1; i >= 0; i--) {
      if (acceptQueue[i].id === id) acceptQueue.splice(i, 1);
    }
  }

  // One file is accepted and downloaded at a time; the next starts only after
  // the previous completes, fails, or is cancelled, so each file gets full link speed.
  function pumpReceiveQueue() {
    if (activeDownloadId) return;
    while (acceptQueue.length) {
      const entry = acceptQueue.shift();
      const id = entry.id;
      const a = activities.get(id);
      if (!a || U.isTerminalStatus(a.status)) continue;
      incoming.delete(id);
      activeDownloadId = id;
      a.status = entry.auto ? 'auto-accepted' : 'accepted';
      renderIncoming();
      renderActivity();
      socket.emit('transfer:accept', { id }, (r) => {
        if (r?.ok) return;
        const reason = r?.error || 'Could not accept the file.';
        toast(reason);
        const cur = activities.get(id);
        if (cur && !U.isTerminalStatus(cur.status) && cur.status !== 'transferring') {
          cur.status = 'failed';
          cur.error = reason;
        }
        if (activeDownloadId === id) activeDownloadId = null;
        renderIncoming();
        renderActivity();
        pumpReceiveQueue();
      });
      return;
    }
  }

  socket.on('transfer:incoming', (d) => {
    const batchKey = offerBatchKey(d);
    activities.set(d.id, {
      id: d.id, direction: 'in', peer: d.from, fileName: d.fileName, size: d.size,
      bytes: 0, status: 'offered', startedAt: null,
      batchId: d.batchId, batchIndex: d.batchIndex, batchSize: d.batchSize
    });
    if (W.getAutoAccept()) {
      queueIncoming(d, true);
    } else if (acceptedBatches.has(batchKey)) {
      queueIncoming(d, false);
    } else {
      incoming.set(d.id, d);
      renderActivity();
      renderIncoming();
    }
  });

  function acceptBatch(key) {
    const items = [...incoming.values()].filter((d) => offerBatchKey(d) === key)
      .sort((a, b) => (Number(a.batchIndex) || 0) - (Number(b.batchIndex) || 0));
    if (!items.length) return;
    acceptedBatches.add(key);
    for (const d of items) {
      incoming.delete(d.id);
      const a = activities.get(d.id);
      if (a) a.status = 'queued';
      acceptQueue.push({ id: d.id, auto: false });
    }
    renderIncoming();
    renderActivity();
    pumpReceiveQueue();
  }

  function rejectBatch(key) {
    const items = [...incoming.values()].filter((d) => offerBatchKey(d) === key);
    for (const d of items) {
      socket.emit('transfer:reject', { id: d.id });
      incoming.delete(d.id);
      const a = activities.get(d.id);
      if (a) a.status = 'rejected';
    }
    renderIncoming();
    renderActivity();
  }

  function renderIncoming() {
    if (!incoming.size) {
      els.mobileIncoming.innerHTML = W.getAutoAccept()
        ? '<div class="empty-mobile">Auto-accept is on. Incoming files start saving one at a time as they arrive.</div>'
        : '<div class="empty-mobile">No incoming files.</div>';
      return;
    }
    els.mobileIncoming.innerHTML = incomingBatches().map((g) => {
      const count = g.items.length;
      const expected = Math.max(count, Number(g.items[0]?.batchSize) || count);
      const multi = expected > 1;
      const total = g.items.reduce((sum, d) => sum + (Number(d.size) || 0), 0);
      const title = multi ? `${expected} files from ${g.from.name || 'Device'}` : (g.items[0]?.fileName || 'File');
      const sub = multi
        ? (count < expected ? `${count} of ${expected} arrived · ${W.formatBytes(total)} so far` : `${W.formatBytes(total)} total`) + ` · from ${g.from.name || 'Device'} · ${g.from.ip || ''}`
        : `${W.formatBytes(g.items[0].size)} · from ${g.from.name || 'Device'} · ${g.from.ip || ''}`;
      const names = multi
        ? `<ul class="incoming-mobile__files">${g.items.slice(0, 6).map((d) => `<li>${W.escapeHtml(d.fileName)} <span>${W.formatBytes(d.size)}</span></li>`).join('')}${count > 6 ? `<li>+${count - 6} more</li>` : ''}</ul>`
        : '';
      return `<div class="incoming-mobile">
        <div class="incoming-mobile__text"><b>${W.escapeHtml(title)}</b><small>${W.escapeHtml(sub)}</small>${names}</div>
        <div class="incoming-buttons"><button type="button" class="btn btn--secondary" data-r="${W.escapeHtml(g.key)}">Decline${multi ? ' all' : ''}</button><button type="button" class="btn btn--primary" data-a="${W.escapeHtml(g.key)}">Accept${multi ? ' all' : ''}</button></div>
      </div>`;
    }).join('');
    els.mobileIncoming.querySelectorAll('[data-a]').forEach((b) => { b.onclick = () => acceptBatch(b.dataset.a); });
    els.mobileIncoming.querySelectorAll('[data-r]').forEach((b) => { b.onclick = () => rejectBatch(b.dataset.r); });
  }

  function clearSaveTimer(id) {
    const t = saveTimers.get(id);
    if (t) { clearTimeout(t); saveTimers.delete(id); }
  }

  // After auto/manual accept the browser starts the download. If Chrome suppresses it
  // (permission not granted / dismissed prompt), the stream never connects; after 5 s
  // with zero bytes we offer a one-tap retry with the same download URL.
  function armSaveTimer(id) {
    clearSaveTimer(id);
    const t = setTimeout(() => {
      saveTimers.delete(id);
      const a = activities.get(id);
      if (a && a.direction === 'in' && !(Number(a.bytes) > 0) && ['accepted', 'auto-accepted', 'connecting'].includes(a.status) && downloadUrls.has(id)) {
        a.status = 'needs-tap';
        renderActivity();
        toast('Download did not start. Tap to save.');
      }
    }, 5000);
    saveTimers.set(id, t);
  }

  function startIncomingDownload(id) {
    const entry = downloadUrls.get(id);
    if (!entry) return;
    const a = activities.get(id);
    if (a && ['accepted', 'auto-accepted', 'needs-tap'].includes(a.status)) a.status = 'connecting';
    renderActivity();
    W.downloadViaBrowser(entry.url, entry.fileName);
    armSaveTimer(id);
  }

  function saveIncoming(id) {
    if (downloadUrls.has(id)) startIncomingDownload(id);
  }

  function cancelTransfer(id) {
    socket.emit('transfer:cancel', { id }, (r) => {
      if (r?.ok) return;
      // Transfer already expired or gone on the server: settle the local card so it
      // cannot stay active forever.
      toast(r?.error || 'Could not cancel the transfer.');
      clearSaveTimer(id);
      downloadUrls.delete(id);
      incoming.delete(id);
      dropFromQueue(id);
      const a = activities.get(id);
      if (a && !U.isTerminalStatus(a.status)) {
        a.status = 'cancelled';
        a.error = r?.error || 'Transfer no longer exists.';
      }
      if (activeDownloadId === id) activeDownloadId = null;
      renderIncoming();
      renderActivity();
      pumpReceiveQueue();
    });
  }

  socket.on('transfer:download', ({ id, url, fileName }) => {
    downloadUrls.set(id, { url, fileName });
    startIncomingDownload(id);
    toast('Starting the download…');
  });
  socket.on('transfer:progress', (p) => {
    const a = activities.get(p.id);
    if (!a) return;
    if (Number(p.bytes) > 0 || p.status === 'transferring') clearSaveTimer(p.id);
    a.bytes = p.bytes;
    a.size = p.size;
    a.status = p.status === 'waiting-stream' ? 'connecting' : p.status;
    a.startedAt = p.startedAt || a.startedAt;
    renderActivity();
  });
  socket.on('transfer:complete', ({ id, bytes }) => {
    clearSaveTimer(id);
    downloadUrls.delete(id);
    dropFromQueue(id);
    const a = activities.get(id);
    if (a) { a.status = 'complete'; a.bytes = bytes; a.error = null; renderActivity(); }
    outgoingFiles.delete(id);
    if (activeDownloadId === id) activeDownloadId = null;
    pumpReceiveQueue();
  });
  socket.on('transfer:failed', ({ id, reason }) => {
    clearSaveTimer(id);
    downloadUrls.delete(id);
    outgoingFiles.delete(id);
    incoming.delete(id);
    dropFromQueue(id);
    const a = activities.get(id);
    if (activeDownloadId === id) activeDownloadId = null;
    if (a && !U.isTerminalStatus(a.status)) {
      a.status = 'failed';
      a.error = reason || 'Transfer failed.';
      renderIncoming();
      renderActivity();
      toast(reason || 'Transfer failed.');
    }
    pumpReceiveQueue();
  });
  socket.on('transfer:ended', ({ id, reason }) => {
    clearSaveTimer(id);
    downloadUrls.delete(id);
    outgoingFiles.delete(id);
    incoming.delete(id);
    dropFromQueue(id);
    const a = activities.get(id);
    if (activeDownloadId === id) activeDownloadId = null;
    if (a && !U.isTerminalStatus(a.status)) {
      a.status = 'cancelled';
      if (reason) a.error = reason;
      renderIncoming();
      renderActivity();
    } else {
      renderIncoming();
    }
    pumpReceiveQueue();
    if (reason) toast(reason);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    for (const id of [...saveTimers.keys()]) {
      const a = activities.get(id);
      if (a && a.direction === 'in' && !(Number(a.bytes) > 0) && ['accepted', 'auto-accepted', 'connecting'].includes(a.status) && downloadUrls.has(id)) {
        clearSaveTimer(id);
        a.status = 'needs-tap';
        renderActivity();
        toast('Download did not start. Tap to save.');
      }
    }
  });

  function renderActivity() {
    transferList.sync([...activities.values()].reverse());
    updateSaveBanner();
  }

  function firstNeedsTap() {
    for (const a of activities.values()) if (a.status === 'needs-tap' && downloadUrls.has(a.id)) return a;
    return null;
  }
  function updateSaveBanner() {
    const a = firstNeedsTap();
    els.saveBanner.hidden = !a;
    if (a) els.saveBannerText.textContent = `Download did not start: ${a.fileName}`;
  }
  els.saveBannerButton.onclick = () => {
    const a = firstNeedsTap();
    if (a) saveIncoming(a.id);
  };

  /* ---------- one-time Chrome automatic-download helper ---------- */
  els.downloadTestButton.onclick = () => {
    const stamp = Date.now();
    W.downloadViaBrowser(`/api/download-test?n=1&t=${stamp}`, 'LocalShare-download-test-1.txt');
    setTimeout(() => W.downloadViaBrowser(`/api/download-test?n=2&t=${stamp}`, 'LocalShare-download-test-2.txt'), 350);
    toast('Requested two test downloads.');
  };

  /* ---------- device settings ---------- */
  els.mobileSettings.onclick = () => els.settingsDialog.showModal();
  els.saveMobileName.onclick = (e) => {
    e.preventDefault();
    const name = els.mobileName.value.trim();
    if (!name) return toast('Enter a device name.');
    W.setName(name);
    socket.emit('device:update', { name }, () => {
      els.settingsDialog.close();
      toast('Device name saved.');
    });
  };

  /* ---------- host explorer ---------- */
  async function api(url, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (explorerSession) headers['X-Explorer-Session'] = explorerSession;
    const r = await fetch(W.apiUrl(url), { ...options, headers });
    const body = await r.json().catch(() => ({ error: `Request failed (${r.status})` }));
    if (!r.ok) {
      if (r.status === 401) {
        explorerSession = '';
        localStorage.removeItem(explorerSessionKey);
        showLocked();
      }
      throw new Error(body.error || `Request failed (${r.status})`);
    }
    return body;
  }
  function showLocked() {
    els.unlockPanel.classList.remove('hidden');
    els.explorerPanel.classList.add('hidden');
    currentPath = null;
  }
  function showUnlocked() {
    els.unlockPanel.classList.add('hidden');
    els.explorerPanel.classList.remove('hidden');
  }

  els.unlockButton.onclick = async () => {
    els.unlockError.textContent = '';
    els.explorerKey.removeAttribute('aria-invalid');
    try {
      const r = await fetch(W.apiUrl('/api/host/unlock'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: els.explorerKey.value.trim() }) });
      const b = await r.json();
      if (!r.ok) throw new Error(b.error || 'Unlock failed.');
      explorerSession = b.sessionToken;
      localStorage.setItem(explorerSessionKey, explorerSession);
      showUnlocked();
      await loadRoots();
    } catch (e) {
      els.unlockError.textContent = e.message;
      els.explorerKey.setAttribute('aria-invalid', 'true');
    }
  };
  els.explorerLock.onclick = async () => {
    if (!explorerSession) return showLocked();
    try { await api('/api/host/lock', { method: 'POST' }); } catch {}
    explorerSession = '';
    localStorage.removeItem(explorerSessionKey);
    showLocked();
    toast('Host explorer locked.');
  };

  async function loadRoots() {
    if (!explorerSession) return showLocked();
    showUnlocked();
    els.exploreTitle.textContent = 'Host PC files';
    els.exploreSub.textContent = 'Browse the drives of the computer running LocalShare.';
    els.breadcrumbs.innerHTML = '<button type="button" disabled>Host PC</button>';
    els.fileList.innerHTML = '<div class="empty-mobile">Loading drives…</div>';
    try {
      const { roots } = await api('/api/host/roots');
      currentPath = null;
      els.fileList.innerHTML = roots.map((r) => `<div class="file-row" data-open="${W.escapeHtml(r.path)}" role="button" tabindex="0">
        <span class="file-icon" aria-hidden="true">${ICONS.drive}</span>
        <span class="file-row__text"><b>${W.escapeHtml(r.name)}</b><small>${W.escapeHtml(r.path)}</small></span>
        <span class="file-actions"><button type="button" aria-label="Open ${W.escapeHtml(r.name)}">${ICONS.chevron}</button></span>
      </div>`).join('') || '<div class="empty-mobile">No readable drives found.</div>';
      els.fileList.querySelectorAll('[data-open]').forEach((row) => {
        row.onclick = () => loadPath(row.dataset.open);
        row.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); loadPath(row.dataset.open); } };
      });
    } catch (e) { toast(e.message); }
  }

  async function loadPath(hostPath) {
    els.fileList.innerHTML = '<div class="empty-mobile">Opening folder…</div>';
    try {
      const data = await api(`/api/host/list?path=${encodeURIComponent(hostPath)}`);
      currentPath = data.path;
      els.exploreTitle.textContent = basenameOf(data.path);
      els.exploreSub.textContent = data.path;
      renderBreadcrumbs(data.path, data.parent);
      renderFileList(data.entries, data.parent);
    } catch (e) {
      els.fileList.innerHTML = `<div class="empty-mobile">${W.escapeHtml(e.message)}</div>`;
    }
  }
  function basenameOf(p) {
    const clean = String(p || '').replace(/[\\/]+$/, '');
    const parts = clean.split(/[\\/]/);
    return parts[parts.length - 1] || clean || 'Host PC files';
  }
  function renderBreadcrumbs(current, parent) {
    let html = '<button type="button" data-root="1">Drives</button>';
    if (parent) html += `<button type="button" data-path="${W.escapeHtml(parent)}">Up one level</button>`;
    html += `<button type="button" disabled>${W.escapeHtml(current)}</button>`;
    els.breadcrumbs.innerHTML = html;
    els.breadcrumbs.querySelector('[data-root]')?.addEventListener('click', loadRoots);
    els.breadcrumbs.querySelector('[data-path]')?.addEventListener('click', (e) => loadPath(e.currentTarget.dataset.path));
  }
  function canPreview(name) {
    return /\.(png|jpe?g|gif|webp|bmp|svg|mp4|webm|mp3|wav|ogg|pdf)$/i.test(name);
  }
  function renderFileList(entries, parent) {
    let rows = '';
    if (parent) {
      rows += `<div class="file-row" data-folder="${W.escapeHtml(parent)}" role="button" tabindex="0">
        <span class="file-icon" aria-hidden="true">${ICONS.parent}</span>
        <span class="file-row__text"><b>Up one level</b><small>Parent folder</small></span>
        <span class="file-actions"><button type="button" aria-label="Open parent folder">${ICONS.chevron}</button></span>
      </div>`;
    }
    rows += entries.map((e) => {
      const isDir = e.kind === 'directory';
      const actions = isDir
        ? `<button type="button" data-folder-button="${W.escapeHtml(e.path)}" aria-label="Open ${W.escapeHtml(e.name)}">${ICONS.chevron}</button>`
        : `${canPreview(e.name) ? `<button type="button" data-preview="${W.escapeHtml(e.path)}" data-name="${W.escapeHtml(e.name)}" aria-label="Preview ${W.escapeHtml(e.name)}">${ICONS.eye}</button>` : ''}<button type="button" data-download="${W.escapeHtml(e.path)}" aria-label="Download ${W.escapeHtml(e.name)}">${ICONS.download}</button>`;
      return `<div class="file-row" ${isDir ? `data-folder="${W.escapeHtml(e.path)}"` : ''} ${isDir ? 'role="button" tabindex="0"' : ''}>
        <span class="file-icon" aria-hidden="true">${isDir ? ICONS.folder : ICONS.file}</span>
        <span class="file-row__text"><b>${W.escapeHtml(e.name)}</b><small>${isDir ? 'Folder' : W.formatBytes(e.size)}${e.modifiedAt ? ` · ${new Date(e.modifiedAt).toLocaleDateString()}` : ''}</small></span>
        <span class="file-actions">${actions}</span>
      </div>`;
    }).join('');
    els.fileList.innerHTML = rows || '<div class="empty-mobile">This folder is empty.</div>';
    els.fileList.querySelectorAll('[data-folder]').forEach((row) => {
      const open = () => loadPath(row.dataset.folder);
      row.onclick = (e) => { if (e.target.closest('[data-download],[data-preview]')) return; open(); };
      row.onkeydown = (e) => { if (e.target === row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(); } };
    });
    els.fileList.querySelectorAll('[data-download]').forEach((b) => { b.onclick = (e) => { e.stopPropagation(); downloadHost(b.dataset.download); }; });
    els.fileList.querySelectorAll('[data-preview]').forEach((b) => { b.onclick = (e) => { e.stopPropagation(); previewHost(b.dataset.preview, b.dataset.name); }; });
  }

  async function createTicket(filePath, disposition) {
    return api('/api/host/ticket', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: filePath, disposition }) });
  }
  async function downloadHost(filePath) {
    try {
      const t = await createTicket(filePath, 'attachment');
      const fileName = String(filePath).split(/[\\/]/).pop() || 'file';
      W.downloadViaBrowser(t.url, fileName);
      toast('Host file download started.');
    } catch (e) { toast(e.message); }
  }
  async function previewHost(filePath, name) {
    try {
      const t = await createTicket(filePath, 'inline');
      els.previewName.textContent = name;
      const ext = (name.split('.').pop() || '').toLowerCase();
      const mediaUrl = W.apiUrl(t.url);
      if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'].includes(ext)) els.previewBody.innerHTML = `<img src="${mediaUrl}" alt="${W.escapeHtml(name)}">`;
      else if (['mp4', 'webm'].includes(ext)) els.previewBody.innerHTML = `<video src="${mediaUrl}" controls autoplay></video>`;
      else if (['mp3', 'wav', 'ogg'].includes(ext)) els.previewBody.innerHTML = `<audio src="${mediaUrl}" controls autoplay></audio>`;
      else if (ext === 'pdf') els.previewBody.innerHTML = `<iframe src="${mediaUrl}" title="${W.escapeHtml(name)}"></iframe>`;
      else return downloadHost(filePath);
      els.previewDialog.showModal();
    } catch (e) { toast(e.message); }
  }

  /* ---------- local HTTPS helper (trusted local CA) ---------- */
  els.installCaButton.onclick = () => {
    W.downloadViaBrowser('/localshare-ca.crt', 'localshare-ca.crt');
    toast('Certificate download started. Open it to install, then open the HTTPS address.');
  };

  async function loadHttpsHelper() {
    if (W.isNativeClient()) return;
    if (location.protocol === 'https:') return;
    if (!/Android/i.test(navigator.userAgent)) return;
    try {
      const r = await fetch(W.apiUrl('/api/info'));
      if (!r.ok) return;
      const info = await r.json();
      if (!info.httpsEnabled || !info.httpsPort) return;
      const httpsUrl = `https://${location.hostname}:${info.httpsPort}/mobile`;
      els.httpsHelp.hidden = false;
      els.httpsOpenLink.href = httpsUrl;
      els.httpsOpenLink.hidden = false;
      els.httpsHelpNote.textContent = `In Android Settings, search “CA certificate” → Install a certificate → CA certificate, choose localshare-ca.crt, then open ${httpsUrl}. Menu names vary by phone. If Chrome warns while downloading the certificate, choose Download anyway.`;
    } catch {}
  }

  /* ---------- init ---------- */
  if (W.isNativeClient()) {
    els.changeServer.hidden = false;
    els.changeServer.onclick = () => {
      W.setServerOrigin('');
      location.href = 'connect.html';
    };
  }
  els.mobileName.value = W.getName(kind);
  els.mobileAuto.checked = W.getAutoAccept();
  updateAutoUi();
  if (explorerSession) showUnlocked(); else showLocked();
  renderSelectedFiles();
  renderIncoming();
  renderActivity();
  loadHttpsHelper();
})();
