'use strict';

(() => {
  const W = window.WifiTransfer;
  const U = window.LocalTransferUI;
  const socket = io(W.serverOrigin() || undefined);
  const kind = 'desktop';
  const deviceId = W.uid();
  const els = Object.fromEntries([
    'hostLabel', 'deviceName', 'saveName', 'connectionDot', 'connectionText', 'hostKey', 'autoAccept', 'onlineCount',
    'deviceGrid', 'dropZone', 'pickFile', 'fileInput', 'selectedFile', 'sendButton', 'activityList',
    'incomingList', 'incomingHint', 'clearFinished', 'toast'
  ].map((id) => [id, document.getElementById(id)]));

  const ICONS = {
    laptop: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="10" rx="1.5"/><path d="M2.5 18.5h19"/></svg>',
    phone: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 17.5h2"/></svg>',
    device: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8"/></svg>',
    check: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.3 4.3L19 7"/></svg>'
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

  const transferList = U.createTransferList(els.activityList, {
    selfLabel: 'This PC',
    selfKind: 'desktop',
    emptyText: 'No transfers yet. Choose a device and send a file to start.',
    formatBytes: W.formatBytes,
    formatSpeed: W.formatSpeed,
    onCancel: cancelTransfer,
    onSave: saveIncoming
  });

  function toast(message) {
    els.toast.textContent = message;
    els.toast.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => els.toast.classList.remove('show'), 2600);
  }

  /* ---------- presence ---------- */
  function register() {
    socket.emit('device:register', { id: deviceId, name: W.getName(kind), kind, autoAccept: W.getAutoAccept() }, (r) => {
      if (!r?.ok) return toast(r?.error || 'Registration failed.');
      els.hostLabel.textContent = r.hostname || 'Local network';
      els.connectionDot.classList.add('online');
      els.connectionText.textContent = `Connected · ${r.device.ip}`;
    });
  }
  socket.on('connect', register);
  socket.on('disconnect', () => {
    els.connectionDot.classList.remove('online');
    els.connectionText.textContent = 'Offline — reconnecting…';
    for (const [, timer] of saveTimers) clearTimeout(timer);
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
    renderActivities();
  });

  socket.on('devices:list', (list) => {
    devices = list;
    const others = list.filter((d) => d.id !== deviceId);
    els.onlineCount.textContent = String(others.length);
    if (selectedDeviceId && !list.some((d) => d.id === selectedDeviceId)) selectedDeviceId = null;
    renderDevices();
    updateSendState();
  });

  function renderDevices() {
    const others = devices.filter((d) => d.id !== deviceId);
    if (!others.length) {
      els.deviceGrid.innerHTML = '<div class="empty">No other device is online yet. Open the LocalShare address on another device on this Wi-Fi.</div>';
      return;
    }
    els.deviceGrid.innerHTML = others.map((d) => {
      const selected = d.id === selectedDeviceId;
      return `<button type="button" class="device-row ${selected ? 'is-selected' : ''}" data-device="${W.escapeHtml(d.id)}" aria-pressed="${selected}">
        <span class="device-row__icon" aria-hidden="true">${deviceIcon(d.kind)}</span>
        <span class="device-row__text"><b>${W.escapeHtml(d.name)}</b><small>${d.kind === 'mobile' ? 'Phone or tablet' : 'Computer'} · ${W.escapeHtml(d.ip)}</small></span>
        <span class="device-row__mark" aria-hidden="true">${ICONS.check}</span>
      </button>`;
    }).join('');
    els.deviceGrid.querySelectorAll('[data-device]').forEach((card) => card.addEventListener('click', () => {
      selectedDeviceId = card.dataset.device;
      renderDevices();
      updateSendState();
    }));
  }

  function renderSelectedFiles() {
    if (!selectedFiles.length) {
      els.selectedFile.hidden = true;
      els.selectedFile.innerHTML = '';
    } else {
      els.selectedFile.hidden = false;
      els.selectedFile.innerHTML = selectedFiles.map((file, i) => `
        <div class="selected-file__row">
          <span class="selected-file__name">${W.escapeHtml(file.name)}</span>
          <b class="selected-file__size">${W.formatBytes(file.size)}</b>
          <button type="button" class="selected-file__remove" data-remove="${i}" aria-label="Remove ${W.escapeHtml(file.name)}" title="Remove">
            <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
          </button>
        </div>`).join('');
    }
    updateSendState();
  }

  function chooseFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => f && typeof f.name === 'string');
    if (!files.length) return;
    selectedFiles = files;
    els.fileInput.value = '';
    renderSelectedFiles();
  }

  function updateSendState() {
    els.sendButton.disabled = offering || !(selectedDeviceId && selectedFiles.length);
    els.sendButton.textContent = selectedFiles.length > 1 ? `Send ${selectedFiles.length} files` : 'Send file';
  }

  els.pickFile.addEventListener('click', () => els.fileInput.click());
  els.fileInput.addEventListener('change', () => chooseFiles(els.fileInput.files));
  els.selectedFile.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove]');
    if (!btn) return;
    const index = Number(btn.dataset.remove);
    if (Number.isInteger(index) && index >= 0 && index < selectedFiles.length) {
      selectedFiles.splice(index, 1);
      els.fileInput.value = '';
      renderSelectedFiles();
    }
  });
  for (const evt of ['dragenter', 'dragover']) els.dropZone.addEventListener(evt, (e) => { e.preventDefault(); els.dropZone.classList.add('drag'); });
  for (const evt of ['dragleave', 'drop']) els.dropZone.addEventListener(evt, (e) => { e.preventDefault(); els.dropZone.classList.remove('drag'); });
  els.dropZone.addEventListener('drop', (e) => chooseFiles(e.dataTransfer?.files));
  els.dropZone.addEventListener('click', (e) => {
    if (e.target.closest('button')) return;
    els.fileInput.click();
  });

  els.saveName.addEventListener('click', () => {
    const name = els.deviceName.value.trim();
    if (!name) return toast('Enter a device name.');
    W.setName(name);
    socket.emit('device:update', { name }, () => toast('Device name saved.'));
  });

  els.autoAccept.addEventListener('change', () => {
    W.setAutoAccept(els.autoAccept.checked);
    socket.emit('device:update', { autoAccept: els.autoAccept.checked });
    if (els.autoAccept.checked) drainPendingOffers();
    updateIncomingHint();
    renderIncoming();
  });

  function updateIncomingHint() {
    els.incomingHint.textContent = W.getAutoAccept() ? 'Auto-accept is on' : 'Manual accept';
  }

  function drainPendingOffers() {
    const ordered = incomingBatches().flatMap((g) => g.items);
    for (const d of ordered) {
      incoming.delete(d.id);
      const a = activities.get(d.id);
      if (a) a.status = 'queued';
      acceptQueue.push({ id: d.id, auto: true });
    }
    renderIncoming();
    renderActivities();
    pumpReceiveQueue();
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

  els.sendButton.addEventListener('click', async () => {
    if (offering || !selectedDeviceId || !selectedFiles.length) return;
    const files = selectedFiles.slice();
    const recipient = devices.find((d) => d.id === selectedDeviceId);
    const batchId = W.newBatchId();
    offering = true;
    updateSendState();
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
        renderActivities();
      }
    } finally {
      offering = false;
      selectedFiles = files.slice(offered);
      els.fileInput.value = '';
      renderSelectedFiles();
      if (offered) {
        const name = recipient?.name || 'the other device';
        toast(offered > 1 ? `Offered ${offered} files to ${name}.` : `Waiting for ${name}…`);
      }
    }
  });

  socket.on('transfer:accepted', async ({ id, uploadToken }) => {
    const item = outgoingFiles.get(id);
    const act = activities.get(id);
    if (!item || !act) return;
    act.status = 'connecting';
    renderActivities();
    try {
      // Progress and status come from the server's transfer:progress events, which
      // only advance once the recipient's download stream is connected. Browser
      // upload progress alone can run ahead while the receiver is still waiting.
      await W.xhrUpload(`/api/transfers/${encodeURIComponent(id)}/upload`, uploadToken || item.uploadToken, item.file, null);
    } catch (err) {
      if (!U.isTerminalStatus(act.status)) {
        act.status = 'failed';
        act.error = err.message;
        renderActivities();
        toast(err.message);
      }
    }
  });

  socket.on('transfer:rejected', ({ id }) => {
    const act = activities.get(id);
    if (act) { act.status = 'rejected'; renderActivities(); }
    outgoingFiles.delete(id);
    toast('The file was declined.');
  });

  /* ---------- receiving ---------- */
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

  function queueIncoming(data, auto) {
    incoming.delete(data.id);
    acceptedBatches.add(offerBatchKey(data));
    acceptQueue.push({ id: data.id, auto });
    const a = activities.get(data.id);
    if (a) a.status = 'queued';
    renderIncoming();
    renderActivities();
    pumpReceiveQueue();
  }

  function dropFromQueue(id) {
    for (let i = acceptQueue.length - 1; i >= 0; i--) {
      if (acceptQueue[i].id === id) acceptQueue.splice(i, 1);
    }
  }

  // The receiver holds a batch queue and accepts/downloads strictly one file
  // at a time, so every file gets the whole Wi-Fi link.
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
      renderActivities();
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
        renderActivities();
        pumpReceiveQueue();
      });
      return;
    }
  }

  socket.on('transfer:incoming', (data) => {
    const batchKey = offerBatchKey(data);
    activities.set(data.id, {
      id: data.id, direction: 'in', peer: data.from, fileName: data.fileName, size: data.size,
      bytes: 0, status: 'offered', startedAt: null,
      batchId: data.batchId, batchIndex: data.batchIndex, batchSize: data.batchSize
    });
    if (W.getAutoAccept()) {
      queueIncoming(data, true);
    } else if (acceptedBatches.has(batchKey)) {
      queueIncoming(data, false);
    } else {
      incoming.set(data.id, data);
      renderActivities();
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
    renderActivities();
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
    renderActivities();
  }

  function renderIncoming() {
    if (!incoming.size) {
      els.incomingList.innerHTML = W.getAutoAccept()
        ? '<div class="empty">Auto-accept is on. Incoming files start downloading one at a time as they arrive.</div>'
        : '<div class="empty">No incoming files.</div>';
      return;
    }
    els.incomingList.innerHTML = incomingBatches().map((g) => {
      const count = g.items.length;
      const expected = Math.max(count, Number(g.items[0]?.batchSize) || count);
      const multi = expected > 1;
      const total = g.items.reduce((sum, d) => sum + (Number(d.size) || 0), 0);
      const title = multi ? `${expected} files from ${g.from.name || 'Device'}` : (g.items[0]?.fileName || 'File');
      const sub = multi
        ? (count < expected ? `${count} of ${expected} arrived · ${W.formatBytes(total)} so far` : `${W.formatBytes(total)} total`) + ` · from ${g.from.name || 'Device'} · ${g.from.ip || ''}`
        : `${W.formatBytes(g.items[0].size)} · from ${g.from.name || 'Device'} · ${g.from.ip || ''}`;
      const names = multi
        ? `<ul class="incoming-card__files">${g.items.slice(0, 6).map((d) => `<li>${W.escapeHtml(d.fileName)} <span>${W.formatBytes(d.size)}</span></li>`).join('')}${count > 6 ? `<li>+${count - 6} more</li>` : ''}</ul>`
        : '';
      return `<div class="incoming-card">
        <div class="incoming-card__text"><strong>${W.escapeHtml(title)}</strong><small>${W.escapeHtml(sub)}</small>${names}</div>
        <div class="incoming-actions"><button type="button" class="btn btn--secondary" data-reject="${W.escapeHtml(g.key)}">Decline${multi ? ' all' : ''}</button><button type="button" class="btn btn--primary" data-accept="${W.escapeHtml(g.key)}">Accept${multi ? ' all' : ''}</button></div>
      </div>`;
    }).join('');
    els.incomingList.querySelectorAll('[data-accept]').forEach((b) => { b.onclick = () => acceptBatch(b.dataset.accept); });
    els.incomingList.querySelectorAll('[data-reject]').forEach((b) => { b.onclick = () => rejectBatch(b.dataset.reject); });
  }

  /* ---------- download handling + recovery ---------- */
  function clearSaveTimer(id) {
    const t = saveTimers.get(id);
    if (t) { clearTimeout(t); saveTimers.delete(id); }
  }

  function armSaveTimer(id) {
    clearSaveTimer(id);
    const t = setTimeout(() => {
      saveTimers.delete(id);
      const a = activities.get(id);
      if (a && a.direction === 'in' && !(Number(a.bytes) > 0) && ['accepted', 'auto-accepted', 'connecting'].includes(a.status) && downloadUrls.has(id)) {
        a.status = 'needs-tap';
        renderActivities();
        toast('Download did not start. Use Tap to save on the transfer card.');
      }
    }, 5000);
    saveTimers.set(id, t);
  }

  function startIncomingDownload(id) {
    const entry = downloadUrls.get(id);
    if (!entry) return;
    const a = activities.get(id);
    if (a && ['accepted', 'auto-accepted', 'needs-tap'].includes(a.status)) a.status = 'connecting';
    renderActivities();
    W.downloadViaBrowser(entry.url, entry.fileName);
    armSaveTimer(id);
  }

  function saveIncoming(id) {
    if (downloadUrls.has(id)) startIncomingDownload(id);
  }

  function cancelTransfer(id) {
    socket.emit('transfer:cancel', { id }, (r) => {
      if (r?.ok) return;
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
      renderActivities();
      pumpReceiveQueue();
    });
  }

  socket.on('transfer:download', ({ id, url, fileName }) => {
    downloadUrls.set(id, { url, fileName });
    startIncomingDownload(id);
    toast('Download started in your browser.');
  });

  socket.on('transfer:progress', (p) => {
    const act = activities.get(p.id);
    if (!act) return;
    if (Number(p.bytes) > 0 || p.status === 'transferring') clearSaveTimer(p.id);
    act.bytes = p.bytes;
    act.size = p.size;
    act.status = p.status === 'waiting-stream' ? 'connecting' : p.status;
    act.startedAt = p.startedAt || act.startedAt;
    renderActivities();
  });

  socket.on('transfer:complete', ({ id, bytes }) => {
    clearSaveTimer(id);
    downloadUrls.delete(id);
    dropFromQueue(id);
    const a = activities.get(id);
    if (a) { a.status = 'complete'; a.bytes = bytes; a.error = null; renderActivities(); }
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
      renderActivities();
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
      renderActivities();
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
        renderActivities();
        toast('Download did not start. Use Tap to save on the transfer card.');
      }
    }
  });

  function renderActivities() {
    transferList.sync([...activities.values()].reverse());
  }

  els.clearFinished.addEventListener('click', () => {
    for (const [id, a] of activities) if (U.isTerminalStatus(a.status)) activities.delete(id);
    renderActivities();
  });

  /* ---------- init ---------- */
  fetch('/api/info').then((r) => r.ok ? r.json() : null).then((info) => {
    if (info && info.explorerKey) {
      els.hostKey.hidden = false;
      els.hostKey.textContent = `Explorer key · ${info.explorerKey}`;
      els.hostKey.title = 'Enter this key in the mobile app to browse this PC';
    }
  }).catch(() => {});
  els.deviceName.value = W.getName(kind);
  els.autoAccept.checked = W.getAutoAccept();
  updateIncomingHint();
  renderIncoming();
  renderActivities();
})();
