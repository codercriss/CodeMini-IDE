// Settings > Storage > YOUR WORK in a real browser (UI/UX specs, feature 31): real workspaces in real IndexedDB databases, measured on request, exported as a
// real ZIP (inspected with unzip), and deleted the way the workspace switcher deletes them, including one that is open and one that has a locked file.
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openApp, sleep } = require('./lib/app-page');
let pass = 0, fail = 0;
const ok = (c, n, x) => { c ? (pass++, console.log('  PASS', n)) : (fail++, console.log('  FAIL', n, x !== undefined ? '-> ' + JSON.stringify(x) : '')); };
async function waitFor(fn, ms) { const t0 = Date.now(); while (Date.now() - t0 < (ms || 8000)) { if (await fn()) return true; await sleep(100); } return false; }
const rowText = (page, id) => page.evaluate((i) => { const r = document.querySelector('[data-st-row="' + i + '"]'); return r ? r.textContent : null; }, id);
const hasRow = (page, id) => page.evaluate((i) => !!document.querySelector('[data-st-row="' + i + '"]'), id);
const click = (page, sel) => page.evaluate((s) => { const b = document.querySelector(s); if (!b) return false; b.click(); return true; }, sel);
const dbNames = (page) => page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name));
const reshow = async (page) => { await page.evaluate(() => document.querySelector('.settings-sidebar-item[data-tab="general"]').click()); await sleep(150); await page.evaluate(() => window.openSettingsTab('storage')); await waitFor(() => hasRow(page, 'work-measure')); await sleep(400); };

