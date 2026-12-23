'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const U = require('../public/transfer-ui.js');

test('progressOf clamps and handles unknown sizes', () => {
  assert.equal(U.progressOf(0, 0), 0);
  assert.equal(U.progressOf(50, 100), 0.5);
  assert.equal(U.progressOf(120, 100), 1);
  assert.equal(U.progressOf(-5, 100), 0);
  assert.equal(U.progressOf(10, 0), 0);
  assert.equal(U.clamp01(2), 1);
  assert.equal(U.clamp01(-1), 0);
  assert.equal(U.clamp01(0.25), 0.25);
});

test('statusLabel maps each transfer status by direction', () => {
  assert.equal(U.statusLabel('offered', 'out'), 'Waiting for recipient');
  assert.equal(U.statusLabel('offered', 'in'), 'Incoming');
  assert.equal(U.statusLabel('accepted', 'out'), 'Starting');
  assert.equal(U.statusLabel('auto-accepted', 'out'), 'Starting');
  assert.equal(U.statusLabel('connecting', 'out'), 'Connecting');
  assert.equal(U.statusLabel('transferring', 'out'), 'Sending');
  assert.equal(U.statusLabel('transferring', 'in'), 'Receiving');
  assert.equal(U.statusLabel('complete', 'out'), 'Delivered');
  assert.equal(U.statusLabel('complete', 'in'), 'Received');
  assert.equal(U.statusLabel('rejected', 'out'), 'Declined');
  assert.equal(U.statusLabel('failed', 'out'), 'Failed');
  assert.equal(U.statusLabel('cancelled', 'in'), 'Cancelled');
  assert.equal(U.statusLabel('needs-tap', 'in'), 'Needs a tap');
  assert.equal(U.statusLabel('queued', 'in'), 'Queued');
  assert.equal(U.statusLabel('queued', 'out'), 'Queued');
});

test('formatEta handles unknown, seconds and minutes', () => {
  assert.equal(U.formatEta(0, 0), '<1s');
  assert.equal(U.formatEta(1000, 0), '—');
  assert.equal(U.formatEta(1000, -1), '—');
  assert.equal(U.formatEta(1000, 100), '10s');
  assert.equal(U.formatEta(1000, 1000), '1s');
  assert.equal(U.formatEta(500, 1000), '<1s');
  assert.equal(U.formatEta(120 * 1024, 1024 * 2), '1m 0s');
  assert.equal(U.formatEta(95 * 1024, 1024 * 2), '48s');
});

test('live transfer status detection', () => {
  assert.equal(U.isActiveStatus('offered'), true);
  assert.equal(U.isActiveStatus('transferring'), true);
  assert.equal(U.isActiveStatus('needs-tap'), true);
  assert.equal(U.isActiveStatus('queued'), true);
  assert.equal(U.isActiveStatus('complete'), false);
  assert.equal(U.isActiveStatus('failed'), false);
  assert.equal(U.isTerminalStatus('complete'), true);
  assert.equal(U.isTerminalStatus('cancelled'), true);
  assert.equal(U.isTerminalStatus('transferring'), false);
});

test('mobileHelperMode gates Chrome Android helper', () => {
  const chromeAndroid = 'Mozilla/5.0 (Linux; Android 16; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';
  const firefoxAndroid = 'Mozilla/5.0 (Android 16; Mobile; rv:140.0) Gecko/140.0 Firefox/140.0';
  const samsung = 'Mozilla/5.0 (Linux; Android 16; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/136.0 Mobile Safari/537.36';
  const edge = 'Mozilla/5.0 (Linux; Android 16; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36 EdgA/140.0.0.0';
  const iosSafari = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1';
  const desktopChrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

  assert.equal(U.mobileHelperMode(chromeAndroid), 'chrome');
  assert.equal(U.isChromeAndroid(chromeAndroid), true);
  assert.equal(U.mobileHelperMode(firefoxAndroid), 'note');
  assert.equal(U.mobileHelperMode(samsung), 'note');
  assert.equal(U.mobileHelperMode(edge), 'note');
  assert.equal(U.mobileHelperMode(iosSafari), 'note');
  assert.equal(U.mobileHelperMode(desktopChrome), 'none');
  assert.equal(U.isChromeAndroid(desktopChrome), false);
});

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

