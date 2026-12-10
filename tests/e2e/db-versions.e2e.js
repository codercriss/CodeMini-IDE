// A database from a newer CodeMini, in a real browser (UI/UX specs, feature 31: "Schema versions"). Databases are really saved at higher versions (by a page
// that is not the app, as a later CodeMini would), then the app starts. It must: open them read-only at the version that is there (never upgrade or
// downgrade it), still show what is in them, refuse writes with a ReadOnlyError, say so in a notification and on the Storage page, and not quietly start
// keeping the extensions list in localStorage instead.
const { chromium } = require('playwright');
const { openApp, sleep } = require('./lib/app-page');
let pass = 0, fail = 0;
const ok = (c, n, x) => { c ? (pass++, console.log('  PASS', n)) : (fail++, console.log('  FAIL', n, x !== undefined ? '-> ' + JSON.stringify(x) : '')); };
const APP = 'http://localhost:8765';
async function waitFor(fn, ms) { const t0 = Date.now(); while (Date.now() - t0 < (ms || 8000)) { if (await fn()) return true; await sleep(100); } return false; }
const versions = (page) => page.evaluate(async () => Object.fromEntries((await indexedDB.databases()).map((d) => [d.name, d.version])));

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });

  console.log('\n[a normal start]');
  let { ctx, page, errors } = await openApp(browser, { normal: true });
  await sleep(2500);
  ok(await page.evaluate(() => CodeMiniDbVersions.isReady() && CodeMiniDbVersions.newer().length === 0), 'with every database at the version the app understands nothing is read-only');
  ok(await page.evaluate(() => { try { const t = db.transaction(['filesystem'], 'readwrite'); t.abort(); return true; } catch (e) { return false; } }), 'and the main database accepts writes');
  const v0 = await versions(page);
  ok(v0.CodeMiniDB === 4, 'the files database is at version 4', v0);

  console.log('\n[a newer database]');
  // as a later CodeMini would leave it: the same data, one version up, and a file only a newer version knows
  await page.goto(APP + '/manifest.json'); await sleep(500);                 // a page of the same origin that is not the app: no connection of the app is left open
  await page.evaluate(async () => {
    const bump = (name, to, seed) => new Promise((res, rej) => { const r = indexedDB.open(name, to); r.onupgradeneeded = () => { const d = r.result; if (seed && !d.objectStoreNames.contains(seed.store)) d.createObjectStore(seed.store, seed.opts); }; r.onsuccess = () => { const d = r.result; if (seed && seed.put) { const tx = d.transaction(seed.store, 'readwrite'); tx.objectStore(seed.store).put(seed.put, seed.key); tx.oncomplete = () => { d.close(); res(); }; } else { d.close(); res(); } }; r.onerror = () => rej(r.error); });
    await bump('CodeMiniDB', 9, { store: 'filesystem', opts: { keyPath: 'id' }, put: { id: 'from-the-future', parentId: 'root', name: 'future.txt', type: 'file', content: 'written by a newer CodeMini', timestamp: Date.now() } });
    await bump('CodeMiniExtensions', 3, { store: 'installed' });
  });
  const v1 = await page.evaluate(async () => Object.fromEntries((await indexedDB.databases()).map((d) => [d.name, d.version])));
  ok(v1.CodeMiniDB === 9 && v1.CodeMiniExtensions === 3, 'the databases are on disk at versions 9 and 3', v1);
  await page.goto(APP + '/index.html'); await sleep(5000);
  const st = await page.evaluate(() => ({ ready: CodeMiniDbVersions.isReady(), newer: CodeMiniDbVersions.newer().map((x) => x.name + ':' + x.found + '>' + x.understood).sort(), top: !!document.querySelector('.top-menu') }));
  ok(st.ready && st.newer.join() === 'CodeMiniDB:9>4,CodeMiniExtensions:3>1', 'the app found both, with the version on disk and the one it understands', st);
  ok(st.top, 'and it started normally');
  const v2 = await versions(page);
  ok(v2.CodeMiniDB === 9 && v2.CodeMiniExtensions === 3, 'neither database was upgraded or downgraded', v2);
  const read = await page.evaluate(() => new Promise((res) => { try { const r = db.transaction(['filesystem'], 'readonly').objectStore('filesystem').get('from-the-future'); r.onsuccess = () => res(r.result ? r.result.content : null); r.onerror = () => res('ERR'); } catch (e) { res('THREW ' + e.name); } }));
  ok(read === 'written by a newer CodeMini', 'what is in the newer database can still be read', read);
  const write = await page.evaluate(() => { try { db.transaction(['filesystem'], 'readwrite'); return 'allowed'; } catch (e) { return e.name + ': ' + e.message; } });
  ok(/^ReadOnlyError: .*newer CodeMini.*read-only/.test(write), 'a write is refused with a ReadOnlyError that says why', write);
  ok(await page.evaluate(async () => { const keys = await new Promise((res) => { const r = db.transaction(['filesystem'], 'readonly').objectStore('filesystem').getAllKeys(); r.onsuccess = () => res(r.result); }); return keys.includes('from-the-future'); }), 'and the data is intact afterwards');
  const notes = await page.evaluate(() => CodeMiniNotifications.list().filter((n) => /^db-newer-/.test(n.id)).map((n) => n.id).sort());
  ok(notes.join() === 'db-newer-CodeMiniDB,db-newer-CodeMiniExtensions', 'a notification for each says it is from a newer CodeMini', notes);
  ok(await page.evaluate(() => { const n = CodeMiniNotifications.list().find((x) => x.id === 'db-newer-CodeMiniDB'); return /version 9/.test(n.text || n.body || n.message || JSON.stringify(n)) && /read-only/.test(JSON.stringify(n)); }), 'and gives the versions and says read-only');

  console.log('\n[the extensions list does not move to localStorage]');
  await page.evaluate(async () => { try { CodeMiniExtensions.store.add({ id: 'pk', kind: 'pack', name: 'pk', version: '1', payload: { language: 'javascript', snippets: {} } }, true); } catch (e) { /* refused is fine */ } await CodeMiniExtensions.flush(); });
  await sleep(600);
  ok(await page.evaluate(() => Object.keys(localStorage).filter((k) => /extensions$/.test(k)).length === 0), 'saving an extension with a read-only database does not start keeping the list in localStorage');
  const extRows = await page.evaluate(() => new Promise((res) => { const r = indexedDB.open('CodeMiniExtensions'); r.onsuccess = () => { const d = r.result; const q = d.transaction('installed').objectStore('installed').getAllKeys(); q.onsuccess = () => { d.close(); res(q.result.length); }; }; }));
  ok(extRows === 0, 'and nothing was written into the newer database', extRows);

  console.log('\n[the Storage page says so]');
  await page.evaluate(() => document.getElementById('settingsIconItem').click()); await sleep(1500);
  await page.evaluate(() => window.openSettingsTab('storage')); await waitFor(() => page.evaluate(() => !!document.querySelector('[data-st-row="dbversions"]'))); await sleep(400);
  const row = await page.evaluate(() => { const r = document.querySelector('[data-st-row="dbversions"]'); return r ? r.textContent : null; });
  ok(row && /CodeMiniDB/.test(row) && /read-only/i.test(row), 'a row lists the databases that are read-only', row);
  ok(errors.every((e) => /ReadOnlyError|newer CodeMini|cb is not a function/.test(String(e && e.message || e))), 'the only page errors are the refused writes', errors);
  await ctx.close();

  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('Crashed:', e); process.exit(2); });
