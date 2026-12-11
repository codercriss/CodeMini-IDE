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
t('the e-mail goes with the name: the old default address until a name is chosen, then name@codemini.local', () => {
  const nat = { id: 'win_default', profile: false }, prof = { id: 'win_77', profile: true };
  assert.strictEqual(U.emailFor('user_local', nat), 'user@codemini.local', 'unchanged default for the native window');
  assert.strictEqual(U.emailFor('profile_user_77', prof), 'profile_user_77@codemini.local', 'unchanged default for a profile window');
  assert.strictEqual(U.emailFor('ada_dev', nat), 'ada_dev@codemini.local'); assert.strictEqual(U.emailFor('Work.Me', prof), 'Work.Me@codemini.local');
  assert.strictEqual(U.emailFor('', nat), 'user@codemini.local', 'nothing valid falls back to the default');
});
t('custom() is the chosen name or nothing, so things that have their own default can tell "chosen" from "default"', () => {
  assert.strictEqual(U.customFrom('ada_dev', { id: 'win_default', profile: false }), 'ada_dev');
  assert.strictEqual(U.customFrom('user_local', { id: 'win_default', profile: false }), null, 'the default name is not a choice');
  assert.strictEqual(U.customFrom(null, { id: 'win_1', profile: true }), null); assert.strictEqual(U.customFrom('<b>', { id: 'win_1', profile: true }), null);
  assert.strictEqual(U.customFrom('profile_user_1', { id: 'win_1', profile: true }), null);
});
t('a change is announced to the rest of the app, and the initials come from the name', () => {
  const src = read('js/core/username.js');
  assert.ok(/CustomEvent\('codemini:username-changed'/.test(src), 'it announces a saved name');
  const P = require('../js/core/profile-page.js');
  assert.strictEqual(P.initials('ada_dev'), 'AD'); assert.strictEqual(P.initials('user_local'), 'UL'); assert.strictEqual(P.initials('ada'), 'A'); assert.strictEqual(P.initials('Work.Me'), 'WM'); assert.strictEqual(P.initials(''), '?');
});
t('who else follows the name: Source Control (name, e-mail, commits) and the terminal prompt, through this module', () => {
  const g = read('js/git/git.js'); const gp = g.slice(g.indexOf('function gitGetLocalProfile('), g.indexOf('function gitGithubNoreplyEmail('));
  assert.ok(/window\.CodeMiniUsername/.test(gp) && /U \? U\.get\(w\)/.test(gp) && /U\.emailFor\(username, w\)/.test(gp), 'Source Control asks the username module');
  assert.ok(/codemini:username-changed/.test(g), 'and redraws when the name changes');
  const tw = read('js/terminal/terminal-window.js');
  assert.ok(/get userName\(\)[^}]*CodeMiniUsername\.custom\(\)[^}]*'user'/.test(tw), 'the terminal prompt and whoami use a chosen name, and keep "user" otherwise');
  assert.ok(/codemini:username-changed/.test(tw) && /term-user/.test(tw));
});
t('wiring: the key has a registry owner, the script is loaded and tested, and it writes through the safe writer', () => {
  assert.strictEqual(R.classifyLocal('codemini_username_win_1').id, 'username'); assert.ok(R.ownedByWindow('codemini_username_win_1', 'win_1') && !R.ownedByWindow('codemini_username_win_10', 'win_1'));
  assert.ok(!R.find('username').inExport);
  assert.ok(/js\/core\/username\.js/.test(read('index.html')) && /'\/js\/core\/username\.js'/.test(read('sw.js')) && /node tests\/username\.test\.js/.test(read('package.json')));
  assert.ok(/CodeMiniStorage\.safeSet\(/.test(read('js/core/username.js')));
});
console.log(n + ' username checks passed');
