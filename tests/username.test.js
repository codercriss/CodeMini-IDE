// The username on the Profile page (js/core/username.js): editable per window, with rules a person can understand and a check that no two windows end up with the
// same name. Stored under codemini_username_<window>; a window that never set one shows the name it always had (user_local, or profile_user_<id>).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const U = require('../js/core/username.js');
const R = require('../js/core/storage-registry.js');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let n = 0; const t = (name, fn) => { fn(); n++; console.log('  ok', name); };

t('names that are fine', () => {
  ['ada', 'Ada.Lovelace', 'a_b-c.d', 'user_1', 'x'.repeat(32), '007', 'Zoë'.replace('ë', 'e')].forEach((v) => { const r = U.validate(v, []); assert.ok(r.ok, v); assert.strictEqual(r.value, v); });
});
t('what is typed is trimmed before it is judged and saved', () => {
  const r = U.validate('  ada  ', []); assert.ok(r.ok); assert.strictEqual(r.value, 'ada');
});
t('too short, too long and empty each say so, in plain words', () => {
  ['', '   ', 'ab', 'a'].forEach((v) => { const r = U.validate(v, []); assert.ok(!r.ok && /3 to 32 characters/.test(r.error), JSON.stringify(v)); });
  const long = U.validate('x'.repeat(33), []); assert.ok(!long.ok && /3 to 32 characters/.test(long.error));
});
t('only letters, numbers, dots, dashes and underscores, starting with a letter or number', () => {
  ['has space', 'with@at', 'emoji😀x', 'ünïcode', '.dot', '-dash', '_under', 'a/b', 'a\\b', 'tab\there', '<b>x</b>'].forEach((v) => { const r = U.validate(v, []); assert.ok(!r.ok && /letters, numbers/.test(r.error), v); });
  assert.ok(U.validate('ok.name', []).ok);
});
t('another window\'s name is refused, case-insensitively, and your own is allowed', () => {
  const r = U.validate('Ada', ['ada', 'bob']); assert.ok(!r.ok && /another window/i.test(r.error));
  assert.ok(!U.validate('BOB', ['ada', 'bob']).ok);
  assert.ok(U.validate('carol', ['ada', 'bob']).ok);
});
t('the default names are the ones the page has always shown', () => {
  assert.strictEqual(U.defaultFor({ id: 'win_default', profile: false }), 'user_local');
  assert.strictEqual(U.defaultFor({ id: 'win_1795322076', profile: true }), 'profile_user_1795322076');
  assert.strictEqual(U.defaultFor({ id: 'weird', profile: true }), 'profile_user_000', 'an id without a number part still gets a name');
  assert.strictEqual(U.defaultFor(null), 'user_local');
});
t('which names the other windows use: their saved name, or their default, excluding this window', () => {
  const windows = [{ id: 'win_default', profile: false }, { id: 'win_1', profile: true }, { id: 'win_2', profile: true }];
  const saved = { win_2: 'bobby' };
  assert.deepStrictEqual(U.usedByOthers(windows, 'win_1', (id) => saved[id] || null).sort(), ['bobby', 'user_local']);
  assert.deepStrictEqual(U.usedByOthers(windows, 'win_default', (id) => saved[id] || null).sort(), ['bobby', 'profile_user_1']);
  assert.deepStrictEqual(U.usedByOthers([], 'x', () => null), []); assert.deepStrictEqual(U.usedByOthers(null, 'x', () => null), []);
  assert.deepStrictEqual(U.usedByOthers([{ id: 'win_1', profile: true }, null, {}], 'win_9', () => null), ['profile_user_1']);
});
t('a saved name that no longer passes the rules is ignored, so a damaged value cannot be shown', () => {
  assert.strictEqual(U.cleanStored('ada'), 'ada'); assert.strictEqual(U.cleanStored('  ada '), 'ada');
  assert.strictEqual(U.cleanStored('<script>'), null); assert.strictEqual(U.cleanStored(''), null); assert.strictEqual(U.cleanStored(null), null); assert.strictEqual(U.cleanStored(42), null);
});
t('wiring: the key has a registry owner, the script is loaded and tested, and it writes through the safe writer', () => {
  assert.strictEqual(R.classifyLocal('codemini_username_win_1').id, 'username'); assert.ok(R.ownedByWindow('codemini_username_win_1', 'win_1') && !R.ownedByWindow('codemini_username_win_10', 'win_1'));
  assert.ok(!R.find('username').inExport);
  assert.ok(/js\/core\/username\.js/.test(read('index.html')) && /'\/js\/core\/username\.js'/.test(read('sw.js')) && /node tests\/username\.test\.js/.test(read('package.json')));
  assert.ok(/CodeMiniStorage\.safeSet\(/.test(read('js/core/username.js')));
});
console.log(n + ' username checks passed');
