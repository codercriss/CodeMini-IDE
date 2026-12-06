// "Erase everything in this browser" (js/core/erase-all.js; UI/UX specs, feature 31): the order of the steps and what it does when one fails, against
// fake storage. The real thing, with a real reload, is tests/e2e/erase-all.e2e.js.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const E = require('../js/core/erase-all.js');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const queue = []; let n = 0; const t = (name, fn) => queue.push([name, fn]);

function env(o) {
  const log = []; o = o || {};
  const e = {
    log,
    setResetting: () => log.push('resetting'),
    closeLive: async () => { log.push('closeLive'); },
    windows: () => o.windows || [{ id: 'win_default', db: 'CodeMiniDB', profile: false }, { id: 'win_p', db: 'CodeMiniDB_p', profile: true }],
    wipePreview: async (d) => { log.push('preview:' + d); if (o.failPreview) throw new Error('runner unreachable'); },
    idb: { databases: async () => (o.dbs || ['CodeMiniDB', 'CodeMiniDB_p', 'CodeMiniHistory', 'codemini_shield', 'CodeMiniExtensions', 'CodeMiniTrash', 'PageDb']).map((name) => ({ name })), deleteDatabase: (name) => { log.push('db:' + name); const r = {}; setTimeout(() => (o.blocked === name ? r.onblocked && r.onblocked() : r.onsuccess && r.onsuccess()), 0); return r; } },
    caches: { keys: async () => o.cacheNames || ['codemini-static-v1', 'codemini-dynamic-v2'], delete: async (k) => { log.push('cache:' + k); return true; } },
    serviceWorker: { getRegistrations: async () => (o.regs === undefined ? [{ unregister: async () => { log.push('unregister'); return true; } }] : o.regs) },
    localStorage: { clear: () => log.push('localStorage.clear') }, sessionStorage: { clear: () => log.push('sessionStorage.clear') },
    wait: (ms, fn) => setTimeout(fn, 0)
  };
  return e;
}

t('it stops background writes first, then removes databases, caches, the service worker and the small storage last', async () => {
  const e = env(); const r = await E.eraseAll(e);
  assert.strictEqual(e.log[0], 'resetting', 'nothing may write back while it runs');
  assert.ok(e.log.indexOf('closeLive') < e.log.indexOf('db:CodeMiniDB'), 'live previews and this page\'s own connection are released before the deletes');
  assert.ok(e.log.indexOf('db:PageDb') < e.log.indexOf('localStorage.clear'), 'the window registry in localStorage is read first and cleared last');
  assert.deepStrictEqual(e.log.slice(-2), ['localStorage.clear', 'sessionStorage.clear']);
  assert.deepStrictEqual(r.errors, []);
});
t('every database is deleted, the device key and the vault\'s storage included, not just the ones named CodeMiniDB', async () => {
  const e = env(); const r = await E.eraseAll(e);
  ['CodeMiniDB', 'CodeMiniDB_p', 'CodeMiniHistory', 'codemini_shield', 'CodeMiniExtensions', 'CodeMiniTrash', 'PageDb'].forEach((d) => assert.ok(e.log.includes('db:' + d), d));
  assert.deepStrictEqual(r.databases.sort(), ['CodeMiniDB', 'CodeMiniDB_p', 'CodeMiniExtensions', 'CodeMiniHistory', 'CodeMiniTrash', 'PageDb', 'codemini_shield']);
});
t('every cache and every service worker registration goes', async () => {
  const e = env({ regs: [{ unregister: async () => { e.log.push('unregister'); } }, { unregister: async () => { e.log.push('unregister'); } }] }); const r = await E.eraseAll(e);
  assert.deepStrictEqual(e.log.filter((x) => x.startsWith('cache:')).sort(), ['cache:codemini-dynamic-v2', 'cache:codemini-static-v1']);
  assert.strictEqual(e.log.filter((x) => x === 'unregister').length, 2); assert.strictEqual(r.workers, 2); assert.deepStrictEqual(r.caches.sort(), ['codemini-dynamic-v2', 'codemini-static-v1']);
});
t('the preview storage of the native domain and of every profile is wiped, through the same function the resets use', async () => {
  const e = env(); await E.eraseAll(e);
  assert.deepStrictEqual(e.log.filter((x) => x.startsWith('preview:')).sort(), ['preview:', 'preview:CodeMiniDB_p']);
});
t('a failing step is reported and the others still run (best effort), and nothing throws', async () => {
  const e = env({ failPreview: true }); const r = await E.eraseAll(e);
  assert.ok(r.errors.length >= 1 && /runner unreachable/.test(r.errors.join()), r.errors);
  assert.ok(e.log.includes('db:CodeMiniDB') && e.log.includes('localStorage.clear'), 'the rest ran');
  const e2 = env(); e2.caches = undefined; e2.serviceWorker = undefined; e2.idb = undefined;
  const r2 = await E.eraseAll(e2); assert.deepStrictEqual(r2.errors, [], 'a browser without these APIs is not an error'); assert.ok(e2.log.includes('localStorage.clear'));
});
t('a database another tab holds open does not hang it: the delete is left pending and it carries on', async () => {
  const e = env({ blocked: 'CodeMiniHistory' }); const r = await E.eraseAll(e);
  assert.ok(e.log.includes('localStorage.clear')); assert.ok(r.databases.includes('CodeMiniHistory'));
});
t('the typed word is exactly ERASE', () => {
  assert.strictEqual(E.WORD, 'ERASE');
  assert.ok(E.confirms('ERASE')); ['erase', 'Erase', 'ERASE ', ' ERASE', 'ERASEE', '', 'ERAS', null, undefined].forEach((x) => assert.ok(!E.confirms(x), String(x)));
});
t('wiring: the script is loaded, precached and tested; the Application row is renamed; the Storage page has the Reset section', () => {
  assert.ok(/js\/core\/erase-all\.js/.test(read('index.html')) && /'\/js\/core\/erase-all\.js'/.test(read('sw.js')) && /node tests\/erase-all\.test\.js/.test(read('package.json')));
  const sp = read('js/core/settings-profile.js');
  assert.ok(/<strong>Reset this profile<\/strong>/.test(sp) && /id="btnFactoryReset">Reset this profile</.test(sp) && !/<strong>Factory Reset<\/strong>/.test(sp));
  assert.ok(/Reset this profile \(Native\)/.test(sp));
});
(async () => { for (const [name, fn] of queue) { await fn(); n++; console.log('  ok', name); } console.log(n + ' erase-all checks passed'); })().catch((e) => { console.error(e); process.exit(1); });
