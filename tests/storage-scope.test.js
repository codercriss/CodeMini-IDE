// Factory Reset through the registry (js/core/storage-registry.js: ownedByWindow, ownedByDb, planClear, clearScope; UI/UX specs, feature 31, risk 2).
// A reset removes exactly what the registry says belongs to the window / database, never what merely contains its id. Also the ratchet: every storage key
// the source code builds must be claimed by a registry area, so a new key cannot slip past a reset.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const R = require('../js/core/storage-registry.js');
const root = path.join(__dirname, '..');
let n = 0; const t = (name, fn) => { fn(); n++; console.log('  ok', name); };
const SETTINGS = ['fontSize', 'theme', 'autoSave', 'trashRetentionDays', 'keepOffline', 'extTheme', 'explorerDefaultView', 'helpFeedbackDraft'];
const store = (keys) => { const m = new Map(keys.map((k) => [k, 'v'])); return { get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null, getItem: (k) => (m.has(k) ? m.get(k) : null), removeItem: (k) => { m.delete(k); }, setItem: (k, v) => { m.set(k, v); }, keys: () => [...m.keys()].sort() }; };

// every shape, for window "win_1" (db CodeMiniDB_p1, workspace CodeMiniDB_WS_5_win_1), a look-alike window "win_10", and the native window
const mine = ['codemini_win_1_fontSize', 'codemini_win_1_extensions', 'codemini_win_1_keepOffline', 'codemini_win_1_extTheme', 'codemini_win_1_helpFeedbackDraft', 'codemini_win_1_explorerDefaultView',
  'codemini_ui_state_win_1', 'codemini_activity_state_win_1', 'codemini_nowisland_state_win_1', 'codemini_preview_state_win_1', 'codemini_sidebar_width_win_1', 'codemini_bottom_panel_height_win_1', 'codemini_split_ratio_win_1', 'codemini_timeline_height_win_1',
  'codemini_session_win_1', 'codemini_recently_closed_win_1', 'codemini_search_store_win_1', 'codemini_vault_win_1', 'codemini_vaultcfg_win_1', 'codemini_vaultguard_win_1', 'codemini_member_since_win_1',
  'codemini_git_gh_profile_win_1', 'codemini_git_gh_token_win_1', 'codemini_git_gh_tokenenc_win_1', 'codemini_console_win_1_python', 'codemini-term-win_1-state-0', 'codemini_trust_records_win_1', 'codemini_trust_banner_dismissed_win_1',
  'codemini_git_branches_CodeMiniDB_p1', 'codemini_git_reflog_main_CodeMiniDB_p1', 'codemini_recycle_bin_CodeMiniDB_p1', 'codemini_quickopen_recent_CodeMiniDB_p1',
  'codemini_git_branches_CodeMiniDB_WS_5_win_1', 'codemini_recycle_bin_CodeMiniDB_WS_5_win_1', 'codemini_quickopen_recent_CodeMiniDB_WS_5_win_1'];
const lookalike = ['codemini_win_10_fontSize', 'codemini_ui_state_win_10', 'codemini_session_win_10', 'codemini_git_gh_tokenenc_win_10', 'codemini_activitylog_win_10', 'codemini_username_win_10', 'codemini_console_win_10_python', 'codemini-term-win_10-state-0', 'codemini_git_branches_CodeMiniDB_p10', 'codemini_recycle_bin_CodeMiniDB_p10', 'codemini_git_branches_CodeMiniDB_WS_6_win_10', 'codemini_trust_records_win_10'];
const nativeKeys = ['codemini_fontSize', 'codemini_theme', 'codemini_extensions', 'codemini_keepOffline', 'codemini_ui_state_win_default', 'codemini_session_win_default', 'codemini_vault_win_default', 'codemini_git_gh_tokenenc_win_default', 'codemini_git_branches_CodeMiniDB', 'codemini_recycle_bin_CodeMiniDB', 'codemini_git_branches_CodeMiniDB_WS_7', 'codemini_trust_records_main', 'codemini_keybindings', 'codemini_snippets', 'codemini_timeline_open', 'codemini_diff_view', 'codemini_notifications', 'codemini_git_gh_profile', 'codemini-term-win_default-state-0'];
const registry = ['codemini_windows', 'codemini_active_window', 'codemini_profile_states'];
const outside = ['somebody_elses_key', 'theme_pref'];

