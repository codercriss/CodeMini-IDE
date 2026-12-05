// Settings > Storage (UI/UX specs, feature 31) in a real browser: the tab, the rows drawn from real data, the two-step confirms that really delete (and
// really do not until confirmed), the device key state, the library cache, Protect storage, the phone layout and the premium packs. Monaco is stubbed.
const { chromium } = require('playwright');
const { openApp, sleep } = require('./lib/app-page');
let pass = 0, fail = 0;
const ok = (c, n, x) => { c ? (pass++, console.log('  PASS', n)) : (fail++, console.log('  FAIL', n, x !== undefined ? '-> ' + JSON.stringify(x) : '')); };
async function waitFor(fn, ms) { const t0 = Date.now(); while (Date.now() - t0 < (ms || 8000)) { if (await fn()) return true; await sleep(100); } return false; }

const rowText = (page, id) => page.evaluate((i) => { const r = document.querySelector('[data-st-row="' + i + '"]'); return r ? r.textContent : null; }, id);
const hasRow = (page, id) => page.evaluate((i) => !!document.querySelector('[data-st-row="' + i + '"]'), id);
const btn = (page, sel) => page.evaluate((s) => { const b = document.querySelector(s); if (!b) return false; b.click(); return true; }, sel);
const openStorage = async (page) => { await page.evaluate(() => window.openSettingsTab('storage')); await waitFor(() => hasRow(page, 'trash')); await sleep(300); };
const reshow = async (page) => { await page.evaluate(() => { document.querySelector('.settings-sidebar-item[data-tab="general"]').click(); }); await sleep(150); await openStorage(page); };

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  let { ctx, page, errors } = await openApp(browser, { normal: true });
  await sleep(2500);

  console.log('\n[the tab]');
  await page.evaluate(() => document.getElementById('settingsIconItem').click()); await sleep(1500);
  ok(await page.evaluate(() => [...document.querySelectorAll('.settings-sidebar-item')].map((x) => x.dataset.tab).join().includes('application,storage,security')), 'Storage sits right after Application, before Security');
  await openStorage(page);
  ok(await page.evaluate(() => document.getElementById('set-storage').classList.contains('active')), 'choosing it shows the Storage page');
  ok((await rowText(page, 'usage') || '').length > 0 && await hasRow(page, 'protection'), 'it shows usage and Protection');
  ok(await page.evaluate(() => !!document.querySelector('#storageManager .st-usage-line .st-usage-fill')), 'with the usage line');
  ok(await page.evaluate(() => [...document.querySelectorAll('#storageManager .settings-category-title')].map((h) => h.textContent).join('|').startsWith('Usage|')), 'under section headings');

  console.log('\n[the device key]');
  ok(/Missing/.test(await rowText(page, 'devicekey')), 'with no GitHub token ever saved, the device key reads Missing', await rowText(page, 'devicekey'));
  await page.evaluate(() => CodeMiniShield.device.seal('github-token:test', 'x'));
  await reshow(page);
  ok(/Present/.test(await rowText(page, 'devicekey')), 'once the device key exists it reads Present', await rowText(page, 'devicekey'));
  ok(await page.evaluate(() => !document.querySelector('[data-st-row="devicekey"] button') && !!document.querySelector('[data-st-row="devicekey"] .st-lock')), 'and it has no clear button, only a lock');
  ok(await page.evaluate(() => !document.querySelector('[data-st-row="vault"] button')), 'the vault row has no clear button either');

  console.log('\n[the Trash Bin, two steps]');
  await page.evaluate(() => { const n = Date.now(); window.recycleBin.push({ id: 't1', name: 'a', type: 'file', parentId: 'root', content: 'aaaa', deletedAt: n }); window.recycleBin.push({ id: 't2', name: 'b', type: 'file', parentId: 'root', content: 'bbbb', deletedAt: n }); });
  await reshow(page);
  ok(/2 items/.test(await rowText(page, 'trash')), 'the Trash row counts what is in it', await rowText(page, 'trash'));
  await btn(page, '[data-st-row="trash"] [data-st-action="empty-trash"]'); await sleep(200);
  ok(await page.evaluate(() => window.recycleBin.length === 2), 'the first press deletes nothing');
  ok(/Delete 2 items for good\?/.test(await rowText(page, 'trash')) && await page.evaluate(() => !!document.querySelector('[data-st-confirm="empty-trash"]') && !!document.querySelector('[data-st-cancel="empty-trash"]')), 'it asks, with Confirm and Cancel, in the row (no modal)');
  ok(await page.evaluate(() => !document.querySelector('#genericModal.active, #genericModal.show')), 'and no modal opened');
  await btn(page, '[data-st-cancel="empty-trash"]'); await sleep(500);
  ok(await page.evaluate(() => window.recycleBin.length === 2) && await page.evaluate(() => !!document.querySelector('[data-st-action="empty-trash"]')), 'Cancel leaves everything as it was and brings the button back');
  await btn(page, '[data-st-action="empty-trash"]'); await sleep(200); await btn(page, '[data-st-confirm="empty-trash"]'); await sleep(900);
  ok(await page.evaluate(() => window.recycleBin.length === 0), 'Confirm empties the Trash Bin');
  const left = await page.evaluate(async () => { await CodeMiniTrash.flush(); return new Promise((res) => { const r = indexedDB.open('CodeMiniTrash'); r.onsuccess = () => { const d = r.result; const q = d.transaction('items').objectStore('items').getAll(); q.onsuccess = () => { d.close(); res(q.result.length); }; }; }); });
  ok(left === 0, 'and from the database too', left);
  ok(/Empty\./.test(await rowText(page, 'trash') || '') && await page.evaluate(() => !document.querySelector('[data-st-action="empty-trash"]')), 'and the page now says it is empty, without the button');

  console.log('\n[history, recently closed, libraries]');
  await page.evaluate(() => { window.__cleared = 0; const h = window.CodeMiniHistory; const orig = h.clearAllHistory; h.clearAllHistory = function () { window.__cleared++; return orig.apply(this, arguments); }; });
  await btn(page, '[data-st-action="clear-history"]'); await sleep(200);
  ok(await page.evaluate(() => window.__cleared === 0), 'Clear history does nothing on the first press');
  await btn(page, '[data-st-confirm="clear-history"]'); await sleep(600);
  ok(await page.evaluate(() => window.__cleared === 1), 'and clears Local History once confirmed');
  await page.evaluate(() => { window.recentlyClosed.push({ id: 'c1', name: 'x.js' }); window.recentlyClosed.push({ id: 'c2', name: 'y.js' }); });
  await reshow(page);
  ok(/2 tabs/.test(await rowText(page, 'closed')), 'Recently closed counts the tabs', await rowText(page, 'closed'));
  await btn(page, '[data-st-action="clear-closed"]'); await sleep(150); await btn(page, '[data-st-confirm="clear-closed"]'); await sleep(500);
  ok(await page.evaluate(() => window.recentlyClosed.length === 0), 'and clears them when confirmed');
  await page.evaluate(async () => { const c = await caches.open('codemini-dynamic-e2e-test'); await c.put('/x', new Response('lib')); });
  await reshow(page);
  ok(await page.evaluate(() => !!document.querySelector('[data-st-action="clear-libraries"]')), 'with a library cache present there is a Clear library cache button');
  await btn(page, '[data-st-action="clear-libraries"]'); await sleep(150);
  ok(await page.evaluate(async () => (await caches.keys()).includes('codemini-dynamic-e2e-test')), 'which does nothing on the first press');
  await btn(page, '[data-st-confirm="clear-libraries"]'); await sleep(1200);
  ok(await page.evaluate(async () => !(await caches.keys()).some((k) => k.indexOf('codemini-dynamic-') === 0)), 'and removes the library caches once confirmed');
  await btn(page, '[data-st-action="manage-components"]'); await sleep(800);
  ok(await page.evaluate(() => document.getElementById('extensionsSidebar').classList.contains('open') && document.querySelector('.sb-tab[data-tab="components"]').classList.contains('active')), 'Manage components opens Extensions > Components');

  console.log('\n[the small storage]');
  await page.evaluate(() => { localStorage.setItem('codemini_mystery_key', '1'); localStorage.setItem('codemini_huge_thing', 'y'.repeat(300000)); });
  await openStorage(page); await reshow(page);
  ok(/codemini_mystery_key/.test(await rowText(page, 'kv-unknown') || ''), 'a codemini key no area claims is listed as not in the storage list', await rowText(page, 'kv-unknown'));
  ok(/codemini_huge_thing/.test(await rowText(page, 'kv-over') || ''), 'a key over 256 KB is called out');
  ok(/Small key-value storage/.test(await rowText(page, 'kv-total') || ''), 'with the total');
  await page.evaluate(() => { localStorage.removeItem('codemini_mystery_key'); localStorage.removeItem('codemini_huge_thing'); });

  console.log('\n[Protect storage]');
  const prot = await page.evaluate(async () => { try { return await navigator.storage.persisted(); } catch (e) { return null; } });
  if (prot === false) {
    await page.evaluate(() => { navigator.storage.persist = async () => true; });
    await reshow(page);
    ok(/Not protected/.test(await rowText(page, 'protection')) && await page.evaluate(() => !!document.querySelector('[data-st-action="protect"]')), 'when the browser has not protected storage, it says so and offers Protect storage');
    ok(!/Protect storage\?/.test(await rowText(page, 'protection')), 'and the action is a plain button, not a confirm');
  } else console.log('  (this browser reports storage as protected or does not say; the not-protected path is covered in the unit test)');

  console.log('\n[the premium packs]');
  for (const pack of ['codemini-premium', 'codemini-premium-light']) {
    await page.evaluate((p) => { document.documentElement.dataset.themePack = p; }, pack); await sleep(300);
    const r = await page.evaluate(() => { const l = document.querySelector('.st-usage-line'), f = document.querySelector('.st-usage-fill'); return [getComputedStyle(l).borderRadius, getComputedStyle(f).borderRadius, getComputedStyle(l).height]; });
    ok(r[0] === '0px' && r[1] === '0px' && r[2] === '2px', pack + ': the usage line is a flat 2px line', r);
  }
  await page.evaluate(() => { delete document.documentElement.dataset.themePack; });
  ok(errors.length === 0, 'no page errors (desktop)', errors);
  await ctx.close();

  console.log('\n[phone]');
  ({ ctx, page, errors } = await openApp(browser, { normal: true, phone: true }));
  await sleep(2500);
  await page.evaluate(() => document.getElementById('settingsIconItem').click()); await sleep(1500);
  ok(await page.evaluate(() => !!document.querySelector('.settings-tabs-bottom-mobile .settings-tab[data-tab="storage"]')), 'the phone tab bar has a Storage tab');
  await page.evaluate(() => document.querySelector('.settings-tabs-bottom-mobile .settings-tab[data-tab="storage"]').click());
  await waitFor(() => hasRow(page, 'trash')); await sleep(300);
  ok(await page.evaluate(() => document.getElementById('set-storage').classList.contains('active')), 'and it shows the page');
  ok(await page.evaluate(() => { const a = document.getElementById('settingsContentArea'); return a.scrollWidth <= a.clientWidth + 1; }), 'nothing overflows sideways on a phone');
  ok(await page.evaluate(() => [...document.querySelectorAll('#storageManager button')].every((b) => { const r = b.getBoundingClientRect(); return r.right <= window.innerWidth + 1; })), 'every button is inside the screen');
  ok(errors.length === 0, 'no page errors (phone)', errors);
  await ctx.close();

  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('Crashed:', e); process.exit(2); });
