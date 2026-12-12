// The "Hot exit backups" row on Settings > Storage, against the real CodeMiniHistory database: it lists the unsaved-edit copies hot exit is keeping for THIS
// window's databases (the files database and its workspaces), never another window's; asks before deleting, naming the files; and deletes exactly those.
const { chromium } = require('playwright');
const { openApp, sleep } = require('./lib/app-page');
let pass = 0, fail = 0;
const ok = (c, n, x) => { c ? (pass++, console.log('  PASS', n)) : (fail++, console.log('  FAIL', n, x !== undefined ? '-> ' + JSON.stringify(x) : '')); };
async function waitFor(fn, ms) { const t0 = Date.now(); while (Date.now() - t0 < (ms || 8000)) { if (await fn()) return true; await sleep(100); } return false; }
const DAY = 86400000;
const rowText = (page) => page.evaluate(() => { const r = document.querySelector('[data-st-row="hot-exit"]'); return r ? r.textContent : null; });
const click = (page, sel) => page.evaluate((s) => { const b = document.querySelector(s); if (!b) return false; b.click(); return true; }, sel);
const keys = (page) => page.evaluate(async () => (await CodeMiniHistory.store.allBackups()).map((b) => b.key).sort());
const show = async (page) => { await page.evaluate(() => document.querySelector('.settings-sidebar-item[data-tab="general"]').click()); await sleep(150); await page.evaluate(() => window.openSettingsTab('storage')); await waitFor(() => page.evaluate(() => !!document.querySelector('[data-st-row="hot-exit"]'))); await sleep(400); };

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const { ctx, page, errors } = await openApp(browser, { normal: true });
  await sleep(2500);
  // a workspace of this window, and backups: two for this window (one in a tab open now), one for some other window's database
  await page.evaluate(async () => {
    const V = window.CODEMINI_DB_VERSION || 4;
    const open = (name) => new Promise((res) => { const r = indexedDB.open(name, V); r.onupgradeneeded = (e) => window.ensureCodeMiniSchema(e.target.result); r.onsuccess = () => res(r.result); });
    const put = (d, recs) => new Promise((res) => { const tx = d.transaction('filesystem', 'readwrite'); recs.forEach((x) => tx.objectStore('filesystem').put(x)); tx.oncomplete = () => { d.close(); res(); }; });
    await put(await open('CodeMiniDB_WS_hx'), [{ id: 'hx1', parentId: 'ws-hx', name: 'app.js', type: 'file', content: 'a', timestamp: Date.now() }]);
    await put(await open(cellActiveWindow.db), [{ id: 'ws-hx', parentId: 'workspace-root', name: 'HX', type: 'workspace', db: 'CodeMiniDB_WS_hx', timestamp: Date.now() }]);
    loadFilesFromDB();
  });
  await waitFor(() => page.evaluate(() => (window.workspacesList || []).some((w) => w.name === 'HX')));
  await page.evaluate(async (DAY) => {
    const S = CodeMiniHistory.store, now = Date.now(), db = cellActiveWindow.db;
    await S.putBackup({ key: 'k1', dbName: db, fileId: 'f1', name: 'notes.txt', content: 'x'.repeat(2048), baseHash: null, pageId: 'an-old-page', time: now - 2 * DAY });
    await S.putBackup({ key: 'k2', dbName: 'CodeMiniDB_WS_hx', fileId: 'hx1', name: 'app.js', content: 'y'.repeat(100), baseHash: null, pageId: CodeMiniHistory.pageId, time: now - 1000 });
    await S.putBackup({ key: 'k3', dbName: 'CodeMiniDB_someone_else', fileId: 'z', name: 'secret-of-another-window.txt', content: 'z', baseHash: null, pageId: 'x', time: now });
  }, DAY);
  ok((await keys(page)).join() === 'k1,k2,k3', 'three backups are in the real database');

  console.log('\n[the row]');
  await page.evaluate(() => document.getElementById('settingsIconItem').click()); await sleep(1500);
  await show(page);
  const t1 = await rowText(page);
  ok(/Hot exit backups/.test(t1) && /2 unsaved edits kept/.test(t1), 'it counts this window\'s two backups (its files database and its workspace)', t1);
  ok(/notes\.txt \(2 days ago\)/.test(t1) && /app\.js \(today\)/.test(t1), 'names them and says how long ago', t1);
  ok(/1 of these is in a tab that is open now/.test(t1), 'and says one is in a tab that is open now');
  ok(!/secret-of-another-window/.test(t1) && !/3 unsaved/.test(t1), 'another window\'s backup is not listed or counted');
  ok(/KB|B\)/.test(t1) && /come back when the file is opened again/.test(t1), 'with a size and what happens to them');

  console.log('\n[clearing]');
  await click(page, '[data-st-action="clear-hotexit"]'); await sleep(250);
  ok((await keys(page)).length === 3, 'the first press deletes nothing');
  const c = await rowText(page);
  ok(/Delete 2 unsaved edits \(app\.js, notes\.txt\)\? The text in them is lost unless it is saved/.test(c), 'it asks, naming the files, and says the text is lost', c);
  await click(page, '[data-st-cancel="clear-hotexit"]'); await sleep(500);
  ok((await keys(page)).length === 3 && await page.evaluate(() => !!document.querySelector('[data-st-action="clear-hotexit"]')), 'Cancel leaves them and brings the button back');
  await click(page, '[data-st-action="clear-hotexit"]'); await sleep(250); await click(page, '[data-st-confirm="clear-hotexit"]');
  await waitFor(async () => (await keys(page)).length === 1, 8000); await sleep(800);
  ok((await keys(page)).join() === 'k3', 'confirming deletes this window\'s two and only those: the other window\'s backup is still there', await keys(page));
  const t2 = await rowText(page);
  ok(/Nothing to restore/.test(t2) && /Deleted 2 unsaved edits\./.test(t2) && !(await page.evaluate(() => !!document.querySelector('[data-st-action="clear-hotexit"]'))), 'the row now says nothing is kept, with a note on what was deleted, and no button', t2);
  const real = await page.evaluate(() => new Promise((res) => { const r = indexedDB.open('CodeMiniHistory'); r.onsuccess = () => { const q = r.result.transaction('backups').objectStore('backups').getAllKeys(); q.onsuccess = () => { r.result.close(); res(q.result.sort().join()); }; }; }));
  ok(real === 'k3', 'confirmed in IndexedDB itself', real);

  console.log('\n[hot exit switched off]');
  await page.evaluate(() => window.saveSetting('hotExit', 'Off')); await sleep(500);
  await show(page);
  ok(/Hot exit is off/.test(await rowText(page)) && /Settings > Application/.test(await rowText(page)), 'with hot exit off the row says so and where to turn it on', await rowText(page));
  await page.evaluate(async () => { await CodeMiniHistory.store.putBackup({ key: 'k9', dbName: cellActiveWindow.db, fileId: 'f9', name: 'left-behind.txt', content: 'q', baseHash: null, pageId: 'old', time: Date.now() - 5 * 86400000 }); });
  await show(page);
  const t3 = await rowText(page);
  ok(/1 unsaved edit kept/.test(t3) && /left-behind\.txt \(5 days ago\)/.test(t3) && /Hot exit is off now/.test(t3) && await page.evaluate(() => !!document.querySelector('[data-st-action="clear-hotexit"]')), 'a leftover from before is still listed, and can be cleared, while it is off', t3);
  await page.evaluate(() => window.saveSetting('hotExit', 'On'));
  ok(errors.length === 0 || errors.every((e) => /cb is not a function/.test(String(e && e.message || e))), 'no page errors', errors);
  await ctx.close(); await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('Crashed:', e); process.exit(2); });
