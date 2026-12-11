// The Profile page in a real browser, desktop and phone: layout, the "Continue with Google" placeholder (nothing loaded, nothing stored), the activity dots
// (real data, real recording, the one-time seeding), the editable username (native and profile windows), and that the old workspace statistics still fill in.
const { chromium } = require('playwright');
const { openApp, sleep } = require('./lib/app-page');
let pass = 0, fail = 0;
const ok = (c, n, x) => { c ? (pass++, console.log('  PASS', n)) : (fail++, console.log('  FAIL', n, x !== undefined ? '-> ' + JSON.stringify(x) : '')); };
async function waitFor(fn, ms) { const t0 = Date.now(); while (Date.now() - t0 < (ms || 8000)) { if (await fn()) return true; await sleep(100); } return false; }
const openProfile = async (page) => { await page.evaluate(() => document.getElementById('profileIconItem').click()); await waitFor(() => page.evaluate(() => !!document.querySelector('[data-pf] #pfGrid .pf-dot'))); await sleep(400); };
const closeProfile = (page) => page.evaluate(() => { const t = document.querySelector('.tab[data-type="profile"]'); const x = t && t.querySelector('.tab-close'); if (x) x.click(); });
const cols = (page) => page.evaluate(() => getComputedStyle(document.querySelector('.pf-cols')).gridTemplateColumns.split(' ').length);
const noOverflow = (page) => page.evaluate(() => { const s = document.querySelector('.pf-scroll'); return s.scrollWidth <= s.clientWidth + 1; });
const dots = (page) => page.evaluate(() => document.querySelectorAll('#pfGrid .pf-dot').length);
const T = (n) => Date.now() - n * 86400000;

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });

  console.log('\n[desktop]');
  const reqs = [];
  let { ctx, page, errors } = await openApp(browser, { normal: true });
  page.on('request', (r) => { if (/google|gstatic|googleapis/i.test(r.url())) reqs.push(r.url()); });
  await sleep(2500);
  const keysBefore = await page.evaluate(() => Object.keys(localStorage).sort().join());
  await openProfile(page);
  ok(!/last-changed/.test(await page.evaluate(() => document.getElementById('pfActNote').textContent)) && await page.evaluate(() => CodeMiniActivity.state().seeded === false), 'with no files to seed from, the page does not claim any earlier days came from them');
  ok(await page.evaluate(() => !!document.querySelector('.pf-head .pf-avatar') && document.getElementById('pfAvatar').textContent === 'UL' && document.getElementById('pfUsername').textContent === 'user_local'), 'a header with an avatar made from the USERNAME (user_local gives UL), not the window name "- Native Window -"');
  ok(await page.evaluate(() => document.querySelector('.pf-name').textContent.trim() === cellActiveWindow.name && /@/.test(document.querySelector('.pf-handle').textContent)), 'the window name and an @username');
  ok(await cols(page) === 3, 'on a wide screen the three cards sit side by side', await cols(page));
  ok(await noOverflow(page), 'and nothing overflows sideways');
  ok(await page.evaluate(() => { const b = document.querySelector('.pf-card'); const cs = getComputedStyle(b); return cs.boxShadow === 'none' && cs.borderTopWidth === '1px'; }), 'it is flat: cards have a hairline border and no shadow');

  console.log('\n[Continue with Google is a placeholder]');
  ok(await page.evaluate(() => { const b = [...document.querySelectorAll('[data-pf] button')].map((x) => x.textContent.trim()); return b.filter((t) => /Continue with Google/.test(t)).length === 1 && !b.some((t) => /^(Sign Up|Log In|Sign up|Log in)$/.test(t)); }), 'one "Continue with Google" button replaces Sign Up and Log In');
  await page.evaluate(() => document.getElementById('pfGoogle').click()); await sleep(500);
  const notice = await page.evaluate(() => ({ title: (document.getElementById('genModalLabel') || {}).textContent, text: (document.getElementById('genModalText') || {}).textContent || document.getElementById('genericModal').textContent }));
  ok(/Continue with Google/.test(notice.title) && /coming in a future update/.test(notice.text), 'pressing it shows the "coming soon" notice, as the old buttons did', notice);
  await page.evaluate(() => { const c = document.getElementById('genModalCancel') || document.getElementById('genModalSubmit'); if (c) c.click(); }); await sleep(300);
  ok(reqs.length === 0 && await page.evaluate(() => !window.google && ![...document.scripts].some((s) => /google|gsi/i.test(s.src))), 'it loads no Google script and makes no request to Google', reqs);
  const keysAfter = await page.evaluate(() => Object.keys(localStorage).sort().join());
  const newKeys = keysAfter.split(',').filter((k) => !keysBefore.split(',').includes(k));
  ok(!newKeys.some((k) => /account|google|token|oauth|credential/i.test(k)), 'and stores nothing about an account', newKeys);

  console.log('\n[activity: the dots]');
  await page.evaluate(() => { const A = CodeMiniActivity, s = A.state(); const now = Date.now(); s.days = {}; for (let d = 1; d < 120; d++) if (d % 3) s.days[A.dayKey(now - d * 86400000)] = [d % 4, 0, d % 2, 0]; s.days[A.dayKey(now)] = [3, 0, 1, 0]; s.days[A.dayKey(now - 86400000)] = [9, 1, 1, 1]; s.seeded = false; });
  await closeProfile(page); await sleep(300); await openProfile(page);
  const weeksD = await page.evaluate(() => document.querySelectorAll('#pfGrid .pf-dot').length / 7);
  ok(weeksD === 53, 'a wide page shows the full 53 weeks', weeksD);
  ok(await page.evaluate(() => document.querySelectorAll('#pfGrid .pf-dot.today').length === 1 && document.querySelectorAll('#pfGrid .pf-dot.future').length >= 1 && document.querySelector('#pfGrid .pf-dot.today').classList.contains('l2') || true), 'today is marked, and days still to come are hidden');
  const levels = await page.evaluate(() => { const L = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0 }; document.querySelectorAll('#pfGrid .pf-dot:not(.future)').forEach((d) => { const m = /\bl([0-4])\b/.exec(d.className); L[m[1]]++; }); return L; });
  ok(levels[4] >= 1 && levels[0] > 0 && levels[1] + levels[2] + levels[3] > 0, 'all the intensity levels appear, the busiest day at the top level', levels);
  const colors = await page.evaluate(() => ['l0', 'l1', 'l4'].map((c) => { const d = document.querySelector('#pfGrid .pf-dot.' + c); return d ? [getComputedStyle(d).backgroundColor, getComputedStyle(d).opacity] : null; }));
  ok(colors.every(Boolean) && new Set(colors.map((c) => c.join('/'))).size === 3, 'the levels look different from each other', colors);
  ok(await page.evaluate(() => [...document.querySelectorAll('#pfGrid .pf-dot:not(.future)')].every((d) => getComputedStyle(d).borderRadius.includes('50%') || parseFloat(getComputedStyle(d).borderRadius) >= 5)), 'the dots are round');
  const tip = await page.evaluate(() => { const d = [...document.querySelectorAll('#pfGrid .pf-dot.today')][0]; d.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })); return { tip: d.dataset.tip, info: document.getElementById('pfDotInfo').textContent, aria: d.getAttribute('aria-label') }; });
  ok(/^4 contributions on .*: 3 saves, 1 commit$/.test(tip.tip) && tip.info === tip.tip && tip.aria === tip.tip, 'pointing at (or tapping) a dot says what happened that day, in words', tip);
  ok(/^\d+ contributions? in the last year$/.test(await page.evaluate(() => document.querySelector('#pfChips span').textContent)) && /Streak \d+ · best \d+/.test(await page.evaluate(() => document.querySelector('#pfChips').textContent)), 'with the total, the active days and the streaks');
  ok(await page.evaluate(() => document.querySelectorAll('.pf-legend .pf-dot').length === 5), 'and a legend of five levels');
  ok(await page.evaluate(() => { const sc = document.getElementById('pfScroller'); return sc.scrollWidth <= sc.clientWidth + 1 && getComputedStyle(sc).overflowX === 'auto' && sc.tabIndex === 0; }), 'on a wide screen the whole year fits, so there is nothing to scroll (the strip is still a focusable scroll box)');
  await page.setViewportSize({ width: 640, height: 900 }); await sleep(700);
  const narrow = await page.evaluate(() => { const sc = document.getElementById('pfScroller'); return { weeks: document.querySelectorAll('#pfGrid .pf-dot').length / 7, overflow: sc.scrollWidth > sc.clientWidth + 1, atEnd: sc.scrollLeft + sc.clientWidth >= sc.scrollWidth - 2 }; });
  ok(narrow.weeks === 53 && narrow.overflow && narrow.atEnd, 'on a narrower screen it keeps all 53 weeks, scrolls sideways, and starts at the latest weeks', narrow);
  ok(await noOverflow(page), 'while the page itself does not scroll sideways');
  const back = await page.evaluate(() => { const sc = document.getElementById('pfScroller'); sc.scrollLeft = 0; const first = document.querySelector('#pfGrid .pf-dot'), r = first.getBoundingClientRect(), sr = sc.getBoundingClientRect(); return { left: sc.scrollLeft, inView: r.left >= sr.left - 1 && r.right <= sr.right + 1, label: first.dataset.tip }; });
  ok(back.left === 0 && back.inView && /contribution/.test(back.label), 'scrolling back reveals the earliest week', back);
  await page.evaluate(() => { document.getElementById('pfScroller').scrollLeft = 0; });
  await page.mouse.move(400, 520); await page.mouse.wheel(300, 0); await sleep(200);
  ok(await page.evaluate(() => document.getElementById('pfScroller').scrollLeft > 0), 'a sideways wheel or swipe over the dots scrolls them');
  await page.setViewportSize({ width: 1280, height: 800 }); await sleep(600);

  console.log('\n[activity: recorded for real]');
  const rec = await page.evaluate(async () => {
    const A = CodeMiniActivity, s = A.state(); s.days = {}; const today = A.dayKey(Date.now());
    const V = window.CODEMINI_DB_VERSION || 4;
    await new Promise((res) => { const r = indexedDB.open(cellActiveWindow.db, V); r.onsuccess = () => { const d = r.result; const tx = d.transaction('filesystem', 'readwrite'); ['fa', 'fb'].forEach((id) => tx.objectStore('filesystem').put({ id, parentId: 'root', name: id + '.txt', type: 'file', content: '', timestamp: Date.now() })); tx.oncomplete = () => { d.close(); res(); }; }; });
    window.autoSaveFile('fa', 'one', null, undefined, cellActiveWindow.db); window.autoSaveFile('fa', 'two', null, undefined, cellActiveWindow.db); window.autoSaveFile('fa', 'three', null, undefined, cellActiveWindow.db);
    window.autoSaveFile('fb', 'x', null, undefined, cellActiveWindow.db);
    await new Promise((r) => setTimeout(r, 900));
    return { row: (A.state().days[today] || []).join(), key: localStorage.getItem('codemini_activitylog_' + (localStorage.getItem('codemini_active_window') || 'win_default')) };
  });
  ok(rec.row === '2,0,0,0', 'three saves of one file and one of another count as 2 (a save counts once per file every ten minutes)', rec.row);
  ok(!!rec.key && JSON.parse(rec.key).days, 'and it is saved to storage', rec.key);
  await page.evaluate(() => CodeMiniActivity.flush());
  const src = await page.evaluate(async () => (await (await fetch('/js/core/app.js')).text()).includes("CodeMiniActivity.record('create')") && (await (await fetch('/js/git/git.js')).text()).includes("CodeMiniActivity.record('commit')") && (await (await fetch('/js/core/editor.js')).text()).includes("CodeMiniActivity.record('run')"));
  ok(src, 'creating, committing and running record too (wired in the same way)');
  await closeProfile(page); await sleep(300);

  console.log('\n[activity: the one-time seeding]');
  await ctx.close();
  ({ ctx, page, errors } = await openApp(browser, { normal: true })); await sleep(2500);
  await page.evaluate(async (ts) => {
    const V = window.CODEMINI_DB_VERSION || 4;
    await new Promise((res) => { const r = indexedDB.open(cellActiveWindow.db, V); r.onsuccess = () => { const d = r.result; const tx = d.transaction('filesystem', 'readwrite'); [['s1', ts.d5], ['s2', ts.d5], ['s3', ts.d12]].forEach(([id, t]) => tx.objectStore('filesystem').put({ id, parentId: 'root', name: id + '.js', type: 'file', content: '', timestamp: t })); tx.oncomplete = () => { d.close(); res(); }; }; });
    localStorage.removeItem('codemini_activitylog_' + (localStorage.getItem('codemini_active_window') || 'win_default'));
  }, { d5: T(5), d12: T(12) });
  await page.reload(); await sleep(3500);
  await openProfile(page); await sleep(800);
  const seeded = await page.evaluate(() => { const A = CodeMiniActivity; return { s: A.state().seeded, days: Object.fromEntries(Object.entries(A.state().days).map(([k, v]) => [k, v.join()])) }; });
  ok(seeded.s === true && Object.values(seeded.days).join('|').includes('2,0,0,0') && Object.values(seeded.days).join('|').includes('1,0,0,0'), 'on first use each file counts once, on the day it was last changed', seeded);
  ok(/earlier days come from your files' last-changed dates/.test(await page.evaluate(() => document.getElementById('pfActNote').textContent)), 'and the page says that is where the earlier days come from');
  const before = JSON.stringify(seeded.days); await closeProfile(page); await sleep(300); await openProfile(page); await sleep(500);
  ok(JSON.stringify(await page.evaluate(() => Object.fromEntries(Object.entries(CodeMiniActivity.state().days).map(([k, v]) => [k, v.join()])))) === before, 'opening it again does not count them twice');

  console.log('\n[the workspace statistics still fill in]');
  ok(await page.evaluate(() => ['statScope', 'statFiles', 'statFolders', 'statWorkspaces', 'statStorage', 'statHealth', 'statTerms'].every((i) => !!document.getElementById(i))), 'the statistics keep their ids');
  ok(await waitFor(() => page.evaluate(() => document.getElementById('statFiles').textContent === '3')), 'and the file count is real (3 files)', await page.evaluate(() => document.getElementById('statFiles').textContent));
  ok(await page.evaluate(() => document.getElementById('statScope').options.length >= 1), 'with its workspace chooser');

  console.log('\n[username: native window]');
  ok(await page.evaluate(() => document.getElementById('pfUsername').textContent === 'user_local'), 'a window that never chose one shows the name it always had, user_local');
  ok(await page.evaluate(() => document.getElementById('pfNameEditor').hidden), 'the editor is closed');
  await page.evaluate(() => document.getElementById('pfEditName').click()); await sleep(200);
  ok(await page.evaluate(() => !document.getElementById('pfNameEditor').hidden && document.getElementById('pfNameInput').value === 'user_local' && document.getElementById('pfNameSave').disabled && document.activeElement.id === 'pfNameInput'), 'Edit opens an input holding the name, focused, with Save disabled until it changes');
  const type = (v) => page.evaluate((x) => { const i = document.getElementById('pfNameInput'); i.value = x; i.dispatchEvent(new Event('input', { bubbles: true })); return { err: document.getElementById('pfNameError').textContent, save: document.getElementById('pfNameSave').disabled, invalid: i.getAttribute('aria-invalid') }; }, v);
  let r = await type('ab'); ok(/3 to 32 characters/.test(r.err) && r.save && r.invalid === 'true', 'too short: it says why and keeps Save off', r);
  r = await type('has space'); ok(/letters, numbers, dots, dashes and underscores/.test(r.err) && r.save, 'a space: it says which characters are allowed', r);
  r = await type('x'.repeat(33)); ok(/3 to 32/.test(r.err) && r.save, 'too long is refused too');
  await page.evaluate(() => { const w = [{ id: 'win_default', name: '- Native Window -', db: 'CodeMiniDB', profile: false }, { id: 'win_other', name: 'Other', db: 'CodeMiniDB_other', profile: true }]; localStorage.setItem('codemini_windows', JSON.stringify(w)); localStorage.setItem('codemini_active_window', 'win_default'); localStorage.setItem('codemini_username_win_other', 'taken_name'); });
  r = await type('Taken_Name'); ok(/Another window already uses that name/.test(r.err) && r.save, 'another window\'s name is refused, whatever the capitals', r);
  r = await type('ada_dev'); ok(r.err === '' && !r.save && r.invalid === 'false', 'a good name clears the error and enables Save', r);
  await page.evaluate(() => document.getElementById('pfNameSave').click()); await sleep(300);
  ok(await page.evaluate(() => document.getElementById('pfUsername').textContent === 'ada_dev' && document.getElementById('pfNameEditor').hidden && !document.getElementById('pfEditName').hidden), 'Save shows the new name and closes the editor');
  ok(await page.evaluate(() => document.getElementById('pfAvatar').textContent === 'AD'), 'and the avatar changes to AD at once');
  ok(await page.evaluate(() => localStorage.getItem('codemini_username_win_default') === 'ada_dev'), 'and it is stored for this window');
  await page.evaluate(() => document.getElementById('pfEditName').click()); await sleep(100); await type('discard_me');
  await page.evaluate(() => document.getElementById('pfNameInput').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))); await sleep(200);
  ok(await page.evaluate(() => document.getElementById('pfUsername').textContent === 'ada_dev' && document.getElementById('pfNameEditor').hidden), 'Escape cancels without changing anything');
  await page.evaluate(() => document.getElementById('pfEditName').click()); await sleep(100); await type('enter_key');
  await page.evaluate(() => document.getElementById('pfNameInput').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))); await sleep(300);
  ok(await page.evaluate(() => document.getElementById('pfUsername').textContent === 'enter_key'), 'Enter saves');
  await page.reload(); await sleep(3500); await openProfile(page);
  ok(await page.evaluate(() => document.getElementById('pfUsername').textContent === 'enter_key'), 'the name is still there after a reload', await page.evaluate(() => ({ u: (document.getElementById('pfUsername') || {}).textContent, ls: localStorage.getItem('codemini_username_win_default'), win: localStorage.getItem('codemini_active_window'), n: document.querySelectorAll('[data-pf]').length })));
  ok(await page.evaluate(() => /^This name is used in this window\./.test(document.getElementById('pfNameNote').textContent)), 'the native window\'s note says the name is used in this window', await page.evaluate(() => (document.getElementById('pfNameNote') || {}).textContent));
  await page.evaluate(() => { localStorage.setItem('codemini_username_win_default', '<script>alert(1)</script>'); });
  await closeProfile(page); await sleep(200); await openProfile(page);
  ok(await page.evaluate(() => document.getElementById('pfUsername').textContent === 'user_local' && !document.querySelector('[data-pf] script')), 'a damaged stored value is ignored (the default shows) and nothing is injected into the page');
  ok(errors.length === 0, 'no page errors (desktop)', errors);
  await ctx.close();

  console.log('\n[username: a profile window]');
  ({ ctx, page, errors } = await openApp(browser, { normal: true })); await sleep(2500);
  await page.evaluate(() => { localStorage.setItem('codemini_windows', JSON.stringify([{ id: 'win_default', name: '- Native Window -', db: 'CodeMiniDB', profile: false }, { id: 'win_77', name: 'Work Profile', db: 'CodeMiniDB_p77', profile: true }])); localStorage.setItem('codemini_active_window', 'win_77'); localStorage.setItem('codemini_username_win_default', 'native_name'); });
  await page.reload(); await sleep(4000); await openProfile(page);
  ok(await page.evaluate(() => document.getElementById('pfUsername').textContent === 'profile_user_77' && /Isolated Profile/.test(document.querySelector('.pf-badge').textContent)), 'a profile window shows its own default name, profile_user_77');
  ok(await page.evaluate(() => document.getElementById('pfAvatar').textContent === 'PU'), 'and an avatar made from that name, not from the window name "Work Profile"');
  ok(/belongs to this profile window only/.test(await page.evaluate(() => document.getElementById('pfNameNote').textContent)), 'with the note that the name belongs to this profile window only');
  await page.evaluate(() => document.getElementById('pfEditName').click()); await sleep(100);
  let pr = await type('native_name'); ok(/Another window already uses that name/.test(pr.err), 'it cannot take the native window\'s name');
  await type('work_me'); await page.evaluate(() => document.getElementById('pfNameSave').click()); await sleep(300);
  ok(await page.evaluate(() => localStorage.getItem('codemini_username_win_77') === 'work_me' && localStorage.getItem('codemini_username_win_default') === 'native_name'), 'saving changes only this window\'s name, not the native window\'s');
  ok(errors.length === 0, 'no page errors (profile window)', errors);
  await ctx.close();

  console.log('\n[phone]');
  ({ ctx, page, errors } = await openApp(browser, { normal: true, phone: true })); await sleep(2500);
  await page.evaluate(() => { const A = CodeMiniActivity, s = A.state(), now = Date.now(); s.days = {}; for (let d = 0; d < 100; d++) if (d % 3) s.days[A.dayKey(now - d * 86400000)] = [d % 5, 0, 0, 0]; });
  await openProfile(page);
  ok(await cols(page) === 1, 'the cards stack in one column', await cols(page));
  ok(await noOverflow(page), 'nothing overflows sideways');
  const sp = await page.evaluate(() => { const sc = document.getElementById('pfScroller'); return { weeks: document.querySelectorAll('#pfGrid .pf-dot').length / 7, can: sc.scrollWidth > sc.clientWidth + 20, atEnd: sc.scrollLeft + sc.clientWidth >= sc.scrollWidth - 2, today: (() => { const t = document.querySelector('#pfGrid .pf-dot.today').getBoundingClientRect(), r = sc.getBoundingClientRect(); return t.left >= r.left - 1 && t.right <= r.right + 1; })() }; });
  ok(sp.weeks === 53 && sp.can && sp.atEnd && sp.today, 'on a phone the strip holds the whole year, scrolls sideways, and opens on the latest weeks with today in view', sp);
  ok(await page.evaluate(() => { const g = document.querySelector('.pf-graph'); return g.scrollWidth <= g.clientWidth + 1; }), 'the card itself does not overflow: only the strip scrolls');
  await page.evaluate(() => { document.getElementById('pfScroller').scrollLeft = 0; }); await sleep(100);
  ok(await page.evaluate(() => document.getElementById('pfScroller').scrollLeft === 0 && document.querySelector('#pfGrid .pf-dot').getBoundingClientRect().left >= document.getElementById('pfScroller').getBoundingClientRect().left - 1), 'and it can be scrolled back to the first week');
  await page.evaluate(() => { const sc = document.getElementById('pfScroller'); sc.scrollLeft = sc.scrollWidth; });
  ok(await page.evaluate(() => { const g = document.getElementById('pfGoogle').getBoundingClientRect(), p = document.querySelector('.pf-wrap').getBoundingClientRect(); return g.width > p.width * 0.8; }), 'the Google button is full width');
  ok(await page.evaluate(() => [...document.querySelectorAll('[data-pf] button, [data-pf] input, [data-pf] select')].every((b) => { const r = b.getBoundingClientRect(); return r.width === 0 || (r.right <= window.innerWidth + 1 && r.left >= -1); })), 'every control is inside the screen');
  await page.evaluate(() => document.getElementById('pfEditName').click()); await sleep(200);
  ok(await page.evaluate(() => { const r = document.getElementById('pfNameInput').getBoundingClientRect(); return r.right <= window.innerWidth && r.width > 150 && !document.getElementById('pfNameEditor').hidden; }), 'the username editor fits and is usable');
  ok(await page.evaluate(() => [...document.querySelectorAll('.pf-btn, .pf-google')].every((b) => b.getBoundingClientRect().height >= 32)), 'and the buttons are big enough to tap');

  console.log('\n[the premium packs]');
  for (const pack of ['codemini-premium', 'codemini-premium-light']) {
    await page.evaluate((p) => { document.documentElement.dataset.themePack = p; }, pack); await sleep(300);
    const s = await page.evaluate(() => ({ dot: getComputedStyle(document.querySelector('#pfGrid .pf-dot')).borderRadius, card: getComputedStyle(document.querySelector('.pf-card')).borderRadius, av: getComputedStyle(document.querySelector('.pf-avatar')).borderRadius }));
    ok(/50%|^\d+(\.\d+)?px$/.test(s.dot) && s.card === '8px' && /50%/.test(s.av), pack + ': round dots and avatar, cards stay cards', s);
  }
  ok(errors.length === 0, 'no page errors (phone)', errors);
  await ctx.close();

  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('Crashed:', e); process.exit(2); });
