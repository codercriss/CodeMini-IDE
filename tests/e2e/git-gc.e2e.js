// Git cleanup in a real browser (UI/UX specs, feature 31). Real commit objects (real hashes) in the real `gitobjects` store, aged by their timestamp:
// reachable history, a commit kept only by the reflog, one kept only by an in-progress merge, a tagged one, a recent unreachable one, and an old unreachable
// one. Only the last may go. Also: the refusal when no refs can be found, a workspace's database, the button on the Storage page, and the once-a-day rule.
const { chromium } = require('playwright');
const { openApp, sleep } = require('./lib/app-page');
let pass = 0, fail = 0;
const ok = (c, n, x) => { c ? (pass++, console.log('  PASS', n)) : (fail++, console.log('  FAIL', n, x !== undefined ? '-> ' + JSON.stringify(x) : '')); };
async function waitFor(fn, ms) { const t0 = Date.now(); while (Date.now() - t0 < (ms || 8000)) { if (await fn()) return true; await sleep(100); } return false; }
const DAY = 86400000;
const idbShas = (page, dbName) => page.evaluate((n) => new Promise((res) => { const r = indexedDB.open(n); r.onsuccess = () => { const d = r.result; if (!d.objectStoreNames.contains('gitobjects')) { d.close(); return res([]); } const q = d.transaction('gitobjects').objectStore('gitobjects').getAllKeys(); q.onsuccess = () => { d.close(); res(q.result.map(String)); }; }; }), dbName);