test('openingPlan keeps the approved wave rules across seeds', () => {
  assert.equal(U.GRID_COLS, 40);
  assert.equal(U.GRID_ROWS, 8);
  assert.equal(U.OPENING_MS, 450);
  for (let seed = 1; seed <= 200; seed++) {
    const plan = U.openingPlan(seeded(seed));
    assert.equal(plan.rows.length, 8);
    const fast = plan.rows.filter((r) => r.tag === 'fast');
    const slow = plan.rows.filter((r) => r.tag === 'slow');
    assert.ok(fast.length >= 2 && fast.length <= 6, `seed ${seed}: fast=${fast.length}`);
    assert.ok(slow.length >= 2);
    const lastSlow = slow.reduce((a, b) => (b.spawnAt > a.spawnAt ? b : a));
    for (const row of plan.rows) {
      if (row.tag === 'fast') {
        assert.ok(row.spawnAt >= 0.02 * U.OPENING_MS - 1e-9 && row.spawnAt <= 0.56 * U.OPENING_MS + 1e-9);
        assert.ok(row.target >= 4 && row.target < 6);
      } else {
        assert.ok(row.target >= 1.15 && row.target <= 2.0);
        if (row === lastSlow) assert.ok(row.spawnAt >= 0.95 * U.OPENING_MS - 1e-9 && row.spawnAt <= 0.99 * U.OPENING_MS + 1e-9);
        else assert.ok(row.spawnAt >= 0.44 * U.OPENING_MS - 1e-9 && row.spawnAt <= 0.94 * U.OPENING_MS + 1e-9);
      }
    }
    assert.equal(plan.openingEnd, Math.max(...plan.rows.map((r) => r.spawnAt)));
    assert.ok(plan.openingEnd <= U.OPENING_MS);
    assert.ok(plan.openingEnd >= 0.95 * U.OPENING_MS - 1e-9);

    for (const row of plan.rows) {
      const before = U.frontierAt(row, plan.openingEnd, Math.max(0, row.spawnAt - 1));
      assert.equal(before, 0);
      const atSpawn = U.frontierAt(row, plan.openingEnd, row.spawnAt);
      assert.ok(atSpawn >= 1 - 1e-9);
      const atEnd = U.frontierAt(row, plan.openingEnd, plan.openingEnd);
      assert.ok(atEnd >= 1 - 1e-9);
      if (row.tag === 'fast') assert.ok(Math.abs(atEnd - row.target) < 1e-9);
      else assert.ok(atEnd <= 2.0 + 1e-9);
      let prev = -1;
      for (let t = 0; t <= U.OPENING_MS; t += 15) {
        const f = U.frontierAt(row, plan.openingEnd, t);
        assert.ok(f >= prev - 1e-9, 'frontier must never move backward');
        prev = f;
      }
    }
    const last = plan.rows.find((r) => r === lastSlow);
    assert.ok(U.frontierAt(last, plan.openingEnd, plan.openingEnd) >= 1 - 1e-9, 'last slow row lights first square at close');
  }
});

test('openingPlan clamps all-same coin flips to 2–6 fast rows', () => {
  const allFast = U.openingPlan(() => 0);
  assert.equal(allFast.rows.filter((r) => r.tag === 'fast').length, 6);
  assert.equal(allFast.rows.filter((r) => r.tag === 'slow').length, 2);
  const allSlow = U.openingPlan(() => 0.999);
  assert.equal(allSlow.rows.filter((r) => r.tag === 'fast').length, 2);
  assert.equal(allSlow.rows.filter((r) => r.tag === 'slow').length, 6);
});

test('postOpeningPlan fills left to right and never skips ahead', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const plan = U.openingPlan(seeded(seed));
    const frontiers = plan.rows.map((r) => U.frontierAt(r, plan.openingEnd, plan.openingEnd));
    for (const close of [0, 0.05, 0.2, 0.55, 0.8, 0.94]) {
      const th = U.postOpeningPlan(frontiers, close, seeded(seed * 31 + Math.round(close * 100)));
      assert.equal(th.length, 8);
      th.forEach((row, r) => {
        assert.equal(row.length, 40);
        let prev = -1;
        for (let c = 0; c < 40; c++) {
          if (c + 1 <= frontiers[r] + 1e-6) {
            assert.equal(row[c], -1, 'opening-lit cell stays lit');
          } else {
            assert.ok(row[c] > close, 'remaining cell is not lit before the opening closes');
            assert.ok(row[c] > prev, 'remaining thresholds rise left to right');
            prev = row[c];
          }
          assert.ok(row[c] <= 1, 'every cell lights by 100%');
        }
        // At close progress only the opening cells are lit; at 1 every cell is lit.
        for (let c = 0; c < 40; c++) {
          if (row[c] !== -1) assert.ok(row[c] > close);
          assert.ok(row[c] <= 1);
        }
      });
    }
  }
});

test('linearWallThresholds gives an even 8×40 reduced-motion wall', () => {
  const th = U.linearWallThresholds();
  assert.equal(th.length, 8);
  for (const row of th) {
    assert.equal(row.length, 40);
    for (let c = 0; c < 40; c++) assert.equal(row[c], (c + 1) / 40);
  }
  const litAt = (p) => th[0].filter((t) => p >= t).length;
  assert.equal(litAt(0), 0);
  assert.equal(litAt(0.5), 20);
  assert.equal(litAt(1), 40);
});
