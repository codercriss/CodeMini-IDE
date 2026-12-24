// Coverage for the stores that are not localStorage keys (UI/UX specs, feature 31, "Tests > Coverage": scan the source for localStorage, sessionStorage,
// indexedDB.open and caches.open calls and require a registry entry for each). The localStorage keys are covered by storage-scope.test.js and
// storage-writes.test.js; this covers IndexedDB databases, Cache Storage and sessionStorage. A store the registry does not know about is how a reset or an
// erase misses it, or deletes it by accident (the native Factory Reset once deleted the device key's database that way).
//
// Two rules. (1) Every place the code opens, deletes or writes one of these stores is on a reviewed list with a count, so a new one cannot appear without
// someone saying which registry area it belongs to. (2) Every store NAME written as a literal at such a call is one the registry claims.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const R = require('../js/core/storage-registry.js');
const root = path.join(__dirname, '..');
let n = 0; const t = (name, fn) => { fn(); n++; console.log('  ok', name); };
function walk(d) { return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : [])); }
const strip = (s) => s.split('\n').filter((l) => !/^\s*(\/\/|\/\*|\*)/.test(l)).map((l) => l.replace(/\s\/\/\s.*$/, '')).join('\n');
const sources = walk(path.join(root, 'js')).map((f) => ({ rel: path.relative(path.join(root, 'js'), f).replace(/\\/g, '/'), src: strip(fs.readFileSync(f, 'utf8')) }));

// file -> [call -> count], and why. `files` = the main database family (CodeMiniDB, CodeMiniDB_WS_*, per-profile), `own` = a database of that module's own.
const SITES = {
  'idb.open': {
    'core/app.js': [8, 'the files database (window, workspace, source/target of a move)'], 'core/script.js': [3, 'the files database (workspace deletion and listing)'],
    'core/editor.js': [1, 'the files database, opened without a version so it never creates one'], 'core/search.js': [1, 'the files database (search index)'],
    'core/settings-profile.js': [3, 'the files database (profile statistics and reset)'], 'core/workspace-trust.js': [1, 'the files database (workspace trust)'],
    'core/work-storage.js': [2, 'the files database, read-only for Your work, and the window database to remove a workspace record'], 'git/git-gc.js': [1, 'the files database, existing ones only'],
    'viewers/preview.js': [1, 'the files database (preview file reads)'], 'core/storage-ui.js': [1, 'the device key database, read-only, to say whether the key exists'],
    'core/extensions.js': [1, 'CodeMiniExtensions'], 'core/trash-store.js': [1, 'CodeMiniTrash'], 'core/file-history.js': [1, 'CodeMiniHistory'], 'core/guard-store.js': [1, 'CodeMiniQuarantine'], 'core/shield.js': [1, 'codemini_shield (the device key)'],
  },
  'deleteDatabase': {
    'core/app.js': [2, 'deleting a window\'s or a workspace\'s files database'], 'core/script.js': [1, 'deleting a workspace'], 'core/settings-profile.js': [1, 'Reset this profile'],
    'core/work-storage.js': [1, 'Your work > Delete'], 'viewers/preview.js': [3, 'wiping a previewed page\'s own databases (the page\'s data, never an app database: ownsDb)'],
    'core/erase-all.js': [1, 'Erase everything: every database, on purpose'],
  },
  'caches.open': { 'core/app-alerts.js': [1, 'the app shell cache, to check it is ready'], 'core/offline.js': [3, 'the library cache (codemini-dynamic-*) and the shell cache'] },
  'caches.delete': { 'core/erase-all.js': [1, 'Erase everything: every cache'], 'core/storage-ui.js': [1, 'Clear library cache: codemini-dynamic-* only'] },
  'session.set': { 'viewers/preview.js': [4, 'the origin map (registered) and the previewed page\'s own sessionStorage writes (the page\'s data)'] },
};
const PATTERNS = { 'idb.open': /\b(?:indexedDB|_idb|idb)\.open\(/g, 'deleteDatabase': /deleteDatabase\(/g, 'caches.open': /caches\.open\(/g, 'caches.delete': /caches\.delete\(/g, 'session.set': /sessionStorage\.setItem\(/g };

t('every place that opens or deletes a database, opens or deletes a cache, or writes sessionStorage is on the reviewed list, with the same count', () => {
  Object.keys(PATTERNS).forEach((kind) => {
    const found = {};
    sources.forEach(({ rel, src }) => { const c = (src.match(PATTERNS[kind]) || []).length; if (c) found[rel] = c; });
    const expected = Object.fromEntries(Object.entries(SITES[kind]).map(([k, v]) => [k, v[0]]));
    assert.deepStrictEqual(found, expected, kind + ': a call appeared or went away. Say which registry area it belongs to, then update this list');
  });
});
t('every database name written as a literal where one is opened or deleted is a name the registry claims', () => {
  const bad = [];
  sources.forEach(({ rel, src }) => {
    for (const m of src.matchAll(/(?:\b(?:indexedDB|_idb|idb)\.open|deleteDatabase)\(\s*(['"`])([^'"`$]+)\1/g)) if (R.idbVersionFor(m[2]) == null) bad.push(m[2] + '  (' + rel + ')');
  });
  assert.deepStrictEqual(bad, [], 'a database literal that no registry area claims');
});
t('every cache name written as a literal is claimed, and the two prefixes the code uses are the registry\'s', () => {
  const bad = [];
  sources.forEach(({ rel, src }) => { for (const m of src.matchAll(/caches\.(?:open|delete)\(\s*(['"`])([^'"`$]+)\1/g)) if (!R.cacheFor(m[2])) bad.push(m[2] + '  (' + rel + ')'); });
  assert.deepStrictEqual(bad, []);
  assert.ok(R.cacheFor('codemini-static-v1.10.000.9') && R.cacheFor('codemini-dynamic-v1.10.000.9'), 'the shell and library caches');
  assert.strictEqual(R.cacheFor('somebody-elses-cache'), null);
  const off = sources.find((s) => s.rel === 'core/offline.js').src;
  assert.ok(/DYNAMIC_PREFIX = 'codemini-dynamic-', STATIC_PREFIX = 'codemini-static-'/.test(off), 'offline.js uses exactly the registry\'s prefixes');
});
t('the sessionStorage key the app itself writes is registered, and gone-with-the-tab', () => {
  const pv = sources.find((s) => s.rel === 'viewers/preview.js').src;
  const key = /const ORIGIN_MAP_KEY = '([^']+)'/.exec(pv); assert.ok(key, 'the origin map key');
  const a = R.sessionFor(key[1]); assert.ok(a && a.id === 'preview-origin-map' && a.medium === 'session' && !a.inExport && a.sensitivity === 'derived');
  assert.strictEqual(R.sessionFor('some_page_key'), null);
});
t('Erase everything clears each medium the registry lists (so a new medium cannot be forgotten there)', () => {
  const media = [...new Set(R.AREAS.map((a) => a.medium))].sort();
  assert.deepStrictEqual(media, ['cache', 'idb', 'local', 'runner', 'session', 'sw']);
  const er = sources.find((s) => s.rel === 'core/erase-all.js').src;
  [['idb', /deleteDatabase/], ['cache', /caches\.delete|cache /], ['local', /localStorage\.clear/], ['session', /sessionStorage\.clear/], ['sw', /unregister/], ['runner', /wipePreview/]].forEach(([m, re]) => assert.ok(re.test(er), 'Erase everything handles ' + m));
});
console.log(n + ' storage-coverage checks passed');
