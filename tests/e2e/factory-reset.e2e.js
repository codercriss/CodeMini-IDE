// Factory Reset of the NATIVE window in a real browser, with a profile window present (UI/UX specs, feature 31). The dialog promises that profile windows
// stay untouched, and the device key is shared by every window, so: the key, the profile's sealed token, its installed extensions, its Trash Bin items and
// Local History must all survive; the native window's own extensions and Trash are gone; and a previewed page's stray database is still wiped.
const { chromium } = require('playwright');
const { openApp, sleep } = require('./lib/app-page');
let pass = 0, fail = 0;
const ok = (c, n, x) => { c ? (pass++, console.log('  PASS', n)) : (fail++, console.log('  FAIL', n, x !== undefined ? '-> ' + JSON.stringify(x) : '')); };

const dbNames = (page) => page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name).sort());
const readStore = (page, dbName, storeName) => page.evaluate(([d, s]) => new Promise((res) => { const r = indexedDB.open(d); r.onsuccess = () => { const db = r.result; if (!db.objectStoreNames.contains(s)) { db.close(); return res(null); } const q = db.transaction(s).objectStore(s); const ks = q.getAllKeys(); ks.onsuccess = () => { const vs = q.getAll(); vs.onsuccess = () => { db.close(); res(ks.result.map((k, i) => [k, vs.result[i]])); }; }; }; }), [dbName, storeName]);

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const { ctx, page, errors } = await openApp(browser, { normal: true });
  await sleep(2500);

  // a profile window (the app reads its window list when it starts, so reload to make it known), its sealed GitHub token, and a stray page database
  await page.evaluate(() => {
    const w = JSON.parse(localStorage.getItem('codemini_windows') || '[{"id":"win_default","name":"- Native Window -","db":"CodeMiniDB","profile":false}]');
    w.push({ id: 'win_prof', name: 'Profile', db: 'CodeMiniDB_prof', profile: true });
    localStorage.setItem('codemini_windows', JSON.stringify(w));
  });
  await page.reload(); await sleep(3500);
  const sealedOk = await page.evaluate(async () => {
    const rec = await CodeMiniShield.device.seal('github-token:win_prof', 'tok-123');
    localStorage.setItem('codemini_git_gh_tokenenc_win_prof', JSON.stringify(rec));
    await new Promise((res) => { const r = indexedDB.open('SomePageDb', 1); r.onupgradeneeded = () => r.result.createObjectStore('x'); r.onsuccess = () => { r.result.close(); res(); }; });
    return CodeMiniShield.device.supported;
  });
  ok(sealedOk, 'the device key exists here (Web Crypto available)');
  // extensions and trash for both windows
  await page.evaluate(async () => {
    const item = (id) => ({ id, kind: 'pack', name: id, version: '1', enabled: true, installedAt: 1, updatedAt: 1, payload: { language: 'javascript', snippets: {} } });
    CodeMiniExtensions.store.add(item('native-pack'), true); await CodeMiniExtensions.flush();
    await new Promise((res) => { const r = indexedDB.open('CodeMiniExtensions'); r.onsuccess = () => { const d = r.result; const tx = d.transaction('installed', 'readwrite'); tx.objectStore('installed').put([item('prof-pack')], 'codemini_win_prof_extensions'); tx.oncomplete = () => { d.close(); res(); }; }; });
    window.recycleBin.push({ id: 'native-del', name: 'n', type: 'file', parentId: 'root', content: 'c', deletedAt: Date.now() }); await CodeMiniTrash.flush();
    await new Promise((res) => { const r = indexedDB.open('CodeMiniTrash'); r.onsuccess = () => { const d = r.result; const tx = d.transaction('items', 'readwrite'); tx.objectStore('items').put({ k: 'CodeMiniDB_prof|pdel|1', db: 'CodeMiniDB_prof', seq: 1, item: { id: 'pdel', name: 'p', type: 'file', parentId: 'root', content: 'c', deletedAt: Date.now() } }); tx.oncomplete = () => { d.close(); res(); }; }; });
  });
  const before = await dbNames(page);
  ok(['codemini_shield', 'CodeMiniExtensions', 'CodeMiniTrash', 'SomePageDb'].every((n) => before.includes(n)), 'before the reset all the databases are there', before);

  // the real Factory Reset, native window
  await page.evaluate(() => document.getElementById('settingsIconItem').click()); await sleep(1500);
  await page.evaluate(() => document.getElementById('btnFactoryReset').click()); await sleep(500);
  await Promise.all([page.waitForNavigation({ timeout: 30000 }).catch(() => null), page.evaluate(() => document.getElementById('genModalSubmit').click())]);
  await sleep(4500);

  const after = await dbNames(page);
  ok(after.includes('codemini_shield'), 'the device key survives a native Factory Reset (it is shared with every profile window)', after);
  ok(!after.includes('SomePageDb'), 'but a previewed page\'s own database is still wiped', after);
  ok(['CodeMiniExtensions', 'CodeMiniTrash'].every((n) => after.includes(n)), 'and the shared Extensions and Trash databases are not deleted wholesale', after);
  const opened = await page.evaluate(async () => { try { return await CodeMiniShield.device.open('github-token:win_prof', JSON.parse(localStorage.getItem('codemini_git_gh_tokenenc_win_prof'))); } catch (e) { return 'ERR ' + (e.code || e.message); } });
  ok(opened === 'tok-123', 'the profile window\'s sealed GitHub token still opens', opened);
  const ext = await readStore(page, 'CodeMiniExtensions', 'installed');
  ok(JSON.stringify((ext || []).map((x) => x[0])) === '["codemini_win_prof_extensions"]', 'the profile\'s installed extensions are kept, the native window\'s are gone', ext && ext.map((x) => x[0]));
  const tr = await readStore(page, 'CodeMiniTrash', 'items');
  ok(JSON.stringify((tr || []).map((x) => x[1].db)) === '["CodeMiniDB_prof"]', 'the profile\'s Trash Bin items are kept, the native window\'s are gone', tr && tr.map((x) => x[1].db));
  ok(await page.evaluate(() => CodeMiniExtensions.store.list().length === 0 && window.recycleBin.length === 0), 'and the native window comes back with nothing installed and an empty Trash Bin');
  ok(errors.length === 0, 'no page errors', errors);
  await ctx.close(); await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('Crashed:', e); process.exit(2); });
