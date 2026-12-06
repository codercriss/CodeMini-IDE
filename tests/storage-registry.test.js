// The storage registry and safeSet (js/core/storage-registry.js; UI/UX specs, feature 31). Pure rules, with a fake Storage that fills up.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const R = require('../js/core/storage-registry.js');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let n = 0; const t = (name, fn) => { fn(); n++; console.log('  ok', name); };

// A Storage with a character budget, like the browser's: setItem throws QuotaExceededError when the total would pass it.
function fake(limit, init) {
  const m = new Map(Object.entries(init || {}));
  const size = () => [...m].reduce((s, [k, v]) => s + k.length + v.length, 0);
  return {
    get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null, getItem: (k) => (m.has(k) ? m.get(k) : null), removeItem: (k) => { m.delete(k); },
    setItem(k, v) { const old = m.has(k) ? k.length + m.get(k).length : 0; if (size() - old + k.length + String(v).length > limit) { const e = new Error('full'); e.name = 'QuotaExceededError'; throw e; } m.set(k, String(v)); },
    keys: () => [...m.keys()]
  };
}

console.log('the registry');
t('every area is well formed, unique, and frozen', () => {
  const ids = new Set();
  R.AREAS.forEach((a) => {
    assert.ok(a.id && !ids.has(a.id), 'unique id ' + a.id); ids.add(a.id);
    assert.ok(R.MEDIA.includes(a.medium) && R.SCOPES.includes(a.scope) && R.SENSITIVITY.includes(a.sensitivity), a.id + ' uses known words');
    assert.ok(a.name && a.holds, a.id + ' says what it is and holds');
    assert.ok(Object.isFrozen(a) && Object.isFrozen(a.limit), a.id + ' is frozen');
    if (a.trim) assert.ok(['clear', 'halve'].includes(a.trim) && a.order > 0, a.id + ' trims in a known way');
  });
  assert.ok(Object.isFrozen(R.AREAS));
});
t('secrets are never in an export and never trimmed to make room', () => {
  R.AREAS.filter((a) => a.sensitivity === 'secret').forEach((a) => assert.ok(!a.inExport && !a.trim, a.id));
  assert.strictEqual(R.find('github-token').sensitivity, 'secret');
  assert.strictEqual(R.find('device-key').survivesReset, true);
});
t('keys are recognised, the secret ones before the general Git state, and what nobody owns is unknown', () => {
  const c = (k, names) => { const a = R.classifyLocal(k, names); return a && a.id; };
  assert.strictEqual(c('codemini_git_gh_token'), 'github-token');
  assert.strictEqual(c('codemini_git_gh_tokenenc_win_2'), 'github-token');
  assert.strictEqual(c('codemini_git_gh_profile'), 'git-profile', 'the GitHub profile has its own area (a profile window owns its copy)');
  assert.strictEqual(c('codemini_git_reflog_CodeMiniDB'), 'git-state');
  assert.strictEqual(c('codemini_vault_win_default'), 'vault');
  assert.strictEqual(c('codemini_recycle_bin_CodeMiniDB'), 'trash-legacy', 'the old Trash key, which is only imported and removed now');
  assert.strictEqual(c('codemini_notifications'), 'notifications');
  assert.strictEqual(c('codemini_windows'), 'windows');
  assert.strictEqual(c('codemini_nowisland_state_win_default'), 'layout');
  assert.strictEqual(c('codemini_quote_favorites'), 'ext-ui');
  assert.strictEqual(c('codemini_today_collapsed'), 'ext-ui');
  assert.strictEqual(c('codemini_win_9_keepOffline'), 'ext-ui');
  assert.strictEqual(c('codemini_fontSize', ['fontSize']), 'settings', 'a setting by its name');
  assert.strictEqual(c('codemini_win_9_fontSize', ['fontSize']), 'settings', 'and with a window id in front');
  assert.strictEqual(c('codemini_fontSize'), null, 'settings are only known when the names are given');
  assert.strictEqual(c('codemini_made_up_key', ['fontSize']), null);
  assert.strictEqual(c('somebody_elses_key'), null);
});
t('every database the app keeps is named codemini..., which is the rule that keeps a native Factory Reset from deleting it wholesale', () => {
  R.AREAS.filter((a) => a.medium === 'idb').forEach((a) => (Array.isArray(a.name) ? a.name : [a.name]).forEach((nm) => assert.ok(/^codemini/i.test(nm.split('/')[0]), a.id + ' (' + nm + ') must start with "codemini" or the preview wipe will delete it')));
  const pv = read('js/viewers/preview.js');
  assert.ok(pv.includes("!(/^codemini/i.test(n) || n.startsWith('__cmd:'))"), 'wipePreviewStorage leaves every codemini... database alone in the native domain');
  assert.strictEqual(R.find('device-key').survivesReset, true, 'and the device key is registered as surviving a reset');
});
t('the Trash Bin is registered where it now lives, with the spec\'s limits, and the old key is not a place it is kept', () => {
  const tr = R.find('trash');
  assert.strictEqual(tr.medium, 'idb'); assert.strictEqual(tr.name, 'CodeMiniTrash/items');
  assert.deepStrictEqual([tr.limit.maxItems, tr.limit.maxBytes, tr.limit.maxAgeDays], [100, 100 * 1024 * 1024, 30]);
  const ts = read('js/core/trash-store.js');
  assert.ok(ts.includes("name: 'CodeMiniTrash'") && ts.includes("store: 'items'"), 'the registry names the database the code opens');
  const T = require('../js/core/trash-store.js');
  assert.deepStrictEqual([T.LIMITS.maxItems, T.LIMITS.maxBytes, T.LIMITS.defaultDays], [tr.limit.maxItems, tr.limit.maxBytes, tr.limit.maxAgeDays], 'the registry and the code agree');
  assert.ok(R.find('trash-legacy').trim === 'halve');
});
t('the Extensions list is registered where it now lives, with its limits', () => {
  const e = R.find('extensions');
  assert.strictEqual(e.medium, 'idb'); assert.strictEqual(e.name, 'CodeMiniExtensions/installed'); assert.strictEqual(e.limit.maxBytes, 3 * 1024 * 1024);
  assert.ok(read('js/core/extensions.js').includes("name: 'CodeMiniExtensions'"), 'the registry names the database the code opens');
});