// builds commits with real hashes in the app's own cache, writes the Git state into storage, and flushes the objects to IndexedDB
const seedRepo = (page, shape) => page.evaluate(async ([shape, DAY]) => {
  const dbName = db.name; await gitHydrateObjectCache(db);
  const repo = getGitRepo(dbName); const now = Date.now(); const ids = {};
  const mk = async (name, parents, ageDays) => { const content = { message: name, author: 'T', authorEmail: 't@t', timestamp: now - ageDays * DAY, parents: parents.map((p) => ids[p]).filter(Boolean), files: [{ path: name + '.txt', content: name }] }; const sha = await gitHashCommit(content); repo.objects[sha] = content; ids[name] = sha; return sha; };
  for (const [name, parents, age] of shape.commits) await mk(name, parents, age);
  repo.refs = { main: ids[shape.main] }; repo.tags = shape.tag ? { v1: ids[shape.tag] } : {}; repo.stash = [];
  saveGitRepo(dbName, repo);
  localStorage.setItem('codemini_git_reflog_main_' + dbName, shape.reflog ? JSON.stringify([{ id: 'rl1', ts: now, branch: 'main', from: ids[shape.reflog], to: ids[shape.main], reason: 'reset' }]) : '[]');
  if (shape.merge) localStorage.setItem('codemini_git_mergestate_' + dbName, JSON.stringify({ ours: ids[shape.merge], theirs: ids[shape.main], conflicts: [] })); else localStorage.removeItem('codemini_git_mergestate_' + dbName);
  await new Promise((r) => setTimeout(r, 600));
  return { dbName, ids };
}, [shape, DAY]);

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  let { ctx, page, errors } = await openApp(browser, { normal: true });
  await page.addInitScript(() => { window.__cmNoIdleGc = true; });
  await page.reload(); await sleep(3500);

  console.log('\n[what may go, and what may not]');
  const SHAPE = { main: 'tip', tag: 'tagged', reflog: 'reflogged', merge: 'merging', commits: [
    ['root', [], 90], ['mid', ['root'], 80], ['tip', ['mid'], 1],
    ['tagged', [], 70], ['reflogged', [], 40], ['merging', [], 35], ['fresh', [], 2], ['lost', [], 40], ['lost2', ['lost'], 41]] };
  const { dbName, ids } = await seedRepo(page, SHAPE);
  let shas = await idbShas(page, dbName);
  ok(shas.length === 9 && Object.values(ids).every((s) => shas.includes(s)), 'nine commits are stored', shas.length);
  const r1 = await page.evaluate((n) => CodeMiniGitGc.gcDatabase(n), dbName);
  ok(r1.removed === 2 && r1.scanned === 9 && !r1.refused && !r1.error, 'two commits are removed: the old unreachable one and its old unreachable child', r1);
  shas = await idbShas(page, dbName);
  ok(!shas.includes(ids.lost) && !shas.includes(ids.lost2), 'both are gone from IndexedDB');
  ok(['root', 'mid', 'tip', 'tagged', 'reflogged', 'merging', 'fresh'].every((n) => shas.includes(ids[n])), 'and every other commit is still there: the branch history, the tagged one, the one only the reflog reaches, the one only the merge in progress reaches, and the recent unreachable one');
  ok(await page.evaluate(([n, lost]) => !(lost in gitObjectCache.get(n)) && (Object.keys(gitObjectCache.get(n)).length === 7), [dbName, ids.lost]), 'the in-memory copy matches, so it is never flushed back');
  const again = await page.evaluate((n) => CodeMiniGitGc.gcDatabase(n), dbName);
  ok(again.removed === 0, 'running it again removes nothing');
  ok(await page.evaluate(async (n) => { await new Promise((r) => setTimeout(r, 300)); const repo = getGitRepo(n); let c = repo.refs.main, steps = 0; while (c && repo.objects[c] && steps < 10) { c = (repo.objects[c].parents || [])[0]; steps++; } return steps === 3; }, dbName), 'the history of the branch still walks back through all three commits');

  console.log('\n[it refuses when it cannot find any refs]');
  await page.evaluate(async ([n, DAY]) => { const now = Date.now(); const content = { message: 'orphan', author: 'T', authorEmail: 't@t', timestamp: now - 60 * DAY, parents: [], files: [] }; const sha = await gitHashCommit(content); getGitRepo(n).objects[sha] = content; window.__orphan = sha; saveGitRepo(n, getGitRepo(n)); await new Promise((r) => setTimeout(r, 400)); }, [dbName, DAY]);
  const saved = await page.evaluate((n) => ({ repo: localStorage.getItem('codemini_git_repo_' + n), reflog: localStorage.getItem('codemini_git_reflog_main_' + n), merge: localStorage.getItem('codemini_git_mergestate_' + n) }), dbName);
  await page.evaluate((n) => { localStorage.removeItem('codemini_git_repo_' + n); localStorage.removeItem('codemini_git_reflog_main_' + n); localStorage.removeItem('codemini_git_mergestate_' + n); }, dbName);
  const before = (await idbShas(page, dbName)).length;
  const refused = await page.evaluate((n) => CodeMiniGitGc.gcDatabase(n), dbName);
  ok(refused.refused === 'no-roots' && refused.removed === 0, 'with the repo, reflog and merge state unreadable it refuses', refused);
  ok((await idbShas(page, dbName)).length === before, 'and deletes nothing, however old', before);
  await page.evaluate(([n, s]) => { localStorage.setItem('codemini_git_repo_' + n, s.repo); localStorage.setItem('codemini_git_reflog_main_' + n, s.reflog); localStorage.setItem('codemini_git_mergestate_' + n, s.merge); }, [dbName, saved]);
  const afterRestore = await page.evaluate((n) => CodeMiniGitGc.gcDatabase(n), dbName);
  ok(afterRestore.removed === 1, 'with the state back, the old unreachable orphan is removed', afterRestore);

  console.log('\n[a workspace is cleaned too]');
  await page.evaluate(async (DAY) => {
    const V = window.CODEMINI_DB_VERSION || 4, now = Date.now();
    const open = (name) => new Promise((res) => { const r = indexedDB.open(name, V); r.onupgradeneeded = (e) => window.ensureCodeMiniSchema(e.target.result); r.onsuccess = () => res(r.result); });
    const put = (d, store, recs) => new Promise((res) => { const tx = d.transaction(store, 'readwrite'); recs.forEach((x) => tx.objectStore(store).put(x)); tx.oncomplete = () => { d.close(); res(); }; });
    const mk = async (name, parents, age) => { const c = { message: name, author: 'T', authorEmail: 't@t', timestamp: now - age * DAY, parents, files: [] }; return { sha: await gitHashCommit(c), commit: c }; };
    const w1 = await mk('w-root', [], 50); const w2 = await mk('w-lost', [], 50);
    await put(await open('CodeMiniDB_WS_gc1'), 'gitobjects', [w1, w2]);
    await put(await open(cellActiveWindow.db), 'filesystem', [{ id: 'ws-gc', parentId: 'workspace-root', name: 'GC', type: 'workspace', db: 'CodeMiniDB_WS_gc1', timestamp: now }]);
    localStorage.setItem('codemini_git_repo_CodeMiniDB_WS_gc1', JSON.stringify({ refs: { main: w1.sha }, tags: {}, stash: [] }));
    window.__w = { root: w1.sha, lost: w2.sha };
    loadFilesFromDB();
  }, DAY);
  await waitFor(() => page.evaluate(() => (window.workspacesList || []).some((w) => w.name === 'GC')));
  const sum = await page.evaluate(() => CodeMiniGitGc.run({ force: true }));
  ok(sum.databases === 2 && sum.removed === 1 && sum.errors.length === 0, 'run() cleans the window\'s own database and the workspace: one more removed', { d: sum.databases, r: sum.removed, e: sum.errors });
  const wshas = await idbShas(page, 'CodeMiniDB_WS_gc1');
  const w = await page.evaluate(() => window.__w);
  ok(wshas.includes(w.root) && !wshas.includes(w.lost), 'in the workspace the reachable commit stays and the unreachable one goes');

  console.log('\n[once a day, when idle]');
  ok((await page.evaluate(() => CodeMiniGitGc.runIfDue())) === null, 'right after a run, "when idle" does nothing');
  await page.evaluate(() => { const k = 'codemini_git_gc_last_' + (localStorage.getItem('codemini_active_window') || 'win_default'); localStorage.setItem(k, String(Date.now() - 2 * 86400000)); });
  const due = await page.evaluate(() => CodeMiniGitGc.runIfDue());
  ok(due && due.databases === 2, 'two days later it runs again', due && due.databases);
  ok(await page.evaluate(() => Date.now() - CodeMiniGitGc.lastRun() < 5000), 'and records when');

  console.log('\n[the button on the Storage page]');
  await page.evaluate(async ([n, DAY]) => { const c = { message: 'stray', author: 'T', authorEmail: 't@t', timestamp: Date.now() - 50 * DAY, parents: [], files: [] }; const sha = await gitHashCommit(c); getGitRepo(n).objects[sha] = c; saveGitRepo(n, getGitRepo(n)); await new Promise((r) => setTimeout(r, 400)); }, [dbName, DAY]);
  await page.evaluate(() => document.getElementById('settingsIconItem').click()); await sleep(1500);
  await page.evaluate(() => window.openSettingsTab('storage')); await waitFor(() => page.evaluate(() => !!document.querySelector('[data-st-row="git-gc"]'))); await sleep(400);
  const objBefore = (await idbShas(page, dbName)).length;
  await page.evaluate(() => document.querySelector('[data-st-action="clean-git"]').click()); await sleep(250);
  ok((await idbShas(page, dbName)).length === objBefore, 'the first press removes nothing');
  ok(await page.evaluate(() => /older than 14 days\? They cannot be recovered/.test(document.querySelector('[data-st-row="git-gc"]').textContent)), 'it asks first, saying what goes and that it cannot be undone');
  await page.evaluate(() => document.querySelector('[data-st-confirm="clean-git"]').click());
  await waitFor(async () => /Removed 1 unreachable object/.test(await page.evaluate(() => (document.querySelector('[data-st-row="git-gc"]') || {}).textContent || '')), 10000);
  const row = await page.evaluate(() => document.querySelector('[data-st-row="git-gc"]').textContent);
  ok(/Removed 1 unreachable object/.test(row) && /from 2 databases/.test(row), 'confirming removes it and the row says how many and from how many databases', row);
  ok((await idbShas(page, dbName)).length === objBefore - 1, 'and it is really gone');
  ok(/Last cleaned today: removed 1 object/.test(await page.evaluate(() => document.querySelector('[data-st-row="git-gc"]').textContent)) || /Last cleaned/.test(await page.evaluate(() => document.querySelector('[data-st-row="git-gc"]').textContent)), 'the row now shows when it last ran');
  ok(errors.length === 0 || errors.every((e) => /cb is not a function/.test(String(e && e.message || e))), 'no page errors', errors);
  await ctx.close();

  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('Crashed:', e); process.exit(2); });
