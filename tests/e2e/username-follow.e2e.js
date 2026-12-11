// The name chosen on the Profile page is the name everything else uses (real browser): Source Control's Local Profile card and who commits are attributed
// to, and the terminal's prompt and whoami. Defaults are unchanged until a name is chosen; a custom commit identity set in Source Control is not overridden;
// each window keeps its own name.
const { chromium } = require('playwright');
const { openApp, sleep } = require('./lib/app-page');
let pass = 0, fail = 0;
const ok = (c, n, x) => { c ? (pass++, console.log('  PASS', n)) : (fail++, console.log('  FAIL', n, x !== undefined ? '-> ' + JSON.stringify(x) : '')); };
async function waitFor(fn, ms) { const t0 = Date.now(); while (Date.now() - t0 < (ms || 8000)) { if (await fn()) return true; await sleep(100); } return false; }
const ev = (page, f, a) => page.evaluate(f, a);
const openProfile = async (page) => { await ev(page, () => document.getElementById('profileIconItem').click()); await waitFor(() => ev(page, () => !!document.getElementById('pfEditName'))); await sleep(300); };
const saveName = async (page, name) => { await ev(page, () => document.getElementById('pfEditName').click()); await sleep(150); await ev(page, (v) => { const i = document.getElementById('pfNameInput'); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); }, name); await ev(page, () => document.getElementById('pfNameSave').click()); await sleep(300); };
const openGitConfig = async (page) => { await ev(page, () => document.getElementById('menuSource').click()); await waitFor(() => ev(page, () => !!document.querySelector('#sourceControlSidebar .git-tab'))); await ev(page, () => document.querySelector('.git-tab[data-tab="config"]').click()); await waitFor(() => ev(page, () => /Local Profile/.test(document.getElementById('sourceControlSidebar').textContent))); await sleep(300); };
const card = (page) => ev(page, () => { const s = document.getElementById('sourceControlSidebar'); const el = [...s.querySelectorAll('.git-gh-card-login')].map((x) => x.textContent.trim()); return el.join(' | '); });
const idText = (page) => ev(page, () => { const i = gitResolveIdentity(); return i.name + ' <' + i.email + '>'; });
// the last line a command printed: the pane's text ends with the next prompt, so skip prompt lines
const lastOut = (text) => text.split('\n').map((l) => l.trim()).filter((l) => l && !/@codemini:.*\$$/.test(l)).pop() || '';
const term = async (page) => { await ev(page, () => document.getElementById('terminalIconItem').click()); await sleep(900); };
const termRun = async (page, cmd) => { const input = page.locator('[id^="pane-term"] .term-input:visible').last(); await input.fill(cmd); await input.press('Enter'); await sleep(900); return ev(page, () => { const i = [...document.querySelectorAll('[id^="pane-term"] .term-input')].filter((x) => x.offsetParent !== null).pop(); return i.closest('[id^="pane-term"]').innerText; }); };

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  let { ctx, page, errors } = await openApp(browser, { normal: true });
  await sleep(2500);

  console.log('\n[nothing changes until a name is chosen]');
  const d = await ev(page, () => { const p = gitGetLocalProfile(); return { u: p.username, e: p.email }; });
  ok(d.u === 'user_local' && d.e === 'user@codemini.local', 'the native window\'s Local Profile is still user_local <user@codemini.local>', d);
  ok(await idText(page) === 'user_local <user@codemini.local>', 'and so is who commits are attributed to');
  await openGitConfig(page);
  ok(/user_local/.test(await card(page)) && /user@codemini\.local/.test(await card(page)), 'the Local Profile card shows them', await card(page));
  await term(page);
  const who0 = await termRun(page, 'whoami');
  ok(await ev(page, () => document.querySelector('.term-user').textContent === 'user@codemini') && lastOut(who0) === 'user', 'the terminal prompt and whoami still say "user"', lastOut(who0));

  console.log('\n[choosing a name on the Profile page]');
  await openProfile(page); await saveName(page, 'ada_dev');
  ok(await ev(page, () => document.getElementById('pfUsername').textContent === 'ada_dev' && document.getElementById('pfAvatar').textContent === 'AD'), 'the Profile page shows @ada_dev and the avatar says AD');
  await waitFor(() => ev(page, () => /ada_dev/.test(document.getElementById('sourceControlSidebar').textContent)));
  ok(/ada_dev/.test(await card(page)) && /ada_dev@codemini\.local/.test(await card(page)) && !/user_local/.test(await card(page)), 'Source Control\'s Local Profile card follows it, live, without being reopened', await card(page));
  ok(await idText(page) === 'ada_dev <ada_dev@codemini.local>', 'commits are attributed to ada_dev from now on');
  ok(await ev(page, () => { const f = gitAuthorFields(); return f.author === 'ada_dev' && f.authorEmail === 'ada_dev@codemini.local'; }), 'through the same function a commit uses (gitAuthorFields)');
  ok(/ada_dev <ada_dev@codemini\.local>/.test(await ev(page, () => document.getElementById('sourceControlSidebar').textContent.replace(/\s+/g, ' '))), 'and the "App profile (default)" choice shows the new identity');
  ok(await ev(page, () => document.querySelector('.term-user').textContent === 'ada_dev@codemini'), 'the open terminal\'s prompt changed too');
  await term(page);
  const who1 = await termRun(page, 'whoami');
  ok(lastOut(who1) === 'ada_dev', 'and whoami prints ada_dev', lastOut(who1));

  console.log('\n[a custom identity chosen in Source Control is not overridden]');
  await ev(page, () => { const c = getGitConfig(db.name); c.identitySource = 'custom'; c.customName = 'Custom Person'; c.customEmail = 'custom@example.com'; saveGitConfig(db.name, c); });
  await openProfile(page); await saveName(page, 'ada_two');
  ok(await idText(page) === 'Custom Person <custom@example.com>', 'a typed commit identity stays as typed', await idText(page));
  await ev(page, () => { const c = getGitConfig(db.name); c.identitySource = 'profile'; saveGitConfig(db.name, c); });
  ok(await idText(page) === 'ada_two <ada_two@codemini.local>', 'and switching back to the app profile uses the latest name');

  console.log('\n[it survives a reload]');
  await page.reload(); await sleep(4200);
  ok(await idText(page) === 'ada_two <ada_two@codemini.local>', 'after a reload commits still use the chosen name');
  ok(errors.length === 0, 'no page errors (native)', errors);
  await ctx.close();

  console.log('\n[a profile window has its own name]');
  ({ ctx, page, errors } = await openApp(browser, { normal: true })); await sleep(2500);
  await ev(page, () => { localStorage.setItem('codemini_windows', JSON.stringify([{ id: 'win_default', name: '- Native Window -', db: 'CodeMiniDB', profile: false }, { id: 'win_77', name: 'Work Profile', db: 'CodeMiniDB_p77', profile: true }])); localStorage.setItem('codemini_active_window', 'win_77'); localStorage.setItem('codemini_username_win_default', 'native_name'); });
  await page.reload(); await sleep(4200);
  ok(await idText(page) === 'profile_user_77 <profile_user_77@codemini.local>', 'before choosing, the profile window keeps profile_user_77', await idText(page));
  await openProfile(page); await saveName(page, 'work_me');
  ok(await idText(page) === 'work_me <work_me@codemini.local>', 'after choosing, its commits use work_me');
  ok(await ev(page, () => localStorage.getItem('codemini_username_win_default') === 'native_name'), 'and the native window\'s name is untouched');
  ok(await ev(page, () => document.getElementById('pfAvatar').textContent === 'WM'), 'the avatar says WM (from the username, not the window name "Work Profile")');
  await term(page);
  ok(lastOut(await termRun(page, 'whoami')) === 'work_me', 'and the profile window\'s terminal says work_me');
  ok(errors.length === 0, 'no page errors (profile window)', errors);
  await ctx.close();

  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('Crashed:', e); process.exit(2); });