console.log('the budget');
t('localReport finds a key over 256 KB, the site over 1 MB, and unknown codemini keys', () => {
  const s = fake(1e9, { codemini_windows: '[]', codemini_big_thing: 'x'.repeat(R.LOCAL_KEY_MAX + 1), codemini_mystery: '1', other_app: 'y' });
  const r = R.localReport(s, []);
  assert.deepStrictEqual(r.overKey.map((x) => x.key), ['codemini_big_thing']);
  assert.deepStrictEqual(r.unknown.sort(), ['codemini_big_thing', 'codemini_mystery']);
  assert.ok(!r.overBudget);
  assert.ok(R.localReport(fake(1e9, { codemini_windows: 'z'.repeat(R.LOCAL_SITE_MAX) }), []).overBudget);
  assert.strictEqual(r.keys[0].key, 'codemini_big_thing', 'biggest first');
});

console.log('safeSet');
t('it writes normally, and refuses a value over 256 KB without writing or throwing', () => {
  const s = fake(1e9); let failed = null;
  assert.deepStrictEqual(R.safeSet('codemini_a', { x: 1 }, { storage: s }), { ok: true, trimmed: [] });
  assert.strictEqual(s.getItem('codemini_a'), '{"x":1}');
  const r = R.safeSet('codemini_b', 'x'.repeat(R.LOCAL_KEY_MAX + 1), { storage: s, onFail: (x) => { failed = x; } });
  assert.strictEqual(r.ok, false); assert.strictEqual(r.reason, 'too-big'); assert.strictEqual(s.getItem('codemini_b'), null);
  assert.strictEqual(failed.reason, 'too-big', 'and says so');
});
t('when the store is full it trims expendable areas one at a time, in order, and stops as soon as the write fits', () => {
  const s = fake(450, { codemini_notifications: 'n'.repeat(80), codemini_recently_closed_w: 'r'.repeat(80), codemini_quickopen_recent_w: 'q'.repeat(80), codemini_recycle_bin_db: JSON.stringify(['a', 'b', 'c', 'd']), codemini_vault_w: 'SECRET'.repeat(10), codemini_ui_state_w: 'u'.repeat(20) });
  const r = R.safeSet('codemini_new', 'v'.repeat(140), { storage: s, onFail: () => {} });
  assert.strictEqual(r.ok, true); assert.deepStrictEqual(r.trimmed, ['notifications', 'recently-closed'], 'the first two were enough');
  assert.strictEqual(s.getItem('codemini_notifications'), null); assert.strictEqual(s.getItem('codemini_recently_closed_w'), null);
  assert.ok(s.getItem('codemini_quickopen_recent_w'), 'the next area was not touched');
  assert.ok(s.getItem('codemini_vault_w') && s.getItem('codemini_ui_state_w'), 'secrets and settings are never trimmed');
});
t('the old Trash key loses its older half first, not everything', () => {
  const s = fake(245, { codemini_recycle_bin_db: JSON.stringify(['old1', 'old2', 'new1', 'new2']) });
  const r = R.safeSet('codemini_new', 'v'.repeat(190), { storage: s, onFail: () => {} });
  assert.strictEqual(r.ok, true); assert.deepStrictEqual(r.trimmed, ['trash-legacy']);
  assert.deepStrictEqual(JSON.parse(s.getItem('codemini_recycle_bin_db')), ['new1', 'new2']);
});
t('when nothing expendable is left it fails with a reason, keeps what it did not trim, and raises one failure (never throws)', () => {
  const s = fake(120, { codemini_vault_w: 'S'.repeat(60) }); const seen = [];
  const r = R.safeSet('codemini_new', 'v'.repeat(100), { storage: s, onFail: (x, k) => seen.push([x.reason, k]) });
  assert.strictEqual(r.ok, false); assert.strictEqual(r.reason, 'quota'); assert.deepStrictEqual(seen, [['quota', 'codemini_new']]);
  assert.ok(s.getItem('codemini_vault_w'), 'the vault is intact');
  const e = fake(1e9); e.setItem = () => { throw new Error('SecurityError: blocked'); };
  assert.strictEqual(R.safeSet('k', 'v', { storage: e, onFail: () => {} }).reason, 'error', 'another error is reported, not retried');
});
t('it never trims the key it is writing', () => {
  const s = fake(250, { codemini_notifications: JSON.stringify(['a'.repeat(100)]) });
  const r = R.safeSet('codemini_notifications', JSON.stringify(['b'.repeat(250)]), { storage: s, onFail: () => {} });
  assert.strictEqual(r.ok, false, 'there is nothing else to trim, so it fails honestly');
  assert.ok(s.getItem('codemini_notifications'), 'and the old value is still there');
});

console.log('wiring');
t('the script is loaded, precached and in the test script', () => {
  assert.ok(/js\/core\/storage-registry\.js/.test(read('index.html')));
  assert.ok(/'\/js\/core\/storage-registry\.js'/.test(read('sw.js')));
  assert.ok(/node tests\/storage-registry\.test\.js/.test(read('package.json')));
});
console.log(n + ' storage-registry checks passed');
