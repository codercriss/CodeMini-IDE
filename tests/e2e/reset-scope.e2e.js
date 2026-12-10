// Both resets through the storage registry, in a real browser, with look-alike profile windows (win_1 and win_10) so "contains the id" would be caught:
//  - Reset of the profile window win_1 removes exactly its localStorage keys (every shape), its IndexedDB extension list and Trash items,
//    and nothing of win_10, the native window or the registry.
//  - Reset of the native window keeps both profile windows' keys, lists and Trash items, and removes the native ones (terminal state included).
const { chromium } = require('playwright');
const { openApp, sleep } = require('./lib/app-page');
let pass = 0, fail = 0;
const ok = (c, n, x) => { c ? (pass++, console.log('  PASS', n)) : (fail++, console.log('  FAIL', n, x !== undefined ? '-> ' + JSON.stringify(x) : '')); };
const W = (id) => ['codemini_' + id + '_fontSize', 'codemini_ui_state_' + id, 'codemini_session_' + id, 'codemini_recently_closed_' + id, 'codemini_search_store_' + id, 'codemini_vault_' + id, 'codemini_git_gh_tokenenc_' + id, 'codemini_git_gh_profile_' + id,
  'codemini_console_' + id + '_python', 'codemini-term-' + id + '-state-0', 'codemini_trust_records_' + id, 'codemini_member_since_' + id, 'codemini_timeline_height_' + id, 'codemini_activitylog_' + id, 'codemini_username_' + id, 'codemini_git_gc_last_' + id];
const D = (db) => ['codemini_git_branches_' + db, 'codemini_git_reflog_main_' + db, 'codemini_recycle_bin_' + db, 'codemini_quickopen_recent_' + db];
const P1 = [...W('win_1'), ...D('CodeMiniDB_p1'), ...D('CodeMiniDB_WS_5_win_1')];
const P10 = [...W('win_10'), ...D('CodeMiniDB_p10'), ...D('CodeMiniDB_WS_6_win_10')];
const NATIVE = ['codemini_fontSize', 'codemini_keybindings', 'codemini_snippets', 'codemini_diff_view', 'codemini_trust_records_main', 'codemini_git_gh_profile', ...W('win_default').filter((k) => !/_fontSize$/.test(k)), ...D('CodeMiniDB'), ...D('CodeMiniDB_WS_7')];
const REG = ['codemini_windows', 'codemini_active_window'];
// the app itself drops, migrates or rewrites these when it starts after a reset (the Git module drops a token it cannot open without the device key, and the
// Trash store imports and removes the old key), so they say nothing about what the reset did; the unit test covers them
const STARTUP = ['codemini_git_gh_tokenenc_win_default', 'codemini_git_gh_profile_win_default', 'codemini_recycle_bin_CodeMiniDB', 'codemini_recently_closed_win_default', 'codemini_member_since_win_default'];

