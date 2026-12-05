// The Trash Bin's storage (js/core/trash-store.js; UI/UX specs, feature 31): its limits, pruning by whole folders, and the write-behind array with a
// fake database that can fail. The real IndexedDB is covered in a browser by tests/e2e/trash.e2e.js.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const T = require('../js/core/trash-store.js');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let n = 0; const queue = []; const t = (name, fn) => { queue.push([name, fn]); };
const DAY = 86400000, NOW = Date.UTC(2026, 10, 24);
const file = (id, o) => Object.assign({ id, name: id, type: 'file', parentId: 'root', content: 'x', deletedAt: NOW }, o);

// a database in memory: records by key, with counters and a switch that makes writes fail
function fakeIo(seed) {
  const rows = new Map((seed || []).map((r) => [r.k, r])); const io = { rows, puts: 0, dels: 0, fail: false, loads: 0, gate: null };
  io.loadAll = async (db) => { io.loads++; if (io.gate) await io.gate; return [...rows.values()].filter((r) => r.db === db).map((r) => JSON.parse(JSON.stringify(r))); };
  io.putMany = async (db, rs) => { if (io.fail) throw new Error('QuotaExceededError'); rs.forEach((r) => { io.puts++; rows.set(r.k, JSON.parse(JSON.stringify(r))); }); };
  io.deleteMany = async (db, ks) => { if (io.fail) throw new Error('blocked'); ks.forEach((k) => { io.dels++; rows.delete(k); }); };
  io.clear = async (db) => { [...rows.keys()].filter((k) => rows.get(k).db === db).forEach((k) => rows.delete(k)); };
  return io;
}
const make = (io, extra) => T.createTrash(Object.assign({ db: 'DB', io, delay: 0, now: () => NOW, days: () => 30 }, extra));
const ids = (h) => [...h.bin].map((x) => x.id);

t('the limits are the spec\'s: 100 items, 100 MB, 30 days', () => {
  assert.deepStrictEqual([T.LIMITS.maxItems, T.LIMITS.maxBytes, T.LIMITS.defaultDays], [100, 104857600, 30]);
});
t('nothing is dropped while the bin is within its limits', () => {
  assert.deepStrictEqual(T.planPrune([file('a'), file('b')], { now: NOW }), []);
  assert.deepStrictEqual(T.planPrune([], { now: NOW }), []);
});
t('items older than the retention are dropped, newer ones are not', () => {
  const old = file('old', { deletedAt: NOW - 31 * DAY }), fresh = file('fresh', { deletedAt: NOW - 29 * DAY });
  assert.deepStrictEqual(T.planPrune([old, fresh], { now: NOW, days: 30 }).map((x) => x.id), ['old']);
  assert.deepStrictEqual(T.planPrune([old, fresh], { now: NOW, days: 60 }), [], 'a longer retention keeps it');
  assert.deepStrictEqual(T.planPrune([old], { now: NOW, days: 30 }).map((x) => x.id), ['old'], 'even when it is the only item');
});
t('too many items: the oldest go first, and the newest is kept', () => {
  const items = Array.from({ length: 103 }, (_, i) => file('f' + i, { deletedAt: NOW - (200 - i) * 1000 }));
  const dropped = T.planPrune(items, { now: NOW }).map((x) => x.id);
  assert.deepStrictEqual(dropped, ['f0', 'f1', 'f2']);
});
t('a deleted folder and its children are dropped together, never half of them', () => {
  const folder = file('dir', { type: 'folder', deletedAt: NOW - 5000 });
  const kids = ['k1', 'k2', 'k3'].map((id) => file(id, { parentId: 'dir', deletedAt: NOW - 5000 }));
  const sub = file('sub', { type: 'folder', parentId: 'dir', deletedAt: NOW - 5000 }), deep = file('deep', { parentId: 'sub', deletedAt: NOW - 5000 });
  const others = Array.from({ length: 98 }, (_, i) => file('o' + i, { deletedAt: NOW - 1000 + i }));
  // 1 folder + 3 kids + sub + deep = 6 items, plus 98 = 104: over by 4, so the whole family (6) goes, not just 4 of its members
  const dropped = T.planPrune([folder, ...kids, sub, deep, ...others], { now: NOW }).map((x) => x.id).sort();
  assert.deepStrictEqual(dropped, ['deep', 'dir', 'k1', 'k2', 'k3', 'sub']);
});
t('a child whose parent is not in the bin is its own family', () => {
  const orphan = file('orphan', { parentId: 'gone', deletedAt: NOW - 40 * DAY });
  assert.deepStrictEqual(T.planPrune([orphan, file('x')], { now: NOW }).map((x) => x.id), ['orphan']);
});
t('too many bytes: oldest first, and one huge item you just deleted is not dropped on the spot', () => {
  const big = (id, at) => file(id, { content: 'z'.repeat(60 * 1024 * 1024), deletedAt: at });
  assert.deepStrictEqual(T.planPrune([big('a', NOW - 2000), big('b', NOW - 1000)], { now: NOW }).map((x) => x.id), ['a']);
  assert.deepStrictEqual(T.planPrune([big('only', NOW)], { now: NOW, maxBytes: 1000 }), [], 'the newest family is kept');
});
t('a parent cycle in bad data does not hang it', () => {
  const a = file('a', { parentId: 'b' }), b = file('b', { parentId: 'a' });
  T.planPrune([a, b], { now: NOW });
});
t('records that are not objects are ignored', () => {
  assert.deepStrictEqual(T.planPrune([null, 5, 'x', file('ok')], { now: NOW }), []);
});

