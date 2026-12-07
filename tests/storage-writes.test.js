// The write ratchet (UI/UX specs, feature 31): the app's localStorage writes go through CodeMiniStorage.safeSet / safeSetStrict, except a short list of
// small fixed-size values. A new raw `localStorage.setItem(` in js/ fails this test until it is converted or listed here with a reason, and a conversion
// that lowers a count fails until the list is lowered too, so the list can only shrink.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
let n = 0; const t = (name, fn) => { fn(); n++; console.log('  ok', name); };
function walk(d) { return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : [])); }

// file (under js/) -> how many raw localStorage.setItem calls may remain, and why they are fine to leave
const RAW_OK = {
  'viewers/preview.js': [5, 'the preview reload mode, the preview state (small), and the previewed page\'s own localStorage shown in the storage inspector (the page\'s data, not CodeMini\'s)'],
  'core/settings-profile.js': [8, 'settings values and the theme cache, the profile date, and the window registry written by Reset (all small scalars or capped JSON)'],
  'core/app.js': [6, 'the window registry, profile states and the active window (small; losing them loudly is better than trimming around them)'],
  'core/script.js': [9, 'layout scalars (widths, heights, split ratio, activity bar), the explorer view, ui state, and the window registry'],
  'core/file-history.js': [3, 'a mode, a height and an open flag'],
  'core/my-keys.js': [3, 'the vault options, its guard record and the sidebar width (the vault record itself uses safeSetStrict)'],
  'core/now-island.js': [1, 'the Now Island open state and active tab'],
  'core/workspace-trust.js': [1, 'the window registry'],
  'core/diff-editor.js': [1, 'the diff view preference'],
  'core/app-alerts.js': [1, 'alert timers'],
  'core/offline.js': [1, 'a collapsed flag'],
  'core/extensions.js': [1, 'its own localStorage fallback, already capped at 256 KB'],
  'notebook/environments.js': [1, 'the preview preferences'],
  'git/git.js': [4, 'the old unsuffixed token migration (2), the token write\'s rollback, and the sidebar width'],
};
const ALLOWED = new Set(['core/storage-registry.js']);   // defines safeSet itself
// conservative: whole comment lines and a trailing " // ..." only (a "/*" or "//" inside a string or regex must not swallow real code)
const stripComments = (s) => s.split('\n').filter((l) => !/^\s*(\/\/|\/\*|\*)/.test(l)).map((l) => l.replace(/\s\/\/\s.*$/, '')).join('\n');

t('every raw localStorage.setItem left in js/ is on the list, and the counts match exactly (they can only go down)', () => {
  const found = {};
  walk(path.join(root, 'js')).forEach((f) => {
    const rel = path.relative(path.join(root, 'js'), f).replace(/\\/g, '/');
    if (ALLOWED.has(rel)) return;
    const c = (stripComments(fs.readFileSync(f, 'utf8')).match(/localStorage\.setItem\(/g) || []).length;
    if (c) found[rel] = c;
  });
  const expected = Object.fromEntries(Object.entries(RAW_OK).map(([k, v]) => [k, v[0]]));
  assert.deepStrictEqual(found, expected, 'a file gained or lost raw writes: convert the new one to CodeMiniStorage.safeSet, or lower the number here');
});
t('the writes that can grow go through safeSet or safeSetStrict', () => {
  const need = {
    'core/app.js': 'safeSet', 'core/editor.js': 'safeSet', 'core/search.js': 'safeSet', 'core/now-island.js': 'safeSet', 'core/quick-open.js': 'safeSet', 'core/snippets.js': 'safeSet',
    'core/keybindings.js': 'safeSet', 'core/tasks.js': 'safeSet', 'core/today.js': 'safeSet', 'core/offline.js': 'safeSet', 'core/workspace-trust.js': 'safeSet', 'core/help-feedback.js': 'safeSet',
    'terminal/terminal-window.js': 'safeSet', 'terminal/console.js': 'safeSet', 'terminal/terminal-git.js': 'safeSet', 'git/git.js': 'safeSetStrict', 'core/my-keys.js': 'safeSetStrict'
  };
  Object.entries(need).forEach(([f, fn]) => assert.ok(new RegExp('CodeMiniStorage\\.' + fn + '\\(').test(fs.readFileSync(path.join(root, 'js', f), 'utf8')), f + ' uses ' + fn));
});
t('the registry loads before everything that writes', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const at = (s) => html.indexOf('js/' + s);
  ['core/app.js', 'core/editor.js', 'core/now-island.js', 'git/git.js', 'core/my-keys.js'].forEach((f) => { assert.ok(at(f) > -1, f); assert.ok(at('core/storage-registry.js') < at(f), 'storage-registry.js before ' + f); });
});
t('the terminal and the console cap what they save, so their state cannot fill the store with output', () => {
  ['terminal/terminal-window.js', 'terminal/console.js'].forEach((f) => assert.ok(/CodeMiniStorage\.capState\(/.test(fs.readFileSync(path.join(root, 'js', f), 'utf8')), f + ' caps its saved state'));
});
console.log(n + ' storage-writes checks passed');