const wins = (active) => ({ list: [{ id: 'win_default', name: '- Native Window -', db: 'CodeMiniDB', profile: false }, { id: 'win_1', name: 'P1', db: 'CodeMiniDB_p1', profile: true }, { id: 'win_10', name: 'P10', db: 'CodeMiniDB_p10', profile: true }], active });
async function seed(page, active) {
  const w = wins(active);
  await page.evaluate(([w, keys]) => { localStorage.setItem('codemini_windows', JSON.stringify(w.list)); localStorage.setItem('codemini_active_window', w.active); }, [w, []]);
  await page.reload(); await sleep(4000);
  await page.evaluate(async (all) => {
    all.forEach((k) => localStorage.setItem(k, 'v'));
    const item = (id) => ({ id, kind: 'pack', name: id, version: '1', enabled: true, installedAt: 1, updatedAt: 1, payload: { language: 'javascript', snippets: {} } });
    await new Promise((res) => { const r = indexedDB.open('CodeMiniExtensions'); r.onsuccess = () => { const d = r.result, tx = d.transaction('installed', 'readwrite'), st = tx.objectStore('installed'); ['codemini_win_1_extensions', 'codemini_win_10_extensions', 'codemini_extensions'].forEach((k) => st.put([item(k)], k)); tx.oncomplete = () => { d.close(); res(); }; }; });
    await new Promise((res) => { const r = indexedDB.open('CodeMiniTrash'); r.onsuccess = () => { const d = r.result, tx = d.transaction('items', 'readwrite'), st = tx.objectStore('items'); ['CodeMiniDB_p1', 'CodeMiniDB_p10', 'CodeMiniDB'].forEach((db) => st.put({ k: db + '|x|1', db, seq: 1, item: { id: 'x', name: 'x', type: 'file', parentId: 'root', content: 'c', deletedAt: Date.now() } })); tx.oncomplete = () => { d.close(); res(); }; }; });
  }, [...P1, ...P10, ...NATIVE]);
}
// keys still holding the value they were seeded with (the app re-creates some native keys, e.g. member_since, with its own value when it starts)
const lsKeys = (page) => page.evaluate(() => Object.keys(localStorage).filter((k) => localStorage.getItem(k) === 'v' || /^codemini_(windows|active_window)$/.test(k)));
const idbKeys = (page, db, store) => page.evaluate(([d, s]) => new Promise((res) => { const r = indexedDB.open(d); r.onsuccess = () => { const q = r.result.transaction(s).objectStore(s).getAllKeys(); q.onsuccess = () => { r.result.close(); res(q.result.map(String).sort()); }; }; }), [db, store]);
const doReset = async (page, tab) => {
  await page.evaluate(() => document.getElementById('settingsIconItem').click()); await sleep(1500);
  await page.evaluate(() => document.getElementById('btnFactoryReset').click()); await sleep(600);
  await Promise.all([page.waitForNavigation({ timeout: 40000 }).catch(() => null), page.evaluate(() => document.getElementById('genModalSubmit').click())]);
  await sleep(5000);
};
const gone = (keys, set) => set.filter((k) => keys.includes(k));
const kept = (keys, set) => set.filter((k) => !keys.includes(k));

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });

  console.log('\n[reset the profile window win_1]');
  let { ctx, page, errors } = await openApp(browser, { normal: true });
  await sleep(2500); await seed(page, 'win_1');
  ok(await page.evaluate(() => localStorage.getItem('codemini_active_window')) === 'win_1', 'the app is running as the profile window win_1');
  await doReset(page);
  let k = await lsKeys(page);
  ok(gone(k, P1).length === 0, 'every one of win_1\'s keys is gone (its window\'s, its database\'s and its workspace database\'s)', gone(k, P1));
  ok(kept(k, P10).length === 0, 'none of the look-alike window win_10\'s keys is touched', kept(k, P10));
  ok(kept(k, NATIVE.filter((x) => !STARTUP.includes(x))).length === 0, 'none of the native window\'s keys is touched', kept(k, NATIVE));
  ok(await page.evaluate(() => JSON.parse(localStorage.getItem('codemini_windows') || '[]').map((w) => w.id).sort().join()) === 'win_10,win_default', 'win_1 is removed from the window list; the others stay');
  let ext = await idbKeys(page, 'CodeMiniExtensions', 'installed');
  ok(!ext.includes('codemini_win_1_extensions') && ext.includes('codemini_win_10_extensions') && ext.includes('codemini_extensions'), 'its Extensions list is removed, win_10\'s and the native one stay', ext);
  let tr = await page.evaluate(() => new Promise((res) => { const r = indexedDB.open('CodeMiniTrash'); r.onsuccess = () => { const q = r.result.transaction('items').objectStore('items').getAll(); q.onsuccess = () => { r.result.close(); res(q.result.map((x) => x.db).sort()); }; }; }));
  ok(JSON.stringify(tr) === '["CodeMiniDB","CodeMiniDB_p10"]', 'its Trash Bin items are removed, the others stay', tr);
  ok(errors.length === 0, 'no page errors', errors);
  await ctx.close();

  console.log('\n[reset the native window]');
  ({ ctx, page, errors } = await openApp(browser, { normal: true }));
  await sleep(2500); await seed(page, 'win_default');
  await doReset(page);
  k = await lsKeys(page);
  ok(kept(k, [...P1, ...P10]).length === 0, 'both profile windows keep every key (win_1 and the look-alike win_10)', kept(k, [...P1, ...P10]));
  ok(gone(k, NATIVE).length === 0, 'the native window\'s keys are gone, its terminal state and shared settings included', gone(k, NATIVE));
  ok(REG.every((r) => k.includes(r)) && await page.evaluate(() => JSON.parse(localStorage.getItem('codemini_windows') || '[]').length === 3), 'the window registry is intact (three windows)');
  ext = await idbKeys(page, 'CodeMiniExtensions', 'installed');
  ok(ext.includes('codemini_win_1_extensions') && ext.includes('codemini_win_10_extensions') && !ext.includes('codemini_extensions'), 'the profiles\' Extensions lists stay, the native one is gone', ext);
  tr = await page.evaluate(() => new Promise((res) => { const r = indexedDB.open('CodeMiniTrash'); r.onsuccess = () => { const q = r.result.transaction('items').objectStore('items').getAll(); q.onsuccess = () => { r.result.close(); res(q.result.map((x) => x.db).sort()); }; }; }));
  ok(JSON.stringify(tr) === '["CodeMiniDB_p1","CodeMiniDB_p10"]', 'the profiles\' Trash Bin items stay, the native ones are gone', tr);
  ok(errors.length === 0, 'no page errors', errors);
  await ctx.close();

  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('Crashed:', e); process.exit(2); });
