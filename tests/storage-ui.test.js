// Settings > Storage (js/core/storage-ui.js; UI/UX specs, feature 31): the page described as data. The drawing is tested in a browser (tests/e2e/storage-ui.e2e.js).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const U = require('../js/core/storage-ui.js');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let n = 0; const t = (name, fn) => { fn(); n++; console.log('  ok', name); };
const MB = 1048576;
const row = (m, id) => { for (const s of m.sections) { const r = s.rows.find((x) => x.id === id); if (r) return r; } return null; };
const sec = (m, id) => m.sections.find((s) => s.id === id);
const base = (o) => Object.assign({ estimate: { usage: 86 * MB, quota: 1200 * MB }, persisted: true, canProtect: false, local: null, trash: { count: 0, bytes: 0 }, closed: 0, history: { days: 14, versions: 50 }, libraries: {}, deviceKey: 'present', vault: false, trustRecords: 0 }, o || {});

t('byte sizes read the way a person says them', () => {
  assert.deepStrictEqual([0, 512, 1024, 1536, 10 * 1024, MB, 86 * MB, 1.2 * 1024 * MB].map(U.fmtBytes), ['0 B', '512 B', '1.0 KB', '1.5 KB', '10 KB', '1.0 MB', '86 MB', '1.2 GB']);
});
t('usage says "Using 86 MB of 1.2 GB" and carries the percentage for the line', () => {
  const m = U.buildModel(base());
  assert.strictEqual(m.usage.text, 'Using 86 MB of 1.2 GB'); assert.strictEqual(m.usage.pct, 7); assert.strictEqual(m.usage.tone, 'ok');
});
t('the usage line turns warm at 80 percent and red at 95, like the existing storage alerts', () => {
  const at = (p) => U.buildModel(base({ estimate: { usage: p, quota: 100 } })).usage;
  assert.strictEqual(at(79).tone, 'ok'); assert.strictEqual(at(80).tone, 'warn'); assert.strictEqual(at(94).tone, 'warn'); assert.strictEqual(at(95).tone, 'bad'); assert.strictEqual(at(150).pct, 100, 'never past the end of the line');
});
t('a browser that does not report usage says so and draws an empty line', () => {
  const m = U.buildModel(base({ estimate: null })); assert.strictEqual(m.usage.pct, null); assert.ok(/does not report/.test(m.usage.text));
  assert.strictEqual(U.buildModel({}).usage.pct, null, 'and no input at all does not throw');
});
t('Protection: protected, not protected (with the action only when it can be asked), and unknown', () => {
  assert.deepStrictEqual(row(U.buildModel(base({ persisted: true })), 'protection').status, { word: 'Protected', tone: 'ok' });
  const np = row(U.buildModel(base({ persisted: false, canProtect: true })), 'protection');
  assert.deepStrictEqual(np.status, { word: 'Not protected', tone: 'warn' }); assert.strictEqual(np.action.id, 'protect'); assert.ok(/seven days/.test(np.text), 'Safari\'s seven days is explained');
  assert.strictEqual(row(U.buildModel(base({ persisted: false, canProtect: false })), 'protection').action, null, 'no button that cannot work');
  assert.strictEqual(row(U.buildModel(base({ persisted: null })), 'protection').status, null);
});
t('Database versions: all current, or the newer ones listed as read-only with both versions', () => {
  const ok = row(U.buildModel(base()), 'dbversions'); assert.deepStrictEqual(ok.status, { word: 'All current', tone: 'ok' });
  const m = U.buildModel(base({ dbVersions: { newer: [{ name: 'CodeMiniDB', found: 9, understood: 4 }, { name: 'CodeMiniTrash', found: 2, understood: 1 }] } }));
  const r = row(m, 'dbversions'); assert.deepStrictEqual(r.status, { word: '2 read-only', tone: 'warn' });
  assert.ok(/CodeMiniDB \(version 9; this CodeMini understands 4\)/.test(r.text) && /CodeMiniTrash/.test(r.text) && /read-only/.test(r.text) && /Update CodeMini/.test(r.text), r.text);
  assert.strictEqual(r.action, undefined, 'nothing to press: updating the app is the fix');
});
t('the small storage rows: its size, items over 256 KB, and keys nobody claims', () => {
  const L = { total: 5000, overKey: [], overBudget: false, unknown: [] };
  let m = U.buildModel(base({ local: L })); assert.deepStrictEqual(row(m, 'kv-total').status, { word: '4.9 KB', tone: 'ok' }); assert.strictEqual(row(m, 'kv-over'), null); assert.strictEqual(row(m, 'kv-unknown'), null);
  m = U.buildModel(base({ local: { total: 900000, overKey: [{ key: 'codemini_big', size: 300000 }], overBudget: false, unknown: ['codemini_a', 'codemini_b'] } }));
  assert.strictEqual(row(m, 'kv-total').status.tone, 'warn', 'warm at 80 percent of the budget');
  assert.ok(/codemini_big \(293 KB\)/.test(row(m, 'kv-over').text) && row(m, 'kv-over').status.tone === 'bad');
  assert.ok(/codemini_a, codemini_b/.test(row(m, 'kv-unknown').text));
  assert.deepStrictEqual(row(U.buildModel(base({ local: { total: 2 * MB, overKey: [], overBudget: true, unknown: [] } })), 'kv-total').status, { word: 'Over budget', tone: 'bad' });
  assert.strictEqual(sec(U.buildModel(base({ local: null })), 'kv'), undefined, 'no section when the report is not available');
  const many = U.buildModel(base({ local: { total: 1, overKey: [], overBudget: false, unknown: ['k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7'] } }));
  assert.ok(/and 2 more/.test(row(many, 'kv-unknown').text), 'a long list is cut, not dumped');
});
t('the Trash Bin row: empty has no button; with items it says how many, the limits, and arms a two-step confirm', () => {
  assert.strictEqual(row(U.buildModel(base()), 'trash').action, null);
  const r = row(U.buildModel(base({ trash: { count: 3, bytes: 4 * MB }, trashDays: 7 })), 'trash');
  assert.ok(/3 items, about 4\.0 MB/.test(r.text) && /100 items and 100 MB/.test(r.text) && /7 days/.test(r.text), r.text);
  assert.deepStrictEqual([r.action.id, r.action.label, r.action.danger], ['empty-trash', 'Empty Trash', true]); assert.ok(/3 items/.test(r.action.confirm));
  assert.ok(/1 item,/.test(row(U.buildModel(base({ trash: { count: 1, bytes: 10 } })), 'trash').text), 'singular');
});
t('every row that deletes something asks first, and says what it deletes', () => {
  const m = U.buildModel(base({ trash: { count: 2, bytes: 1 }, closed: 2, libraries: { word: 'Ready offline', caches: ['codemini-dynamic-v1'] } }));
  m.sections.forEach((s) => s.rows.forEach((r) => { if (r.action && r.action.danger) assert.ok((r.action.confirm && r.action.confirm.length > 10) || r.action.dialog, r.id + ' arms a confirm or opens the existing confirm window'); }));
  ['empty-trash', 'clear-history', 'clear-libraries'].forEach((id) => assert.ok(m.sections.some((s) => s.rows.some((r) => r.action && r.action.id === id)), id));
  assert.strictEqual(row(m, 'closed').action.danger, false, 'closing the recent-tabs list is not a danger');
});
t('Git history: a clean-up button that asks first, says what it removes, and shows when it last ran', () => {
  const r = row(U.buildModel(base()), 'git-gc');
  assert.deepStrictEqual([r.action.id, r.action.danger], ['clean-git', true]); assert.ok(/older than 14 days/.test(r.text) && /older than 14 days/.test(r.action.confirm) && /cannot be recovered/.test(r.action.confirm), r.action.confirm);
  assert.ok(!/Last cleaned/.test(r.text));
  const l = row(U.buildModel(base({ gitGc: { last: 1, ago: '2 days ago', removed: 3 } })), 'git-gc');
  assert.ok(/Last cleaned 2 days ago: removed 3 objects\./.test(l.text), l.text);
});
t('Hot exit backups: says what they are, lists the files with their age, warns before deleting, and covers off and nothing-kept', () => {
  const NOW = 1e12, DAY = 86400000;
  const none = row(U.buildModel(base({ hotExit: { on: true, items: [], now: NOW } })), 'hot-exit');
  assert.ok(/Nothing to restore/.test(none.text) && /brings it back if the page closes before you save/.test(none.text), none.text); assert.strictEqual(none.action, null);
  const off = row(U.buildModel(base({ hotExit: { on: false, items: [], now: NOW } })), 'hot-exit');
  assert.ok(/Hot exit is off/.test(off.text) && /Settings > Application/.test(off.text) && off.action === null);
  const items = [{ name: 'notes.txt', chars: 2048, time: NOW - 2 * DAY, mine: false }, { name: 'app.js', chars: 1000, time: NOW - 1000, mine: true }, { name: 'a.md', chars: 10, time: NOW - 9 * DAY, mine: false }, { name: 'b.md', chars: 10, time: NOW - 9 * DAY, mine: false }, { name: 'c.md', chars: 10, time: NOW - 9 * DAY, mine: false }];
  const r = row(U.buildModel(base({ hotExit: { on: true, items, now: NOW } })), 'hot-exit');
  assert.ok(/5 unsaved edits kept \(3\.0 KB\)/.test(r.text) && /notes\.txt \(2 days ago\)/.test(r.text) && /and 2 more/.test(r.text), r.text);
  assert.ok(/1 of these is in a tab that is open now/.test(r.text) && /come back when the file is opened again/.test(r.text), r.text);
  assert.deepStrictEqual([r.action.id, r.action.danger], ['clear-hotexit', true]);
  assert.ok(/Delete 5 unsaved edits/.test(r.action.confirm) && /lost unless/.test(r.action.confirm) && /notes\.txt/.test(r.action.confirm), r.action.confirm);
  const one = row(U.buildModel(base({ hotExit: { on: true, items: [items[0]], now: NOW } })), 'hot-exit'); assert.ok(/^1 unsaved edit kept/.test(one.text) && /Delete 1 unsaved edit\b/.test(one.action.confirm));
  const left = row(U.buildModel(base({ hotExit: { on: false, items: [items[0]], now: NOW } })), 'hot-exit'); assert.ok(left.action && /Hot exit is off now \(Settings > Application\), so no new ones are made\.$/.test(left.text) && (left.text.match(/Hot exit is off/g) || []).length === 1, 'leftovers can still be cleared when it is off, and it says so once: ' + left.text);
  assert.strictEqual(row(U.buildModel(base()), 'hot-exit'), null, 'no row when the module is not there');
});
t('Local History states the rule from the settings, and Recently closed says how many', () => {
  assert.ok(/Keeps 30 versions per file for 7 days/.test(row(U.buildModel(base({ history: { versions: 30, days: 7 } })), 'history').text));
  assert.ok(/1 version per file for 1 day/.test(row(U.buildModel(base({ history: { versions: 1, days: 1 } })), 'history').text));
  assert.ok(/2 tabs/.test(row(U.buildModel(base({ closed: 2 })), 'closed').text));
});
t('App cache: the clear button only when there is a cache, and a link to Manage components', () => {
  assert.strictEqual(row(U.buildModel(base({ libraries: {} })), 'libraries').action, null);
  const r = row(U.buildModel(base({ libraries: { word: 'Partly offline', caches: ['codemini-dynamic-v1'] } })), 'libraries');
  assert.strictEqual(r.action.id, 'clear-libraries'); assert.strictEqual(r.link.id, 'manage-components'); assert.ok(/^Partly offline\./.test(r.text));
});
t('Security data is informational: the vault and the device key cannot be cleared here', () => {
  const m = U.buildModel(base({ vault: true, deviceKey: 'present', trustRecords: 2 }));
  assert.strictEqual(row(m, 'vault').locked, true); assert.strictEqual(row(m, 'vault').action, undefined); assert.deepStrictEqual(row(m, 'vault').status, { word: 'Saved', tone: 'ok' });
  assert.strictEqual(row(m, 'devicekey').locked, true); assert.strictEqual(row(m, 'devicekey').action, undefined); assert.ok(/not removed by Factory Reset/.test(row(m, 'devicekey').text));
  assert.ok(/2 decisions/.test(row(m, 'trust').text));
  assert.strictEqual(row(U.buildModel(base({ vault: false })), 'vault').locked, false);
  ['present', 'missing', 'unsupported', 'unknown'].forEach((k) => assert.ok(row(U.buildModel(base({ deviceKey: k })), 'devicekey').status.word, k));
  assert.strictEqual(row(U.buildModel(base({ deviceKey: 'missing' })), 'devicekey').status.tone, 'warn');
});
t('Reset: "Reset this profile" opens the existing confirm window, and "Erase everything" needs the exact word typed', () => {
  const m = U.buildModel(base());
  const rp = row(m, 'reset-profile'); assert.deepStrictEqual([rp.action.id, rp.action.dialog, rp.action.danger], ['reset-profile', true, true]);
  assert.ok(/device key and the downloaded libraries are not touched/.test(rp.text), 'the scope is spelled out');
  const ea = row(m, 'erase-all'); assert.strictEqual(ea.typed.word, 'ERASE'); assert.strictEqual(ea.action, undefined, 'no one-press button');
  assert.ok(/cannot be recovered afterwards/.test(ea.text) && /all windows and profiles/.test(ea.text) && /device key/.test(ea.text) && /Export your work first/.test(ea.text));
  assert.strictEqual(ea.typed.word, require('../js/core/erase-all.js').WORD, 'the page and the eraser agree on the word');
});
t('the sections come in the spec\'s order', () => {
  assert.deepStrictEqual(U.buildModel(base({ local: { total: 1, overKey: [], overBudget: false, unknown: [] } })).sections.map((s) => s.id), ['usage', 'kv', 'recovery', 'cache', 'security', 'reset']);
});
t('the page draws with textContent only, and Settings, the scripts and the styles know about it', () => {
  const ui = read('js/core/storage-ui.js');
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(ui.replace(/\/\/.*$/gm, '')), 'no HTML built from text');
  const sp = read('js/core/settings-profile.js');
  assert.ok(/class="settings-sidebar-item" data-tab="storage"/.test(sp) && /class="settings-tab" data-tab="storage"/.test(sp), 'the sidebar item and the mobile tab');
  assert.ok(sp.indexOf('data-tab="application"') < sp.indexOf('data-tab="storage"') && sp.indexOf('data-tab="storage"') < sp.indexOf('data-tab="security"'), 'right after Application');
  assert.ok(/id="set-storage" data-section-label="Storage"/.test(sp) && /id="storageManager"/.test(sp));
  assert.ok(/tabId === 'storage' && window\.CodeMiniStorageUI/.test(sp), 'measured when the tab is shown');
  assert.ok(/storage-ui\.js/.test(read('index.html')) && /'\/js\/core\/storage-ui\.js'/.test(read('sw.js')) && /node tests\/storage-ui\.test\.js/.test(read('package.json')));
  const css = read('css/style.css'), th = read('css/themes.css');
  ['st-usage-line', 'st-usage-fill', 'st-status', 'st-btn', 'st-confirm-text', 'st-link', 'st-lock'].forEach((c) => assert.ok(css.includes('.' + c), c + ' has a rule'));
  assert.ok(/codemini-premium"\] \.st-usage-line/.test(th), 'the theme packs know the usage line');
});
console.log(n + ' storage-ui checks passed');
