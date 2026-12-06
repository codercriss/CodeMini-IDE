// Settings > Storage > YOUR WORK (js/core/work-storage.js): the rules that need no browser, and the page model that uses them.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const K = require('../js/core/work-storage.js');
const U = require('../js/core/storage-ui.js');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let n = 0; const t = (name, fn) => { fn(); n++; console.log('  ok', name); };
const MB = 1048576, DAY = 86400000, NOW = Date.UTC(2026, 10, 24);
const rec = (id, o) => Object.assign({ id, name: id, type: 'file', parentId: 'root', content: 'abcd', timestamp: NOW }, o);

t('sizes: text counts its length, base64 its decoded size, a blob or buffer its own size, folders nothing', () => {
  assert.strictEqual(K.sizeOf(rec('a', { content: 'hello' })), 5);
  assert.strictEqual(K.sizeOf(rec('b', { encoding: 'base64', content: 'aGVsbG8h' })), 6);
  assert.strictEqual(K.sizeOf(rec('c', { content: { byteLength: 42 } })), 42); assert.strictEqual(K.sizeOf(rec('d', { content: { size: 7 } })), 7);
  assert.strictEqual(K.sizeOf(rec('e', { type: 'folder', content: 'x' })), 0); assert.strictEqual(K.sizeOf(null), 0); assert.strictEqual(K.sizeOf(rec('f', { content: undefined })), 0);
});
t('measure counts files and folders apart, adds sizes, finds the newest change and the locked ones', () => {
  const m = K.measure([rec('f1', { content: 'xx', timestamp: NOW - 5 * DAY }), rec('f2', { content: 'yyy', isLocked: true, timestamp: NOW - DAY }), rec('d', { type: 'folder', timestamp: NOW - 9 * DAY })]);
  assert.deepStrictEqual(m, { files: 2, folders: 1, bytes: 5, last: NOW - DAY, locked: 1 });
  assert.deepStrictEqual(K.measure([]), { files: 0, folders: 0, bytes: 0, last: 0, locked: 0 }); assert.deepStrictEqual(K.measure(null), { files: 0, folders: 0, bytes: 0, last: 0, locked: 0 });
});
t('in the window\'s own database the workspace records are not counted as files', () => {
  const m = K.measure([rec('f', { content: 'abc' }), rec('ws', { type: 'workspace', content: 'zzzzzz' })], { skipTypes: ['workspace'] });
  assert.strictEqual(m.files, 1); assert.strictEqual(m.bytes, 3);
});
t('the ZIP plan keeps the folder tree, with paths', () => {
  const p = K.zipPlan([rec('d', { type: 'folder', name: 'src' }), rec('a', { name: 'main.js', parentId: 'd' }), rec('b', { name: 'README.md' }), rec('e', { type: 'folder', name: 'empty' })], ['root']);
  assert.deepStrictEqual(p.entries.map((e) => e.path).sort(), ['README.md', 'empty/', 'src/', 'src/main.js']);
  assert.strictEqual(p.lockedSkipped, 0); assert.ok(p.entries.find((e) => e.path === 'src/main.js').record.id === 'a');
});
t('inside a workspace the top level is its own id as well as root, and an orphan is put at the top rather than lost', () => {
  const p = K.zipPlan([rec('a', { name: 'a.txt', parentId: 'WS' }), rec('b', { name: 'b.txt', parentId: 'root' }), rec('c', { name: 'lost.txt', parentId: 'gone' })], ['root', 'WS']);
  assert.deepStrictEqual(p.entries.map((e) => e.path).sort(), ['a.txt', 'b.txt', 'lost.txt']);
});
t('locked files are skipped and counted, never put in a ZIP as empty files', () => {
  const p = K.zipPlan([rec('a', { name: 'secret.txt', isLocked: true }), rec('b', { name: 'ok.txt' })], ['root']);
  assert.deepStrictEqual(p.entries.map((e) => e.path), ['ok.txt']); assert.strictEqual(p.lockedSkipped, 1);
});
t('names that repeat in one folder are made distinct; slashes in a name cannot make a path', () => {
  const p = K.zipPlan([rec('a', { name: 'x.txt' }), rec('b', { name: 'X.txt' }), rec('c', { name: '../evil/..' }), rec('d', { name: '' })], ['root']);
  const paths = p.entries.map((e) => e.path);
  assert.strictEqual(new Set(paths.map((x) => x.toLowerCase())).size, paths.length, 'all distinct'); assert.ok(paths.every((x) => !x.includes('/') && !x.includes('\\')), paths); assert.ok(paths.includes('untitled'));
});
t('a corrupt parent loop and workspace records in the root cannot hang or leak into the ZIP', () => {
  const a = rec('a', { type: 'folder', name: 'A', parentId: 'b' }), b = rec('b', { type: 'folder', name: 'B', parentId: 'a' });
  const p = K.zipPlan([a, b, rec('w', { type: 'workspace', name: 'WS' })], ['root'], { skipTypes: ['workspace'] });
  assert.ok(p.entries.every((e) => e.path !== 'WS/'), 'the workspace record is not a folder in the window\'s ZIP');
});
t('"last changed" is said the way a person says it', () => {
  const a = (d) => K.ago(NOW - d * DAY, NOW);
  assert.deepStrictEqual([K.ago(0, NOW), a(0), a(1), a(2), a(30), a(45), a(60), a(400), a(800)], ['never', 'today', 'yesterday', '2 days ago', '30 days ago', '1 month ago', '2 months ago', '1 year ago', '2 years ago']);
});
t('the file name is the workspace name and the date, and safe', () => {
  assert.strictEqual(K.fileNameFor('My Project', NOW), 'My-Project-2026-11-24.zip'); assert.strictEqual(K.fileNameFor('a/b', NOW), 'a_b-2026-11-24.zip'); assert.strictEqual(K.fileNameFor('', NOW), 'untitled-2026-11-24.zip');
});

