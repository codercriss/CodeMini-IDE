// What happens when the browser's small key-value storage is really full (UI/UX specs, feature 31: "never silently drops user work"). A real Chromium,
// real quota: filled to the byte with a filler key, then the app writes the way it does when you close a tab.
//   1. Something trimmable is there (notifications): the write still succeeds, by trimming it, and says nothing.
//   2. Nothing trimmable is left: the data stays in memory, exactly one notification says it could not be saved, and nothing throws.
//   3. The terminal's saved output gives way before its history, and never goes over 256 KB.
//   4. Git state: a write that cannot be saved throws (it does not pretend), after trying to make room.
const { chromium } = require('playwright');
const { openApp, sleep } = require('./lib/app-page');
let pass = 0, fail = 0;
const ok = (c, n, x) => { c ? (pass++, console.log('  PASS', n)) : (fail++, console.log('  FAIL', n, x !== undefined ? '-> ' + JSON.stringify(x) : '')); };

// Fills localStorage with a filler key until fewer than `left` characters of room remain (binary search by chunk size, down to 1 character).
const fillUntil = (page, left) => page.evaluate((left) => {
  const put = (k, v) => { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } };
  localStorage.removeItem('zz_filler');
  let size = 0, chunk = 1 << 18, n = 0;
  while (chunk >= 1) { const next = 'x'.repeat(size + chunk); if (put('zz_filler', next)) size += chunk; else chunk >>= 1; if (++n > 5000) break; }
  // now at most 1 char free; give back `left` characters of room
  if (left > 0) put('zz_filler', 'x'.repeat(Math.max(0, size - left)));
  return size;
}, left);
const winId = (page) => page.evaluate(() => localStorage.getItem('codemini_active_window') || 'win_default');

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  let { ctx, page, errors } = await openApp(browser, { normal: true });
  await sleep(2500);
  const W = await winId(page);
  const closedKey = 'codemini_recently_closed_' + W;
  const clear = () => page.evaluate(() => { Object.keys(localStorage).forEach((k) => { if (k.indexOf('zz_') === 0) localStorage.removeItem(k); }); });

  console.log('\n[1. something can be trimmed]');
  await page.evaluate(() => { localStorage.setItem('codemini_notifications', JSON.stringify([{ id: 'old', title: 'n'.repeat(150000) }])); });
  await fillUntil(page, 200);                                    // 200 characters of room: not enough for the write below
  const roomBefore = await page.evaluate(() => { try { localStorage.setItem('zz_probe', 'y'.repeat(2000)); localStorage.removeItem('zz_probe'); return 'room'; } catch (e) { return 'full'; } });
  ok(roomBefore === 'full', 'the browser\'s storage really is full (a 2 KB write throws)');
  await page.evaluate(() => { window.recentlyClosed.push({ id: 'c1', name: 'important.js', note: 'q'.repeat(3000) }); });
  await sleep(400);
  const saved = await page.evaluate((k) => localStorage.getItem(k), closedKey);
  ok(saved && saved.includes('important.js'), 'closing a tab still saves it: the write made room by trimming', saved && saved.length);
  ok(await page.evaluate(() => localStorage.getItem('codemini_notifications') === null), 'by dropping the notifications (the first thing that may be trimmed)');
  ok(await page.evaluate(() => !CodeMiniNotifications.list().some((n) => n.id === 'storage-write-failed')), 'and it said nothing, because nothing was lost');
  await clear();

  console.log('\n[2. nothing can be trimmed]');
  await page.evaluate((k) => { localStorage.removeItem('codemini_notifications'); localStorage.removeItem(k); }, closedKey);
  await fillUntil(page, 100);
  await page.evaluate(() => { window.recentlyClosed.length = 0; window.recentlyClosed.push({ id: 'c2', name: 'cannot-save.js', note: 'q'.repeat(3000) }); });
  await sleep(500);
  ok(await page.evaluate(() => window.recentlyClosed.length === 1 && window.recentlyClosed[0].name === 'cannot-save.js'), 'the item is still in memory for this page');
  const told = await page.evaluate(() => CodeMiniNotifications.list().filter((n) => n.id === 'storage-write-failed').length);
  ok(told === 1, 'exactly one notification says it could not be saved', told);
  await page.evaluate(() => { window.recentlyClosed.push({ id: 'c3', name: 'again.js', note: 'q'.repeat(3000) }); }); await sleep(500);
  ok(await page.evaluate(() => CodeMiniNotifications.list().filter((n) => n.id === 'storage-write-failed').length) === 1, 'a second failed write does not add a second notification');
  const real = errors.filter((e) => !/Quota|quota/.test(String(e && e.message || e)));
  ok(real.length === 0, 'nothing threw', errors);
  await clear();

  console.log('\n[3. the terminal\'s saved state]');
  const capped = await page.evaluate(() => {
    const hist = Array.from({ length: 300 }, (_, i) => 'cmd ' + i);
    const big = CodeMiniStorage.capState({ history: hist, cwd: ['root'], aliases: {}, envVars: {}, outputHtml: '<div>' + 'o'.repeat(400000) + '</div>' }, { drop: ['outputHtml'], trim: { history: 200 } });
    const small = CodeMiniStorage.capState({ history: hist, outputHtml: '<b>x</b>' }, { drop: ['outputHtml'], trim: { history: 200 } });
    const o = JSON.parse(big.text);
    return { trimmed: big.trimmed, len: big.text.length, outputGone: o.outputHtml === '', hist: o.history.length, cwd: o.cwd.join(), smallKept: JSON.parse(small.text).outputHtml === '<b>x</b>', smallTrimmed: small.trimmed };
  });
  ok(capped.trimmed && capped.len <= 262144, 'a 400 KB output no longer makes the saved state over 256 KB', capped.len);
  ok(capped.outputGone && capped.hist === 300 && capped.cwd === 'root', 'the output gave way; the history and folder stayed', capped);
  ok(capped.smallKept && !capped.smallTrimmed, 'a small state is saved untouched');

  console.log('\n[4. Git state does not pretend]');
  await fillUntil(page, 50);
  const git = await page.evaluate(() => {
    const out = {};
    try { CodeMiniStorage.safeSetStrict('codemini_git_branches_CodeMiniDB', JSON.stringify({ x: 'g'.repeat(5000) }), { allowLarge: true }); out.threw = false; } catch (e) { out.threw = true; out.name = e.name; }
    out.saved = localStorage.getItem('codemini_git_branches_CodeMiniDB') !== null;
    return out;
  });
  ok(git.threw && git.name === 'QuotaExceededError' && !git.saved, 'a Git write that cannot be saved throws a QuotaExceededError, like a raw write, and saves nothing', git);
  await clear();
  ok(await page.evaluate(() => { try { CodeMiniStorage.safeSetStrict('codemini_git_branches_CodeMiniDB', '{"ok":1}', { allowLarge: true }); return localStorage.getItem('codemini_git_branches_CodeMiniDB') === '{"ok":1}'; } catch (e) { return false; } }), 'and when there is room it saves');
  await page.evaluate(() => localStorage.removeItem('codemini_git_branches_CodeMiniDB'));

  await ctx.close(); await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('Crashed:', e); process.exit(2); });
