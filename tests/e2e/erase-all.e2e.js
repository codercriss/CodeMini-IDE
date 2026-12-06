// Settings > Storage > Reset in a real browser (UI/UX specs, feature 31): "Reset this profile" opens the existing confirm window; "Erase everything in this
// browser" needs the exact word typed, deletes nothing until then, and when confirmed really removes the databases (the device key too), the caches, the
// windows and profiles and all of localStorage, then reloads into a clean app. A failing step is reported and the page is not reloaded.
const { chromium } = require('playwright');
const { openApp, sleep } = require('./lib/app-page');
let pass = 0, fail = 0;
const ok = (c, n, x) => { c ? (pass++, console.log('  PASS', n)) : (fail++, console.log('  FAIL', n, x !== undefined ? '-> ' + JSON.stringify(x) : '')); };
async function waitFor(fn, ms) { const t0 = Date.now(); while (Date.now() - t0 < (ms || 8000)) { if (await fn()) return true; await sleep(100); } return false; }
const dbNames = (page) => page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name).sort());
const has = (page, sel) => page.evaluate((s) => !!document.querySelector(s), sel);
const click = (page, sel) => page.evaluate((s) => { const b = document.querySelector(s); if (!b) return false; b.click(); return true; }, sel);
const type = (page, v) => page.evaluate((x) => { const i = document.querySelector('[data-st-typed="erase-all"]'); i.value = x; i.dispatchEvent(new Event('input', { bubbles: true })); return document.querySelector('[data-st-confirm="erase-all"]').disabled; }, v);
const openStorage = async (page) => { await page.evaluate(() => document.getElementById('settingsIconItem').click()); await sleep(1500); await page.evaluate(() => window.openSettingsTab('storage')); await waitFor(() => has(page, '[data-st-row="erase-all"]')); await sleep(300); };

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  let { ctx, page, errors } = await openApp(browser, { normal: true });
  await sleep(2500);
  // a profile window known to the app, then everything there is to erase
  await page.evaluate(() => { const w = JSON.parse(localStorage.getItem('codemini_windows') || '[{"id":"win_default","name":"- Native Window -","db":"CodeMiniDB","profile":false}]'); w.push({ id: 'win_prof', name: 'Profile', db: 'CodeMiniDB_prof', profile: true }); localStorage.setItem('codemini_windows', JSON.stringify(w)); });
  await page.reload(); await sleep(3500);
  await page.evaluate(async () => {
    const rec = await CodeMiniShield.device.seal('github-token:win_prof', 'tok'); localStorage.setItem('codemini_git_gh_tokenenc_win_prof', JSON.stringify(rec));
    localStorage.setItem('codemini_vault_win_default', '{"type":"codemini-vault"}'); localStorage.setItem('codemini_mystery', '1');
    CodeMiniExtensions.store.add({ id: 'pk', kind: 'pack', name: 'pk', version: '1', payload: { language: 'javascript', snippets: {} } }, true); await CodeMiniExtensions.flush();
    window.recycleBin.push({ id: 'd1', name: 'd', type: 'file', parentId: 'root', content: 'c', deletedAt: Date.now() }); await CodeMiniTrash.flush();
    await new Promise((res) => { const r = indexedDB.open('SomePageDb', 1); r.onupgradeneeded = () => r.result.createObjectStore('x'); r.onsuccess = () => { r.result.close(); res(); }; });
    const c = await caches.open('codemini-dynamic-e2e-erase'); await c.put('/x', new Response('lib'));
    window.__marker = 'old-page';
  });
  const before = await dbNames(page);
  ok(['codemini_shield', 'CodeMiniExtensions', 'CodeMiniTrash', 'CodeMiniHistory', 'SomePageDb'].every((n) => before.includes(n)), 'before: everything is there', before);

  console.log('\n[the Reset section]');
  await openStorage(page);
  ok(await has(page, '[data-st-row="reset-profile"]') && await has(page, '[data-st-row="erase-all"]'), 'Settings > Storage has Reset this profile and Erase everything in this browser');
  ok(await page.evaluate(() => [...document.querySelectorAll('#storageManager .settings-category-title')].map((h) => h.textContent).pop() === 'Reset'), 'in a Reset section at the end');
  ok(await page.evaluate(() => { const s = [...document.querySelectorAll('.settings-item-info strong')].map((x) => x.textContent); return s.includes('Reset this profile') && !s.includes('Factory Reset'); }), 'the Application row is renamed too (no "Factory Reset" left)');
  await click(page, '[data-st-action="reset-profile"]'); await sleep(600);
  const modal = await page.evaluate(() => { const m = document.getElementById('genericModal'); return { title: (document.getElementById('genModalLabel') || {}).textContent || '', shown: !!m && document.getElementById('genModalSubmit').getBoundingClientRect().width > 0 && /Wipe Native Data/.test(document.getElementById('genModalSubmit').textContent) }; });
  ok(/Reset this profile \(Native\)/.test(modal.title) && modal.shown, 'Reset this profile opens the existing confirm window', modal);
  await page.evaluate(() => { const c = document.getElementById('genModalCancel') || [...document.querySelectorAll('#genericModal button')].find((b) => /cancel/i.test(b.textContent)); if (c) c.click(); }); await sleep(300);
  ok((await dbNames(page)).includes('codemini_shield'), 'cancelling it deletes nothing');

  console.log('\n[the typed word]');
  await click(page, '[data-st-action="erase-all"]'); await sleep(200);
  ok(await has(page, '[data-st-typed="erase-all"]') && await has(page, '[data-st-confirm="erase-all"]'), 'the first press opens a field and a disabled Erase button, in the row');
  ok(await page.evaluate(() => document.querySelector('[data-st-confirm="erase-all"]').disabled), 'which starts disabled');
  const wrong = [];
  for (const w of ['erase', 'Erase', 'ERASE ', ' ERASE', 'ERAS', 'ERASEE']) wrong.push([w, await type(page, w)]);
  ok(wrong.every(([, d]) => d === true), 'near misses (lower case, a space, a letter short or over) keep it disabled', wrong);
  ok(await type(page, 'ERASE') === false, 'exactly ERASE enables it');
  await type(page, 'ERAS');
  await click(page, '[data-st-cancel="erase-all"]'); await sleep(300);
  ok(await has(page, '[data-st-action="erase-all"]') && !(await has(page, '[data-st-typed="erase-all"]')), 'Cancel closes the field and brings the first button back');
  ok((await dbNames(page)).includes('codemini_shield') && await page.evaluate(() => localStorage.getItem('codemini_mystery') === '1'), 'and nothing has been deleted');

  console.log('\n[erasing]');
  await click(page, '[data-st-action="erase-all"]'); await sleep(200); await type(page, 'ERASE');
  await Promise.all([page.waitForNavigation({ timeout: 40000 }).catch(() => null), click(page, '[data-st-confirm="erase-all"]')]);
  await sleep(5000);
  ok(await page.evaluate(() => window.__marker === undefined), 'it reloaded the page');
  const after = await dbNames(page);
  ok(!after.includes('codemini_shield'), 'the device key is gone', after);
  ok(!after.includes('SomePageDb') && !after.includes('CodeMiniDB_prof'), 'a page\'s database and the profile\'s database are gone', after);
  ok(await page.evaluate(() => localStorage.getItem('codemini_mystery') === null && localStorage.getItem('codemini_vault_win_default') === null && localStorage.getItem('codemini_git_gh_tokenenc_win_prof') === null), 'the vault record, the sealed token and every other key are gone');
  ok(await page.evaluate(() => { const w = JSON.parse(localStorage.getItem('codemini_windows') || '[]'); return !w.some((x) => x.id === 'win_prof'); }), 'the profile window is gone from the registry');
  ok(await page.evaluate(async () => !(await caches.keys()).includes('codemini-dynamic-e2e-erase')), 'the library caches are gone');
  ok(await page.evaluate(() => CodeMiniExtensions.store.list().length === 0 && window.recycleBin.length === 0), 'the app comes back with nothing installed and an empty Trash Bin');
  ok(await page.evaluate(() => !!document.querySelector('.top-menu') && !!window.CodeMiniStorageUI), 'and it starts up normally');
  ok(errors.length === 0, 'no page errors', errors);
  await ctx.close();

  console.log('\n[a step that fails]');
  ({ ctx, page, errors } = await openApp(browser, { normal: true }));
  await sleep(2500);
  await page.evaluate(() => { window.__marker = 'still-here'; Storage.prototype.clear = function () { throw new Error('boom'); }; });
  await openStorage(page);
  await click(page, '[data-st-action="erase-all"]'); await sleep(200); await type(page, 'ERASE'); await click(page, '[data-st-confirm="erase-all"]');
  await waitFor(() => page.evaluate(() => { const m = document.querySelector('[data-st-row="erase-all"] .st-error'); return !!m && m.textContent.length > 0; }), 15000);
  const msg = await page.evaluate(() => { const m = document.querySelector('[data-st-row="erase-all"] .st-error'); return m ? m.textContent : ''; });
  ok(/could not be removed/.test(msg) && /boom/.test(msg) && /Close other CodeMini tabs/.test(msg), 'the page says what failed and what to try', msg);
  ok(await page.evaluate(() => window.__marker === 'still-here'), 'and it does not reload over the problem');
  ok(await page.evaluate(() => !document.querySelector('[data-st-confirm="erase-all"]').disabled), 'and the button is usable again');
  await ctx.close();

  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('Crashed:', e); process.exit(2); });