// ---- the page model ----
const base = (o) => Object.assign({ estimate: { usage: 1, quota: 100 }, persisted: true, local: null, trash: { count: 0, bytes: 0 }, closed: 0, history: {}, libraries: {}, deviceKey: 'present', vault: false, trustRecords: 0 }, o || {});
const work = (items, measured) => ({ items, measured: measured || {}, now: NOW });
const ITEMS = [{ id: 'root', name: 'Files in this window', root: true, open: false }, { id: 'ws1', name: 'Shop', root: false, open: true }, { id: 'ws2', name: 'Blog', root: false, open: false }];
const row = (m, id) => { for (const s of m.sections) { const r = s.rows.find((x) => x.id === id); if (r) return r; } return null; };
t('YOUR WORK comes right after Usage, with a Measure row and one row per workspace, the window\'s own files first', () => {
  const m = U.buildModel(base({ work: work(ITEMS) }));
  assert.deepStrictEqual(m.sections.map((s) => s.id).slice(0, 2), ['usage', 'work']);
  assert.deepStrictEqual(m.sections[1].rows.map((r) => r.id), ['work-measure', 'work-root', 'work-ws1', 'work-ws2']);
  assert.strictEqual(m.sections[1].title, 'Your work');
});
t('before measuring it says so and offers to measure; after, it shows files, size and last change, and offers to measure again', () => {
  let m = U.buildModel(base({ work: work(ITEMS) }));
  assert.ok(/Not measured yet/.test(row(m, 'work-ws1').text)); assert.strictEqual(row(m, 'work-measure').actions[0].label, 'Measure sizes');
  m = U.buildModel(base({ work: work(ITEMS, { root: { ok: true, files: 3, folders: 1, bytes: 2048, last: NOW - DAY, locked: 0 }, ws1: { ok: true, files: 120, folders: 9, bytes: 4 * MB, last: NOW - 3 * DAY, locked: 2 }, ws2: { ok: false, error: 'blocked' } }) }));
  assert.strictEqual(row(m, 'work-ws1').text, '120 files, 4.0 MB, last changed 3 days ago. 2 locked files are left out of an export.');
  assert.strictEqual(row(m, 'work-root').text, '3 files, 2.0 KB, last changed yesterday.');
  assert.ok(/could not be read/i.test(row(m, 'work-ws2').text) && /blocked/.test(row(m, 'work-ws2').text));
  assert.strictEqual(row(m, 'work-measure').actions[0].label, 'Measure again');
});
t('every item can be exported; a workspace can be deleted, the window\'s own files cannot, and delete asks first, naming it', () => {
  const m = U.buildModel(base({ work: work(ITEMS, { ws1: { ok: true, files: 120, folders: 9, bytes: 4 * MB, last: NOW, locked: 0 } }) }));
  ['work-root', 'work-ws1', 'work-ws2'].forEach((id) => assert.strictEqual(row(m, id).actions.find((a) => a.id === 'export-work').arg, id.slice(5)));
  assert.strictEqual(row(m, 'work-root').actions.find((a) => a.id === 'delete-work'), undefined, 'no delete for the window\'s own files');
  const del = row(m, 'work-ws1').actions.find((a) => a.id === 'delete-work');
  assert.deepStrictEqual([del.arg, del.danger], ['ws1', true]); assert.ok(/Delete "Shop" and its 120 files for good\?/.test(del.confirm) && /Export it first/.test(del.confirm), del.confirm);
  assert.ok(/Delete "Blog" for good\?/.test(row(m, 'work-ws2').actions.find((a) => a.id === 'delete-work').confirm), 'without a count when not measured');
});
t('the workspace that is open says so, and with no workspaces only the window\'s own files are listed', () => {
  const m = U.buildModel(base({ work: work(ITEMS) })); assert.ok(/open now/i.test(row(m, 'work-ws1').title)); assert.ok(!/open now/i.test(row(m, 'work-ws2').title));
  const one = U.buildModel(base({ work: work([ITEMS[0]]) })); assert.deepStrictEqual(one.sections[1].rows.map((r) => r.id), ['work-measure', 'work-root']);
  assert.strictEqual(U.buildModel(base()).sections.find((s) => s.id === 'work'), undefined, 'no section when the module is not there');
});
t('wiring: the script is loaded before the page, precached, tested; the page asks it for everything', () => {
  const html = read('index.html'); assert.ok(html.indexOf('js/core/work-storage.js') > -1 && html.indexOf('js/core/work-storage.js') < html.indexOf('js/core/storage-ui.js'));
  assert.ok(/'\/js\/core\/work-storage\.js'/.test(read('sw.js')) && /node tests\/work-storage\.test\.js/.test(read('package.json')));
  const ui = read('js/core/storage-ui.js'); ['measureAll', 'exportZip', 'deleteWorkspace'].forEach((f) => assert.ok(new RegExp('CodeMiniWork\\.' + f).test(ui), f));
  assert.ok(!/innerHTML/.test(read('js/core/work-storage.js')));
  assert.ok(/indexedDB\.open\(name\)/.test(read('js/core/work-storage.js')), 'it reads without a version number, so it can never create or upgrade a database');
});
console.log(n + ' work-storage checks passed');
