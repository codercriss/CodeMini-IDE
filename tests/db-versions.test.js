// Database versions (js/core/db-versions.js; UI/UX specs, feature 31): every IndexedDB database the app keeps has a version in the registry; one found on disk at
// a NEWER version than the app understands is opened read-only and said so, instead of being upgraded over or failing silently.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const R = require('../js/core/storage-registry.js');
const V = require('../js/core/db-versions.js');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let n = 0; const t = (name, fn) => { fn(); n++; console.log('  ok', name); };

t('the registry says which version of each database the app understands', () => {
  const v = (name) => R.idbVersionFor(name);
  assert.deepStrictEqual(['CodeMiniDB', 'CodeMiniDB_WS_5', 'CodeMiniDB_p1', 'CodeMiniDB_WS_5_win_1'].map(v), [4, 4, 4, 4]);
  assert.deepStrictEqual(['CodeMiniHistory', 'codemini_shield', 'CodeMiniExtensions', 'CodeMiniTrash'].map(v), [1, 1, 1, 1]);
  assert.strictEqual(v('SomePageDb'), null, 'a database that is not CodeMini\'s is not ours to judge'); assert.strictEqual(v('__cmd:page'), null);
});
t('every IndexedDB area has a numeric version', () => {
  R.AREAS.filter((a) => a.medium === 'idb').forEach((a) => assert.ok(Number.isInteger(a.version) && a.version >= 1, a.id + ' has a version'));
});
t('DRIFT GUARD: the versions in the registry are the ones the code really opens its databases at', () => {
  assert.ok(/const CODEMINI_DB_VERSION = 4;/.test(read('js/core/app.js')), 'files database: 4');
  assert.ok(/IDB = \{ name: 'CodeMiniExtensions', store: 'installed', version: 1 \}/.test(read('js/core/extensions.js')), 'extensions: 1');
  assert.ok(/DB = \{ name: 'CodeMiniTrash', store: 'items', version: 1 \}/.test(read('js/core/trash-store.js')), 'trash: 1');
  assert.ok(/DB_NAME = 'CodeMiniHistory'/.test(read('js/core/file-history.js')) && /indexedDB\.open\(DB_NAME, 1\)/.test(read('js/core/file-history.js')), 'history: 1');
  assert.ok(/_idb\.open\(DEVICE\.DB, 1\)/.test(read('js/core/shield.js')), 'device key: 1');
});
t('classify: a database newer than the app understands is found, an equal or older one is not, and other sites\' databases are ignored', () => {
  const r = V.classify([{ name: 'CodeMiniDB', version: 7 }, { name: 'CodeMiniDB_p1', version: 4 }, { name: 'CodeMiniHistory', version: 1 }, { name: 'CodeMiniTrash', version: 2 }, { name: 'CodeMiniExtensions', version: 0 }, { name: 'SomePageDb', version: 99 }, { name: 'codemini_shield', version: 1 }]);
  assert.deepStrictEqual(r.newer.map((x) => [x.name, x.found, x.understood]), [['CodeMiniDB', 7, 4], ['CodeMiniTrash', 2, 1]]);
  assert.deepStrictEqual(r.current.map((x) => x.name).sort(), ['CodeMiniDB_p1', 'CodeMiniExtensions', 'CodeMiniHistory', 'codemini_shield']);
  assert.deepStrictEqual(r.ignored, ['SomePageDb']);
  assert.deepStrictEqual(V.classify([]).newer, []); assert.deepStrictEqual(V.classify(null).newer, []);
  assert.deepStrictEqual(V.classify([{ name: 'CodeMiniDB' }]).newer, [], 'a missing version is not "newer"');
});
t('the message says what happened, which database, both versions, and what to do', () => {
  const m = V.describe({ name: 'CodeMiniDB_p1', found: 7, understood: 4 });
  assert.ok(/CodeMiniDB_p1/.test(m.text) && /version 7/.test(m.text) && /understands version 4|understands 4/.test(m.text) && /read-only/i.test(m.text) && /update/i.test(m.text), m.text);
  assert.ok(m.title && m.id === 'db-newer-CodeMiniDB_p1');
});

// ---- the read-only open, against a fake IDBFactory ----
function fakeFactory() {
  const calls = [];
  return {
    calls,
    open(name, version) {
      calls.push([name, version]);
      const req = { listeners: {}, addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); }, fire(t) { (this.listeners[t] || []).forEach((f) => f()); } };
      const txCalls = []; req.result = { name, txCalls, transaction(stores, mode) { txCalls.push(mode); return { stores, mode }; } };
      return req;
    }
  };
}
t('for a newer database the open ignores the requested version, so it can never upgrade, and the connection refuses writes', () => {
  const f = fakeFactory(); const told = [];
  const open = V.readOnlyOpen(f.open, new Set(['CodeMiniDB']), (name) => told.push(name));
  const req = open.call(f, 'CodeMiniDB', 4);
  assert.deepStrictEqual(f.calls, [['CodeMiniDB', undefined]], 'opened at whatever version is there');
  req.fire('success');
  const database = req.result;
  assert.deepStrictEqual(database.transaction('filesystem', 'readonly'), { stores: 'filesystem', mode: 'readonly' }, 'reading works');
  assert.throws(() => database.transaction('filesystem', 'readwrite'), (e) => e.name === 'ReadOnlyError' && /newer/.test(e.message), 'writing is refused');
  assert.throws(() => database.transaction(['a', 'b'], 'readwrite'), (e) => e.name === 'ReadOnlyError');
  assert.deepStrictEqual(told, ['CodeMiniDB', 'CodeMiniDB'], 'and each refusal tells the person (the caller throttles it)');
  assert.deepStrictEqual(database.txCalls, ['readonly'], 'no readwrite transaction ever reached the database');
});
t('every other database is opened exactly as before, version and all', () => {
  const f = fakeFactory(); const open = V.readOnlyOpen(f.open, new Set(['CodeMiniDB']), () => {});
  open.call(f, 'CodeMiniHistory', 1); open.call(f, 'SomePageDb'); open.call(f, 'CodeMiniDB_p1', 4);
  assert.deepStrictEqual(f.calls, [['CodeMiniHistory', 1], ['SomePageDb', undefined], ['CodeMiniDB_p1', 4]]);
});
t('wiring: it loads before the code that opens databases, is precached, tested, and the opens wait for the check', () => {
  const html = read('index.html'); assert.ok(html.indexOf('js/core/db-versions.js') > html.indexOf('js/core/storage-registry.js') && html.indexOf('js/core/db-versions.js') < html.indexOf('js/core/app.js'));
  assert.ok(/'\/js\/core\/db-versions\.js'/.test(read('sw.js')) && /node tests\/db-versions\.test\.js/.test(read('package.json')));
  const app = read('js/core/app.js'); const i = app.indexOf('function initDatabase('); assert.ok(/CodeMiniDbVersions[\s\S]{0,200}whenReady/.test(app.slice(i, i + 700)), 'initDatabase waits for the version check');
  assert.ok(/whenReady/.test(read('js/core/extensions.js')) && /whenReady/.test(read('js/core/trash-store.js')) && /whenReady/.test(read('js/core/file-history.js')), 'the other databases wait too');
});
console.log(n + ' db-versions checks passed');
