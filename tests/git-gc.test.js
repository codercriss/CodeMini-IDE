// Git cleanup (js/git/git-gc.js; UI/UX specs, feature 31: "garbage collection of objects unreachable from any branch or the reflog and older than 14 days").
// The planner is pure: it decides what may go. Safety first: reachable through parents from ANY branch, tag, reflog entry, merge / rebase / remote-tracking
// state is kept; an unreachable object younger than the grace period is kept; and with no roots at all it refuses to delete anything (a repo whose refs
// could not be read must never look like "everything is garbage").
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const G = require('../js/git/git-gc.js');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let n = 0; const t = (name, fn) => { fn(); n++; console.log('  ok', name); };
const DAY = 86400000, NOW = Date.UTC(2026, 10, 24);
const sha = (c) => c.repeat(40);
const commit = (parents, ageDays, extra) => Object.assign({ message: 'm', timestamp: NOW - ageDays * DAY, parents: parents || [], files: [] }, extra);
const A = sha('a'), B = sha('b'), C = sha('c'), D = sha('d'), E = sha('e'), F = sha('f'), X = sha('1'), Y = sha('2');

t('nothing is removed when everything is reachable from a branch', () => {
  const objects = { [A]: commit([], 90), [B]: commit([A], 60), [C]: commit([B], 1) };
  const p = G.planGc({ objects, roots: [C], now: NOW });
  assert.deepStrictEqual(p.remove, []); assert.strictEqual(p.refused, null); assert.strictEqual(p.keep.size, 3);
});
t('an unreachable object older than 14 days is removed; one younger than that, or exactly 14 days old, is kept', () => {
  const objects = { [A]: commit([], 40), [B]: commit([A], 1), [C]: commit([], 30), [D]: commit([], 13), [E]: commit([], 14), [F]: commit([], 14.001) };
  const p = G.planGc({ objects, roots: [B], now: NOW });
  assert.deepStrictEqual(p.remove.sort(), [C, F].sort(), 'only the ones strictly older than 14 days');
  assert.ok(p.keep.has(D) && p.keep.has(E) && p.keep.has(A) && p.keep.has(B));
});
t('the grace period can be changed', () => {
  const objects = { [A]: commit([], 1), [B]: commit([], 10) };
  assert.deepStrictEqual(G.planGc({ objects, roots: [A], now: NOW, days: 7 }).remove, [B]);
  assert.deepStrictEqual(G.planGc({ objects, roots: [A], now: NOW, days: 30 }).remove, []);
});
t('an old commit kept alive only by a reflog entry is kept, with its whole history behind it', () => {
  const objects = { [A]: commit([], 200), [B]: commit([A], 190), [C]: commit([B], 180), [D]: commit([], 100) };
  const p = G.planGc({ objects, roots: [D, C], now: NOW });   // D is a branch; C was a branch tip before a hard reset and is only in the reflog
  assert.deepStrictEqual(p.remove, []);
});
t('a merge keeps both parents, and a commit reachable by two routes is kept once', () => {
  const objects = { [A]: commit([], 90), [B]: commit([A], 80), [C]: commit([A], 80), [D]: commit([B, C], 70), [E]: commit([], 90) };
  const p = G.planGc({ objects, roots: [D], now: NOW });
  assert.deepStrictEqual(p.remove, [E]); assert.strictEqual(p.keep.size, 4);
});
t('a parent loop in corrupt data cannot hang it, and a parent that is not stored is ignored', () => {
  const objects = { [A]: commit([B], 90), [B]: commit([A, X], 90), [C]: commit([], 90) };
  const p = G.planGc({ objects, roots: [A], now: NOW });
  assert.deepStrictEqual(p.remove, [C]);
});
t('a root that is not one of our objects (a remote branch tip) is ignored, not an error', () => {
  const objects = { [A]: commit([], 90), [B]: commit([], 90) };
  const p = G.planGc({ objects, roots: [A, X, null, undefined, 5], now: NOW });
  assert.deepStrictEqual(p.remove, [B]);
});
t('an object with no timestamp is never removed (its age is unknown)', () => {
  const objects = { [A]: { parents: [] }, [B]: commit([], 90) };
  assert.deepStrictEqual(G.planGc({ objects, roots: [B], now: NOW }).remove, []);
});
t('SAFETY: with no roots at all it refuses to remove anything, and says why', () => {
  const objects = { [A]: commit([], 90), [B]: commit([A], 80) };
  const p = G.planGc({ objects, roots: [], now: NOW });
  assert.deepStrictEqual(p.remove, []); assert.strictEqual(p.refused, 'no-roots');
  assert.strictEqual(G.planGc({ objects, roots: [X, Y], now: NOW }).refused, 'no-roots', 'roots that match no object are no roots');
  assert.strictEqual(G.planGc({ objects: {}, roots: [], now: NOW }).refused, null, 'an empty repository has nothing to refuse');
});
t('roots are collected from refs, tags (a sha or an object), the reflog and the in-progress states, and ignore what is not an object sha', () => {
  const objects = { [A]: commit([], 1), [B]: commit([], 1), [C]: commit([], 1), [D]: commit([], 1), [E]: commit([], 1), [F]: commit([], 1) };
  const repo = { refs: { main: A, dev: B, empty: null }, tags: { v1: C, v2: { sha: D, message: 'x' } }, stash: [{ id: 's1', files: [] }] };
  const reflog = [{ id: 'rl1', ts: 1, branch: 'main', from: E, to: A, reason: 'commit' }];
  const merge = { ours: F, theirs: 'not-a-sha', conflicts: ['a.txt'] };
  const roots = G.collectRoots({ repo, states: [reflog, merge, { path: 'abc' }, 'plain string'], objects });
  assert.deepStrictEqual([...roots].sort(), [A, B, C, D, E, F].sort());
  assert.deepStrictEqual([...G.collectRoots({ repo: null, states: [], objects })], []);
  assert.deepStrictEqual([...G.collectRoots({ repo: { refs: { main: X } }, states: [], objects })], [], 'a sha that is not stored is not a root');
});
t('which keys are scanned for roots: the Git state of that database, not the log, config or staged list', () => {
  assert.ok(G.isRootStateKey('codemini_git_reflog_main_CodeMiniDB', 'CodeMiniDB'));
  assert.ok(G.isRootStateKey('codemini_git_mergestate_CodeMiniDB', 'CodeMiniDB') && G.isRootStateKey('codemini_git_rebasestate_CodeMiniDB', 'CodeMiniDB'));
  assert.ok(G.isRootStateKey('codemini_git_remotetrack_main_CodeMiniDB', 'CodeMiniDB') && G.isRootStateKey('codemini_git_remoteBranch_CodeMiniDB', 'CodeMiniDB'));
  assert.ok(!G.isRootStateKey('codemini_git_log_CodeMiniDB', 'CodeMiniDB') && !G.isRootStateKey('codemini_git_config_CodeMiniDB', 'CodeMiniDB') && !G.isRootStateKey('codemini_git_staged_CodeMiniDB', 'CodeMiniDB'));
  assert.ok(!G.isRootStateKey('codemini_git_reflog_main_CodeMiniDB_p1', 'CodeMiniDB'), 'another database\'s keys are not this one\'s');
  assert.ok(!G.isRootStateKey('codemini_git_repo_CodeMiniDB', 'CodeMiniDB'), 'the repo key is read on its own (refs, tags), not scanned');
});
t('the summary of a run says how much went', () => {
  const objects = { [A]: commit([], 1), [B]: commit([], 90, { files: [{ path: 'x', content: 'y'.repeat(1000) }] }) };
  const p = G.planGc({ objects, roots: [A], now: NOW });
  assert.strictEqual(p.remove.length, 1); assert.ok(p.bytes > 1000 && p.bytes < 1300, p.bytes);
});
t('wiring: the file loads after git.js, is precached and tested, deletes only through the object store, and the page offers it', () => {
  const html = read('index.html'); assert.ok(html.indexOf('js/git/git-gc.js') > html.indexOf('js/git/git.js'));
  assert.ok(/'\/js\/git\/git-gc\.js'/.test(read('sw.js')) && /node tests\/git-gc\.test\.js/.test(read('package.json')));
  const gc = read('js/git/git-gc.js'); assert.ok(/transaction\('gitobjects', 'readwrite'\)[\s\S]{0,120}\.delete\(/.test(gc), 'it deletes from the gitobjects store');
  assert.ok(!/localStorage\.removeItem|\.clear\(\)/.test(gc.replace(/\/\/.*$/gm, '')), 'and never removes keys or clears a store');
  const ui = read('js/core/storage-ui.js'); assert.ok(/'clean-git'/.test(ui) && /CodeMiniGitGc\.run/.test(ui));
  assert.ok(/codemini_git_gc_last_\{win\}/.test(read('js/core/storage-registry.js')), 'the last-run time has a registry owner');
});
console.log(n + ' git-gc checks passed');