t('the bin is an array: push, splice and length work, and a change is saved by one write of just what changed', async () => {
  const io = fakeIo(); const h = make(io); await h.ready;
  h.bin.push(file('a'), file('b')); await h.flush();
  assert.strictEqual(h.bin.length, 2); assert.strictEqual(io.rows.size, 2); assert.strictEqual(io.puts, 2);
  h.bin.push(file('c')); await h.flush();
  assert.strictEqual(io.puts, 3, 'only the new item was written');
  h.bin.splice(0, 1); await h.flush();
  assert.deepStrictEqual(ids(h), ['b', 'c']); assert.strictEqual(io.rows.size, 2); assert.strictEqual(io.dels, 1, 'and only the removed one was deleted');
  h.bin.length = 0; await h.flush(); assert.strictEqual(io.rows.size, 0, 'emptying it empties the database');
});
t('it loads what was saved, in the order it was saved, and what was added while loading goes after it', async () => {
  const seed = [{ k: 'DB|b|1', db: 'DB', seq: 2, item: file('b') }, { k: 'DB|a|1', db: 'DB', seq: 1, item: file('a') }, { k: 'OTHER|z|1', db: 'OTHER', seq: 1, item: file('z') }];
  const io = fakeIo(seed); let release; io.gate = new Promise((r) => { release = r; });
  const h = make(io); assert.ok(h.loading());
  h.bin.push(file('new')); release(); await h.ready;
  assert.deepStrictEqual(ids(h), ['a', 'b', 'new'], 'oldest first, then the one added during the load; the other database is not mixed in');
  await h.flush(); assert.ok(io.rows.has('DB|a|1') && io.rows.size === 4, 'the new one was saved');
});
t('two bins for two databases do not touch each other\'s records', async () => {
  const io = fakeIo(); const a = make(io, { db: 'A' }), b = make(io, { db: 'B' }); await a.ready; await b.ready;
  a.bin.push(file('x')); b.bin.push(file('y')); await a.flush(); await b.flush();
  a.bin.length = 0; await a.flush();
  assert.deepStrictEqual([...io.rows.values()].map((r) => r.db), ['B']);
});
t('the same file deleted twice gives two records, not one overwriting the other', async () => {
  const io = fakeIo(); const h = make(io); await h.ready;
  h.bin.push(file('same', { deletedAt: NOW - 5 })); h.bin.push(file('same', { deletedAt: NOW - 5 })); await h.flush();
  assert.strictEqual(io.rows.size, 2);
});
t('the old localStorage list is imported, then removed, and only after it is safely written', async () => {
  const old = [file('o1'), file('o2')]; let removed = 0;
  const legacy = { read: () => old, remove: () => { removed++; } };
  const io = fakeIo(); const h = make(io, { legacy }); await h.ready;
  assert.deepStrictEqual(ids(h), ['o1', 'o2']); assert.strictEqual(io.rows.size, 2); assert.strictEqual(removed, 1);
  const io2 = fakeIo(); io2.fail = true; let removed2 = 0; let told = 0;
  const h2 = make(io2, { legacy: { read: () => old, remove: () => { removed2++; } }, onFail: () => { told++; } }); await h2.ready;
  assert.deepStrictEqual(ids(h2), ['o1', 'o2'], 'the items are still there');
  assert.strictEqual(removed2, 0, 'and the old copy is kept because the new one could not be written'); assert.strictEqual(told, 1);
});
t('a failed write keeps the items, says so once, and the next change tries again', async () => {
  const io = fakeIo(); let told = 0; const h = make(io, { onFail: () => { told++; } }); await h.ready;
  io.fail = true; h.bin.push(file('a')); await h.flush(); h.bin.push(file('b')); await h.flush();
  assert.strictEqual(told, 1, 'one notification, not one per change'); assert.deepStrictEqual(ids(h), ['a', 'b']); assert.strictEqual(io.rows.size, 0);
  io.fail = false; h.bin.push(file('c')); await h.flush();
  assert.strictEqual(io.rows.size, 3, 'the earlier items were written once it worked');
  io.fail = true; h.bin.push(file('d')); await h.flush(); assert.strictEqual(told, 2, 'and a later failure is told again');
});
t('a database that will not load leaves a working bin for this page', async () => {
  const io = fakeIo(); io.loadAll = async () => { throw new Error('no idb'); }; let told = 0; let removed = 0;
  const h = make(io, { onFail: () => { told++; }, legacy: { read: () => [file('keep')], remove: () => { removed++; } } }); await h.ready;
  assert.deepStrictEqual(ids(h), ['keep']); assert.strictEqual(told, 1); assert.strictEqual(removed, 0, 'the old key is left alone');
  h.bin.push(file('b')); await h.flush(); assert.strictEqual(ids(h).length, 2);
});
t('the limits are applied when saving: what is dropped from the bin is deleted from the database', async () => {
  const io = fakeIo(); const h = make(io, { days: () => 30 }); await h.ready;
  h.bin.push(file('old', { deletedAt: NOW - 40 * DAY }), file('new')); await h.flush();
  assert.deepStrictEqual(ids(h), ['new']); assert.deepStrictEqual([...io.rows.values()].map((r) => r.item.id), ['new']);
  assert.deepStrictEqual(h.pruned().map((x) => x.id), ['old']);
});
t('clear() empties the bin and the database', async () => {
  const io = fakeIo(); const h = make(io); await h.ready; h.bin.push(file('a')); await h.flush();
  await h.clear(); assert.strictEqual(h.bin.length, 0); assert.strictEqual(io.rows.size, 0);
});
t('wiring: the store loads before app.js, app.js uses it, the setting exists, and reset and profile deletion clear it', () => {
  const html = read('index.html'); assert.ok(html.indexOf('js/core/trash-store.js') > -1 && html.indexOf('js/core/trash-store.js') < html.indexOf('js/core/app.js'));
  assert.ok(/'\/js\/core\/trash-store\.js'/.test(read('sw.js')));
  const app = read('js/core/app.js');
  assert.ok((app.match(/window\.recycleBin = window\.openRecycleBin\(/g) || []).length === 2, 'both places that build the bin');
  assert.ok(!/recycleBin = window\.createPersistentArray/.test(app));
  assert.ok(/CodeMiniTrash\.clear\(w\.db\)/.test(app), 'deleting a profile window');
  const sp = read('js/core/settings-profile.js');
  assert.ok(/trashRetentionDays: 30/.test(sp) && /data-setting="trashRetentionDays"/.test(sp) && /getPrefixedKey\('trashRetentionDays'\)/.test(sp));
  assert.ok((sp.match(/CodeMiniTrash\.clear\(/g) || []).length === 3, 'Factory Reset (profile and native) and Clear Trash on Exit');
  assert.ok(/h\.ready\.then\(\(\) => \{ if \(current === h && h\.bin\.length && typeof W\.renderStacks/.test(read('js/core/trash-store.js')), 'the Stacks view is redrawn when the bin has loaded');
  assert.ok(/enableTrashBin/.test(sp) && /clearTrashOnExit/.test(sp), 'the existing settings are still there');
});

(async () => { for (const [name, fn] of queue) { await fn(); n++; console.log('  ok', name); } console.log(n + ' trash-store checks passed'); })().catch((e) => { console.error(e); process.exit(1); });