t('a window\'s keys are recognised by exact owner, in every shape the app writes', () => {
  mine.filter((k) => !/CodeMiniDB/.test(k)).forEach((k) => assert.ok(R.ownedByWindow(k, 'win_1', SETTINGS), 'win_1 owns ' + k));
  lookalike.filter((k) => !/CodeMiniDB/.test(k)).forEach((k) => assert.ok(!R.ownedByWindow(k, 'win_1', SETTINGS), 'win_1 does not own ' + k));
});
t('a database\'s keys are recognised by exact owner', () => {
  assert.ok(R.ownedByDb('codemini_git_branches_CodeMiniDB_p1', 'CodeMiniDB_p1')); assert.ok(R.ownedByDb('codemini_git_reflog_main_CodeMiniDB_p1', 'CodeMiniDB_p1'));
  assert.ok(R.ownedByDb('codemini_recycle_bin_CodeMiniDB_p1', 'CodeMiniDB_p1')); assert.ok(R.ownedByDb('codemini_quickopen_recent_CodeMiniDB_p1', 'CodeMiniDB_p1'));
  assert.ok(!R.ownedByDb('codemini_git_branches_CodeMiniDB_p10', 'CodeMiniDB_p1'), 'p10 is not p1');
  assert.ok(!R.ownedByDb('codemini_git_branches_CodeMiniDB_WS_5_win_1', 'CodeMiniDB_p1'));
  assert.ok(!R.ownedByDb('codemini_git_gh_tokenenc_win_1', 'CodeMiniDB_p1'), 'a window\'s token is not a database\'s');
  assert.ok(!R.ownedByDb('codemini_git_branches_CodeMiniDB_p1', 'CodeMiniDB'), 'the native database does not own a profile\'s keys');
});
t('resetting a profile removes exactly its keys: its window, its database and its workspaces, and nothing of the look-alike window or the native one', () => {
  const s = store([...mine, ...lookalike, ...nativeKeys, ...registry, ...outside]);
  const r = R.clearScope(s, 'profile', { win: 'win_1', dbs: ['CodeMiniDB_p1', 'CodeMiniDB_WS_5_win_1'] }, SETTINGS);
  assert.deepStrictEqual(s.keys().filter((k) => mine.includes(k)), [], 'every one of its keys is gone');
  assert.deepStrictEqual(s.keys().filter((k) => !mine.includes(k)), [...lookalike, ...nativeKeys, ...registry, ...outside].sort(), 'everything else is untouched');
  assert.strictEqual(r.removed.length, mine.length);
});
t('a profile\'s orphaned workspace-database keys go too: a workspace database of a profile ends with _<its window id>, even when the workspace record is already gone', () => {
  const s = store(['codemini_git_branches_CodeMiniDB_WS_5_win_1', 'codemini_recycle_bin_CodeMiniDB_WS_5_win_1', 'codemini_git_branches_CodeMiniDB_WS_6_win_10', 'codemini_git_branches_CodeMiniDB_WS_7_zwin_1', 'codemini_git_branches_CodeMiniDB_WS_8']);
  R.clearScope(s, 'profile', { win: 'win_1', dbs: ['CodeMiniDB_p1'] }, SETTINGS);
  assert.deepStrictEqual(s.keys(), ['codemini_git_branches_CodeMiniDB_WS_6_win_10', 'codemini_git_branches_CodeMiniDB_WS_7_zwin_1', 'codemini_git_branches_CodeMiniDB_WS_8'].sort(), 'only the exact _win_1 suffix: not win_10, not zwin_1, not a native workspace');
});
t('resetting the native window removes its keys and the shared ones, and keeps the registry, every profile window\'s keys, and what is not CodeMini\'s', () => {
  const profiles = [{ id: 'win_1', db: 'CodeMiniDB_p1' }, { id: 'win_10', db: 'CodeMiniDB_p10' }];
  const s = store([...mine, ...lookalike, ...nativeKeys, ...registry, ...outside]);
  const r = R.clearScope(s, 'native', { profiles }, SETTINGS);
  assert.deepStrictEqual(s.keys().filter((k) => nativeKeys.includes(k)), [], 'the native window\'s keys are gone');
  assert.deepStrictEqual(s.keys(), [...mine, ...lookalike, ...registry, ...outside].sort(), 'profile windows, the registry and other sites\' keys stay');
  assert.strictEqual(r.removed.length, nativeKeys.length);
});
t('a key nobody claims is kept by a profile reset (and reported), and kept by a native reset when it carries a profile\'s id (the cautious old behaviour)', () => {
  const s = store(['codemini_mystery_win_1', 'codemini_mystery', ...registry]);
  const p = R.clearScope(s, 'profile', { win: 'win_1', dbs: ['CodeMiniDB_p1'] }, SETTINGS);
  assert.deepStrictEqual(p.removed, []); assert.deepStrictEqual(p.unclaimedNear, ['codemini_mystery_win_1'], 'reported, so a test or the Storage page can show it');
  const s2 = store(['codemini_mystery_win_1', 'codemini_mystery', ...registry]);
  const q = R.clearScope(s2, 'native', { profiles: [{ id: 'win_1', db: 'CodeMiniDB_p1' }] }, SETTINGS);
  assert.deepStrictEqual(s2.keys(), ['codemini_active_window', 'codemini_mystery_win_1', 'codemini_profile_states', 'codemini_windows'], 'the unknown one with an id stays, the other goes');
  assert.deepStrictEqual(q.protectedUnknown, ['codemini_mystery_win_1']);
});
t('planClear changes nothing; it only says what would go', () => {
  const s = store([...mine]); const plan = R.planClear(s, 'profile', { win: 'win_1', dbs: ['CodeMiniDB_p1', 'CodeMiniDB_WS_5_win_1'] }, SETTINGS);
  assert.strictEqual(plan.remove.length, mine.length); assert.strictEqual(s.length, mine.length);
});
t('it never touches the secret keys of another window, and the device key is not a localStorage key at all', () => {
  const s = store(['codemini_git_gh_tokenenc_win_2', 'codemini_vault_win_2', 'codemini_git_gh_tokenenc_win_1']);
  R.clearScope(s, 'profile', { win: 'win_1', dbs: [] }, SETTINGS);
  assert.deepStrictEqual(s.keys(), ['codemini_git_gh_tokenenc_win_2', 'codemini_vault_win_2']);
});