async function seedWorkspace(page, ws, files) {
  await page.evaluate(async ([ws, files]) => {
    const V = window.CODEMINI_DB_VERSION || 4;
    const open = (name) => new Promise((res, rej) => { const r = indexedDB.open(name, V); r.onupgradeneeded = (e) => window.ensureCodeMiniSchema(e.target.result); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const put = (d, recs) => new Promise((res) => { const tx = d.transaction('filesystem', 'readwrite'); recs.forEach((x) => tx.objectStore('filesystem').put(x)); tx.oncomplete = () => { d.close(); res(); }; });
    await put(await open(ws.db), files);
    await put(await open(cellActiveWindow.db), [{ id: ws.id, parentId: 'workspace-root', name: ws.name, type: 'workspace', db: ws.db, isLocked: false, timestamp: Date.now() }]);
  }, [ws, files]);
}
// The ZIP library is fetched from a CDN the first time it is needed. This test serves a local copy for that one URL, so it needs no internet; when no local
// copy can be found the ZIP checks are skipped (and said to be), not failed.
const JSZIP_URL = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
const JSZIP_LOCAL = ['/opt/npm-tools/node_modules/jszip/dist/jszip.min.js', path.join(process.env.NODE_PATH || '', 'jszip/dist/jszip.min.js'), path.join(__dirname, '../../node_modules/jszip/dist/jszip.min.js')].find((f) => { try { return fs.existsSync(f); } catch (e) { return false; } });
// (the shared harness already stubs this address on the page, and a page route beats a context route, so this one is registered on the page, later)
const serveZipLib = (page) => (JSZIP_LOCAL ? page.route(JSZIP_URL, (route) => route.fulfill({ status: 200, contentType: 'application/javascript', body: fs.readFileSync(JSZIP_LOCAL, 'utf8') })) : null);

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const ctxOpts = {};
  let { ctx, page, errors } = await openApp(browser, { normal: true });
  await serveZipLib(page); await sleep(2500);
  const T = await page.evaluate(() => Date.now());
  await seedWorkspace(page, { id: 'ws-shop', name: 'Shop', db: 'CodeMiniDB_WS_e2e1' }, [
    { id: 'f-src', parentId: 'ws-shop', name: 'src', type: 'folder', timestamp: T - 9 * 86400000 },
    { id: 'f-main', parentId: 'f-src', name: 'main.js', type: 'file', content: 'console.log(1)', timestamp: T - 3 * 86400000 },
    { id: 'f-read', parentId: 'ws-shop', name: 'README.md', type: 'file', content: '# Shop', timestamp: T - 5 * 86400000 },
    { id: 'f-logo', parentId: 'root', name: 'logo.png', type: 'file', encoding: 'base64', content: 'aGVsbG8=', timestamp: T - 6 * 86400000 },
    { id: 'f-secret', parentId: 'ws-shop', name: 'secret.txt', type: 'file', content: 'ENCRYPTED', isLocked: true, timestamp: T - 7 * 86400000 }]);
  await seedWorkspace(page, { id: 'ws-blog', name: 'Blog', db: 'CodeMiniDB_WS_e2e2' }, [{ id: 'b1', parentId: 'ws-blog', name: 'post.md', type: 'file', content: 'hello world', timestamp: T }]);
  await page.evaluate(async () => { const V = window.CODEMINI_DB_VERSION || 4; await new Promise((res) => { const r = indexedDB.open(cellActiveWindow.db, V); r.onsuccess = () => { const d = r.result, tx = d.transaction('filesystem', 'readwrite'); tx.objectStore('filesystem').put({ id: 'r-notes', parentId: 'root', name: 'notes.txt', type: 'file', content: 'my notes', timestamp: Date.now() }); tx.oncomplete = () => { d.close(); res(); }; }; }); loadFilesFromDB(); });
  await waitFor(() => page.evaluate(() => (window.workspacesList || []).length === 2));
  ok(await page.evaluate(() => (window.workspacesList || []).map((w) => w.name).sort().join()) === 'Blog,Shop', 'two workspaces exist in this window');

  console.log('\n[the section]');
  await page.evaluate(() => document.getElementById('settingsIconItem').click()); await sleep(1500);
  await page.evaluate(() => window.openSettingsTab('storage')); await waitFor(() => hasRow(page, 'work-measure')); await sleep(400);
  ok(await page.evaluate(() => [...document.querySelectorAll('#storageManager .settings-category-title')].map((h) => h.textContent).slice(0, 2).join('|')) === 'Usage|Your work', 'YOUR WORK follows Usage');
  ok(await hasRow(page, 'work-root') && await hasRow(page, 'work-ws-shop') && await hasRow(page, 'work-ws-blog'), 'it lists the window\'s own files and each workspace');
  ok(/Not measured yet/.test(await rowText(page, 'work-ws-shop')), 'nothing is measured until you ask');
  ok(await page.evaluate(() => !document.querySelector('[data-st-row="work-root"] [data-st-action="delete-work"]') && !!document.querySelector('[data-st-row="work-ws-shop"] [data-st-action="delete-work"]')), 'the window\'s own files have no Delete; a workspace does');

  console.log('\n[measuring]');
  await click(page, '[data-st-action="measure-work"]'); await waitFor(async () => /files?,/.test(await rowText(page, 'work-ws-shop') || '')); await sleep(300);
  const shop = await rowText(page, 'work-ws-shop');
  ok(/4 files/.test(shop) && /last changed 3 days ago/.test(shop), 'Shop: 4 files (the locked one counted), last changed 3 days ago', shop);
  ok(/1 locked file is left out of an export/.test(shop), 'and it says a locked file is left out of an export', shop);
  ok(/1 file,/.test(await rowText(page, 'work-ws-blog') || '') && /11 B/.test(await rowText(page, 'work-ws-blog') || ''), 'Blog: 1 file, 11 B', await rowText(page, 'work-ws-blog'));
  ok(/^Files in this window \(open now\)1 file, 8 B/.test(await rowText(page, 'work-root') || ''), 'the window\'s own files are just notes.txt (1 file, 8 B): the two workspace records are not counted as files', await rowText(page, 'work-root'));
  ok(await page.evaluate(() => document.querySelector('[data-st-action="measure-work"]').textContent) === 'Measure again', 'and the button now says Measure again');

  console.log('\n[exporting]');
  if (!JSZIP_LOCAL) console.log('  (skipped: no local copy of JSZip to serve for the CDN address, so the ZIP checks cannot run here)'); else {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmwork-'));
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), click(page, '[data-st-row="work-ws-shop"] [data-st-action="export-work"]')]);
  const zipPath = path.join(dir, dl.suggestedFilename()); await dl.saveAs(zipPath);
  ok(/^Shop-\d{4}-\d{2}-\d{2}\.zip$/.test(dl.suggestedFilename()), 'the download is named after the workspace and the date', dl.suggestedFilename());
  const list = execSync('unzip -Z1 ' + JSON.stringify(zipPath)).toString().trim().split('\n').sort();
  ok(JSON.stringify(list) === JSON.stringify(['README.md', 'logo.png', 'src/', 'src/main.js']), 'the ZIP has the folder tree, files at the top whether their parent is root or the workspace, and no locked file', list);
  ok(execSync('unzip -p ' + JSON.stringify(zipPath) + ' src/main.js').toString() === 'console.log(1)', 'with the real file content');
  ok(execSync('unzip -p ' + JSON.stringify(zipPath) + ' logo.png').toString() === 'hello', 'and a base64 file decoded into real bytes');
  await sleep(500);
  ok(/Exported 3 files; 1 locked file left out/.test(await rowText(page, 'work-ws-shop') || ''), 'the row says what was exported', await rowText(page, 'work-ws-shop'));
  const [dl2] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), click(page, '[data-st-row="work-root"] [data-st-action="export-work"]')]);
  const zip2 = path.join(dir, dl2.suggestedFilename()); await dl2.saveAs(zip2);
  const list2 = execSync('unzip -Z1 ' + JSON.stringify(zip2)).toString().trim().split('\n').sort();
  ok(JSON.stringify(list2) === JSON.stringify(['notes.txt']), 'the window\'s own ZIP has its files and not the workspace records', list2);
  }

  console.log('\n[deleting]');
  await click(page, '[data-st-row="work-ws-blog"] [data-st-action="delete-work"]'); await sleep(250);
  ok((await dbNames(page)).includes('CodeMiniDB_WS_e2e2') && await page.evaluate(() => (window.workspacesList || []).some((w) => w.name === 'Blog')), 'the first press deletes nothing');
  ok(/Delete "Blog" and its 1 file for good\?/.test(await rowText(page, 'work-ws-blog')) && /Export it first/.test(await rowText(page, 'work-ws-blog')), 'it asks, naming the workspace and its files, and suggests exporting first', await rowText(page, 'work-ws-blog'));
  await click(page, '[data-st-cancel="delete-work"]'); await sleep(500);
  ok(await hasRow(page, 'work-ws-blog') && (await dbNames(page)).includes('CodeMiniDB_WS_e2e2'), 'Cancel leaves it');
  await click(page, '[data-st-row="work-ws-blog"] [data-st-action="delete-work"]'); await sleep(250); await click(page, '[data-st-confirm="delete-work"]');
  await waitFor(async () => !(await dbNames(page)).includes('CodeMiniDB_WS_e2e2'), 10000); await sleep(1200);
  ok(!(await dbNames(page)).includes('CodeMiniDB_WS_e2e2'), 'Confirm deletes the workspace\'s database');
  ok(await page.evaluate(() => !(window.workspacesList || []).some((w) => w.name === 'Blog')), 'and its record in the window');
  ok(!(await hasRow(page, 'work-ws-blog')), 'and its row is gone');
  ok(await hasRow(page, 'work-ws-shop'), 'the other workspace is untouched');

  // delete the workspace that is open
  await page.evaluate(() => { const ws = window.workspacesList.find((w) => w.name === 'Shop'); initDatabase(ws.db, () => { folderStack = [ws]; loadFilesFromDB(); }); });
  await sleep(1500); await reshow(page);
  ok(/open now/.test(await rowText(page, 'work-ws-shop') || ''), 'the open workspace is marked');
  await click(page, '[data-st-row="work-ws-shop"] [data-st-action="delete-work"]'); await sleep(250); await click(page, '[data-st-confirm="delete-work"]');
  await waitFor(async () => !(await dbNames(page)).includes('CodeMiniDB_WS_e2e1'), 12000); await sleep(1500);
  ok(!(await dbNames(page)).includes('CodeMiniDB_WS_e2e1'), 'an open workspace is left first, then its database is deleted');
  ok(await page.evaluate(() => folderStack.length === 1 && folderStack[0].id === 'root'), 'and the window is back at its own files');
  // Loading the real JSZip 3.10.1 through the app's own loadJSZip() raises one uncaught "cb is not a function" from inside the library in headless Chromium (it
  // happens with no Storage code involved, and the ZIP still comes out right, as checked above). Only that exact message is let through.
  const real = errors.filter((e) => !/^cb is not a function$/.test(String(e && e.message || e)));
  ok(real.length === 0, 'no page errors (desktop), apart from the known JSZip load message', real);
  await ctx.close();

  console.log('\n[phone]');
  ({ ctx, page, errors } = await openApp(browser, { normal: true, phone: true }));
  await sleep(2500);
  await seedWorkspace(page, { id: 'ws-p', name: 'A workspace with a rather long name to check wrapping', db: 'CodeMiniDB_WS_e2e3' }, [{ id: 'p1', parentId: 'ws-p', name: 'a.txt', type: 'file', content: 'x', timestamp: Date.now() }]);
  await page.evaluate(() => loadFilesFromDB()); await waitFor(() => page.evaluate(() => (window.workspacesList || []).length === 1));
  await page.evaluate(() => document.getElementById('settingsIconItem').click()); await sleep(1500);
  await page.evaluate(() => window.openSettingsTab('storage')); await waitFor(() => hasRow(page, 'work-measure')); await sleep(400);
  ok(await page.evaluate(() => { const a = document.getElementById('settingsContentArea'); return a.scrollWidth <= a.clientWidth + 1; }), 'nothing overflows sideways on a phone');
  ok(await page.evaluate(() => [...document.querySelectorAll('[data-st-row^="work-"] button')].every((b) => b.getBoundingClientRect().right <= window.innerWidth + 1)), 'every button is inside the screen');
  ok(errors.length === 0, 'no page errors (phone)', errors);
  await ctx.close();

  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('Crashed:', e); process.exit(2); });
