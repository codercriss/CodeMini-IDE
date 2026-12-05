// The Trash Bin's storage (UI/UX specs, feature 31) in a real browser with real IndexedDB: items are saved there and not in localStorage, survive a
// reload, big ones no longer hit the localStorage quota, the old localStorage list is imported once, the limits prune whole folders, the retention
// setting works, and clearing removes only one database's items. Monaco is stubbed; the app code that puts things in the bin is exercised through
// the same `window.recycleBin` array it uses.
const { chromium } = require('playwright');
const { openApp, sleep } = require('./lib/app-page');
let pass = 0, fail = 0;
const ok = (c, n, x) => { c ? (pass++, console.log('  PASS', n)) : (fail++, console.log('  FAIL', n, x !== undefined ? '-> ' + JSON.stringify(x) : '')); };

const rows = (page) => page.evaluate(async () => { await CodeMiniTrash.flush(); return new Promise((res) => { const r = indexedDB.open('CodeMiniTrash'); r.onsuccess = () => { const d = r.result; const q = d.transaction('items').objectStore('items').getAll(); q.onsuccess = () => { d.close(); res(q.result.map((x) => ({ k: x.k, db: x.db, seq: x.seq, id: x.item.id }))); }; }; }); });
const lsBin = (page) => page.evaluate(() => Object.keys(localStorage).filter((k) => /recycle_bin/.test(k)));
const lsBiggest = (page) => page.evaluate(() => Math.max(0, ...Object.keys(localStorage).map((k) => (localStorage.getItem(k) || '').length)));
const binIds = (page) => page.evaluate(() => [...window.recycleBin].map((x) => x.id));
const ready = (page) => page.evaluate(() => window.__bin ? 1 : 1).then(() => page.evaluate(async () => { await CodeMiniTrash.current().ready; return true; }));
const reload = async (page) => { await page.reload(); await sleep(3500); await ready(page); };
const DB = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('codemini_windows') || 'null') ? JSON.parse(localStorage.getItem('codemini_windows')).find((w) => w.id === (localStorage.getItem('codemini_active_window') || 'win_default')).db : 'CodeMiniDB');

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  let { ctx, page, errors } = await openApp(browser, { normal: true });
  await sleep(2500); await ready(page);

  console.log('\n[where it is kept]');
  ok(await page.evaluate(() => Array.isArray(window.recycleBin) && !!window.CodeMiniTrash && !!window.CodeMiniTrash.current()), 'the bin is an array backed by the trash store');
  const db = await DB(page);
  await page.evaluate(() => { const now = Date.now(); window.recycleBin.push({ id: 'f1', name: 'a.txt', type: 'file', parentId: 'root', content: 'hello', deletedAt: now }); window.recycleBin.push({ id: 'f2', name: 'b.txt', type: 'file', parentId: 'root', content: 'world', deletedAt: now }); });
  let r = await rows(page);
  ok(r.length === 2 && r.every((x) => x.db === db), 'two deleted items are saved in IndexedDB under this window\'s database', r);
  ok((await lsBin(page)).length === 0, 'and nothing of them is in localStorage', await lsBin(page));
  await reload(page);
  ok((await binIds(page)).join() === 'f1,f2', 'they are there after a reload, in the same order', await binIds(page));
  await page.evaluate(() => { window.recycleBin.splice(0, 1); });
  r = await rows(page);
  ok(r.length === 1 && r[0].id === 'f2', 'taking one out (restoring or deleting it) removes only that record', r);
  await page.evaluate(() => { window.recycleBin.length = 0; });
  ok((await rows(page)).length === 0, 'emptying the bin empties the database');

  console.log('\n[big items]');
  await page.evaluate(() => { const big = 'x'.repeat(4 * 1024 * 1024), now = Date.now(); for (let i = 1; i <= 3; i++) window.recycleBin.push({ id: 'big' + i, name: 'data' + i + '.ipynb', type: 'file', parentId: 'root', content: big, deletedAt: now + i }); });
  r = await rows(page);
  ok(r.length === 3, 'three 4 MB files (12 MB, well over what localStorage holds) are all kept', r.length);
  ok(await lsBiggest(page) < 256 * 1024, 'and no localStorage key is over 256 KB', await lsBiggest(page));
  await reload(page);
  ok((await binIds(page)).join() === 'big1,big2,big3', 'they survive a reload');
  ok(await page.evaluate(() => window.recycleBin[0].content.length === 4 * 1024 * 1024), 'with their full content');
  await page.evaluate(() => { window.recycleBin.length = 0; });
  await rows(page);

  console.log('\n[the old localStorage list]');
  await page.evaluate((d) => { const now = Date.now(); localStorage.setItem('codemini_recycle_bin_' + d, JSON.stringify([{ id: 'o1', name: 'old1.txt', type: 'file', parentId: 'root', content: 'one', deletedAt: now - 1000 }, { id: 'o2', name: 'old2.txt', type: 'file', parentId: 'root', content: 'two', deletedAt: now - 500 }])); }, db);
  await reload(page);
  ok((await binIds(page)).join() === 'o1,o2', 'a list saved by the first release is imported, in order', await binIds(page));
  ok((await lsBin(page)).length === 0, 'and the localStorage key is removed once it is safely saved', await lsBin(page));
  r = await rows(page);
  ok(r.map((x) => x.id).join() === 'o1,o2', 'and it is in IndexedDB');
  await reload(page);
  ok((await binIds(page)).join() === 'o1,o2', 'and still there after another reload (imported once, not twice)');
  await page.evaluate(() => { window.recycleBin.length = 0; });
  await rows(page);

  console.log('\n[the limits]');
  await page.evaluate(() => {
    const now = Date.now(), b = window.recycleBin;
    b.push({ id: 'dir', name: 'src', type: 'folder', parentId: 'root', content: '', deletedAt: now - 5000 });
    ['k1', 'k2', 'k3'].forEach((id) => b.push({ id, name: id + '.js', type: 'file', parentId: 'dir', content: 'c', deletedAt: now - 5000 }));
    for (let i = 0; i < 98; i++) b.push({ id: 'o' + i, name: 'f' + i, type: 'file', parentId: 'root', content: 'c', deletedAt: now - 1000 + i });
  });
  r = await rows(page);
  const left = r.map((x) => x.id);
  ok(r.length === 98 && !['dir', 'k1', 'k2', 'k3'].some((x) => left.includes(x)), '102 items is over 100: the oldest deleted folder goes with all its children, not just some of them', left.length);
  ok(await page.evaluate(() => window.recycleBin.length === 98), 'and the bin in memory matches the database');
  await page.evaluate(() => { window.recycleBin.length = 0; });
  await rows(page);
  await page.evaluate(() => { window.appSettings.trashRetentionDays = 1; const now = Date.now(); window.recycleBin.push({ id: 'ancient', name: 'old', type: 'file', parentId: 'root', content: 'c', deletedAt: now - 3 * 86400000 }); window.recycleBin.push({ id: 'recent', name: 'new', type: 'file', parentId: 'root', content: 'c', deletedAt: now - 3600000 }); });
  r = await rows(page);
  ok(r.map((x) => x.id).join() === 'recent', 'with "Keep Trash for 1 day", an item deleted 3 days ago is removed and one deleted an hour ago is kept', r);
  await page.evaluate(() => { window.appSettings.trashRetentionDays = 30; window.recycleBin.length = 0; });
  await rows(page);

  console.log('\n[the setting]');
  await page.evaluate(() => document.getElementById('settingsIconItem').click()); await sleep(1500);
  const row = await page.evaluate(() => { const i = document.querySelector('input[data-setting="trashRetentionDays"]'); return i ? { value: i.value, min: i.min, max: i.max, tab: !!i.closest('.settings-content-section') } : null; });
  ok(row && row.value === '30' && row.min === '1' && row.max === '365', 'Settings has Keep Trash for (days), default 30, 1 to 365', row);
  await page.evaluate(() => { const i = document.querySelector('input[data-setting="trashRetentionDays"]'); i.value = '7'; i.dispatchEvent(new Event('change', { bubbles: true })); i.dispatchEvent(new Event('input', { bubbles: true })); });
  await sleep(300);
  ok(await page.evaluate(() => window.appSettings.trashRetentionDays === 7 || window.appSettings.trashRetentionDays === '7'), 'changing it changes the setting', await page.evaluate(() => window.appSettings.trashRetentionDays));
  await reload(page);
  ok(await page.evaluate(() => Number(window.appSettings.trashRetentionDays) === 7), 'and it is remembered');
  await page.evaluate(() => { window.saveSetting('trashRetentionDays', 30); });

  console.log('\n[clearing]');
  await page.evaluate(() => { window.recycleBin.push({ id: 'mine', name: 'm', type: 'file', parentId: 'root', content: 'c', deletedAt: Date.now() }); });
  await rows(page);
  await page.evaluate(async () => { await new Promise((res) => { const r = indexedDB.open('CodeMiniTrash'); r.onsuccess = () => { const d = r.result; const tx = d.transaction('items', 'readwrite'); tx.objectStore('items').put({ k: 'Other|x|1', db: 'Other', seq: 1, item: { id: 'theirs' } }); tx.oncomplete = () => { d.close(); res(); }; }; }); });
  await page.evaluate((d) => CodeMiniTrash.clear(d), db);
  r = await rows(page);
  ok(r.map((x) => x.id).join() === 'theirs', 'clearing a database\'s Trash removes its items and leaves another profile\'s', r);
  await page.evaluate(() => CodeMiniTrash.clear('Other'));
  ok((await rows(page)).length === 0, 'and clearing that one empties it');

  console.log('\n[two windows]');
  const other = await page.evaluate(async () => { const h = window.CodeMiniTrash.open('ProfileDb'); await h.ready; h.bin.push({ id: 'p1', name: 'p', type: 'file', parentId: 'root', content: 'c', deletedAt: Date.now() }); await h.flush(); const mine = [...window.recycleBin].map((x) => x.id); return { mine, theirs: h.bin.map((x) => x.id) }; });
  ok(other.theirs.join() === 'p1' && !other.mine.includes('p1'), 'another database has its own bin, and its items do not appear in this one');
  await page.evaluate(() => CodeMiniTrash.clear('ProfileDb'));

  ok(errors.length === 0, 'no page errors', errors);
  await ctx.close();
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('Crashed:', e); process.exit(2); });