// ---- the ratchet: every key the code builds is claimed ----
const NOT_KEYS = new Set(['codemini-config', 'codemini-device:v1:', 'codemini-keys-backup-', 'codemini-lock:v1', 'codemini-page:', 'codemini-pack', 'codemini-premium', 'codemini-grid-overlay', 'codemini-hot-css', 'codemini-layout-debug', 'codemini-layout-debug-on', 'codemini-preloader-styles', 'codemini-source-control-log-', 'codemini-vault', 'codemini-vault:v1', 'codemini_archive_', 'codemini_export_', 'codemini-', 'codemini_', 'codemini_${winId}_', 'codemini_${baseKey}', 'codemini_${key}', 'codemini_${winId}_${baseKey}', 'codemini_${winId}_${key}', 'codemini-premium-light']);
// not keys: names of downloaded files, and the device key's IndexedDB database name
const NOT_KEY_PREFIXES = ['codemini-keys-backup-', 'codemini_export_', 'codemini_archive_', 'codemini-source-control-log-', 'codemini_shield'];
function walk(d) { return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : [])); }
t('RATCHET: every storage key the source builds is claimed by a registry area (so no reset can miss one)', () => {
  const found = new Map();
  walk(path.join(root, 'js')).forEach((f) => {
    if (/storage-registry\.js$|storage-ui\.js$/.test(f)) return;
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/(['"`])(codemini[_-][A-Za-z0-9_\-${}.:*]*)/g)) { if (!found.has(m[2])) found.set(m[2], path.basename(f)); }
  });
  const unclaimed = [];
  for (const [lit, file] of found) {
    if (NOT_KEYS.has(lit) || NOT_KEY_PREFIXES.some((x) => lit.indexOf(x) === 0) || /^codemini-(static|dynamic)-/.test(lit)) continue;
    // a literal that ends where a variable part follows ("codemini_git_reflog_", "codemini_quickopen_recent_") stands for that prefix plus something
    let sample = lit.replace(/\$\{[^}]*\}?/g, 'W_1').replace(/\$\{[^}]*$/, 'W_1');
    if (/[_-]$/.test(sample)) sample += 'W_1';
    if (!R.classifyLocal(sample, SETTINGS)) unclaimed.push(lit + '  (' + file + ')');
  }
  assert.deepStrictEqual(unclaimed, [], 'these keys are built in the code but no registry area claims them');
});
console.log(n + ' storage-scope checks passed');
