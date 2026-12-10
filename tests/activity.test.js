// Profile activity (js/core/activity.js): a small per-window record of how many things you did each day (saves, creations, commits, runs) and the pure
// rules that turn it into the dot grid on the Profile page. Local only; never exported; cleared by a reset of its window.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const A = require('../js/core/activity.js');
const R = require('../js/core/storage-registry.js');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let n = 0; const t = (name, fn) => { fn(); n++; console.log('  ok', name); };
const at = (y, m, d, h) => new Date(y, m - 1, d, h == null ? 12 : h).getTime();      // local noon: no daylight-saving edge in any time zone
const NOW = at(2026, 11, 25);                                                       // a Wednesday

t('a day is named by the local calendar date', () => {
  assert.strictEqual(A.dayKey(at(2026, 11, 24)), '2026-11-24'); assert.strictEqual(A.dayKey(at(2026, 1, 5, 0)), '2026-01-05'); assert.strictEqual(A.dayKey(at(2026, 12, 31, 23)), '2026-12-31');
});
t('an event adds one to its kind on its day; the kinds are kept apart', () => {
  const s = A.emptyState(); A.addEvent(s, 'edit', at(2026, 11, 24)); A.addEvent(s, 'edit', at(2026, 11, 24)); A.addEvent(s, 'commit', at(2026, 11, 24)); A.addEvent(s, 'run', at(2026, 11, 25)); A.addEvent(s, 'create', at(2026, 11, 25));
  assert.deepStrictEqual(s.days['2026-11-24'], [2, 0, 1, 0]); assert.deepStrictEqual(s.days['2026-11-25'], [0, 1, 0, 1]);
  assert.strictEqual(A.total(s.days['2026-11-24']), 3);
  assert.strictEqual(A.addEvent(s, 'nonsense', NOW), false, 'an unknown kind counts for nothing'); assert.strictEqual(s.days['2026-11-25'].length, 4);
});
t('only the last 400 days are kept', () => {
  const s = A.emptyState(); A.addEvent(s, 'edit', at(2024, 1, 1)); A.addEvent(s, 'edit', NOW);
  A.prune(s, NOW); assert.deepStrictEqual(Object.keys(s.days), ['2026-11-25']);
  const s2 = A.emptyState(); A.addEvent(s2, 'edit', NOW - 399 * 86400000); A.prune(s2, NOW); assert.strictEqual(Object.keys(s2.days).length, 1, 'day 399 is still in');
});
t('levels: no activity is 0, and the rest spread over 1 to 4 by how close to the busiest day they are', () => {
  assert.deepStrictEqual([0, 1, 2, 3, 4, 5, 8, 12].map((c) => A.levelFor(c, 12)), [0, 1, 1, 1, 2, 2, 3, 4]);
  assert.deepStrictEqual([0, 1].map((c) => A.levelFor(c, 1)), [0, 4], 'one event on the busiest day is the top level');
  assert.strictEqual(A.levelFor(5, 0), 0, 'with nothing recorded there is nothing to scale by');
});
t('the grid is whole weeks, Monday to Sunday, the last column holding today, and days after today are empty and marked', () => {
  const s = A.emptyState(); A.addEvent(s, 'edit', at(2026, 11, 24)); A.addEvent(s, 'edit', at(2026, 11, 24)); A.addEvent(s, 'commit', at(2026, 11, 25)); A.addEvent(s, 'run', at(2026, 11, 10));
  const g = A.buildGrid(s.days, { now: NOW, weeks: 8 });
  assert.strictEqual(g.columns.length, 8); assert.ok(g.columns.every((c) => c.length === 7));
  const last = g.columns[7]; assert.strictEqual(last[0].date, '2026-11-23', 'the week starts on Monday'); assert.strictEqual(last[2].date, '2026-11-25'); assert.ok(last[2].today && !last[1].today);
  assert.deepStrictEqual(last.map((c) => c.future), [false, false, false, true, true, true, true]);
  assert.strictEqual(last[1].count, 2); assert.strictEqual(last[2].count, 1); assert.strictEqual(last[1].level, 4, '2 is the busiest day'); assert.strictEqual(last[2].level, 2);
  assert.strictEqual(g.columns[0][0].date, '2026-10-05', 'eight weeks back');
  assert.deepStrictEqual([g.total, g.activeDays, g.max], [4, 3, 2]);
});
t('the grid only counts the weeks it shows; earlier activity is not in its total', () => {
  const s = A.emptyState(); A.addEvent(s, 'edit', at(2026, 1, 10)); A.addEvent(s, 'edit', NOW);
  const g = A.buildGrid(s.days, { now: NOW, weeks: 4 }); assert.strictEqual(g.total, 1);
});
t('month labels sit over the first full column of each month', () => {
  const g = A.buildGrid({}, { now: NOW, weeks: 20 });
  assert.ok(g.months.length >= 4); assert.ok(g.months.every((m, i) => i === 0 || m.col > g.months[i - 1].col));
  assert.deepStrictEqual(g.months.map((m) => m.label).slice(-2), ['Oct', 'Nov']);
  assert.ok(g.months.every((m) => g.columns[m.col][0].date.slice(8) <= '07' || m.col === 0), 'a label is at the column where the month starts');
});
t('streaks: the longest run of active days, and the current one (today may still be empty)', () => {
  const s = A.emptyState(); [at(2026, 11, 20), at(2026, 11, 21), at(2026, 11, 22), at(2026, 11, 24), at(2026, 11, 25), at(2026, 11, 1), at(2026, 11, 2)].forEach((x) => A.addEvent(s, 'edit', x));
  assert.deepStrictEqual(A.streaks(s.days, NOW), { longest: 3, current: 2 });
  const t2 = A.emptyState(); A.addEvent(t2, 'edit', at(2026, 11, 24)); assert.strictEqual(A.streaks(t2.days, NOW).current, 1, 'yesterday still counts while today is not over');
  const t3 = A.emptyState(); A.addEvent(t3, 'edit', at(2026, 11, 20)); assert.strictEqual(A.streaks(t3.days, NOW).current, 0);
  assert.deepStrictEqual(A.streaks({}, NOW), { longest: 0, current: 0 });
});
t('a dot says what happened that day, in words', () => {
  const g = A.buildGrid({ '2026-11-24': [2, 0, 1, 0] }, { now: NOW, weeks: 2 });
  const cell = g.columns[1][1];
  assert.strictEqual(A.describeCell(cell, { locale: 'en-US' }), '3 contributions on Tue, Nov 24, 2026: 2 saves, 1 commit');
  assert.strictEqual(A.describeCell(g.columns[0][0], { locale: 'en-US' }), 'No contributions on Mon, Nov 16, 2026');
  assert.strictEqual(A.describeCell({ date: '2026-11-26', count: 0, future: true }, { locale: 'en-US' }), '');
  assert.strictEqual(A.describeCell({ date: '2026-11-24', count: 1, kinds: [0, 1, 0, 0] }, { locale: 'en-US' }), '1 contribution on Tue, Nov 24, 2026: 1 creation');
});
t('how many weeks fit: as many as the width allows, between 12 and 53', () => {
  assert.strictEqual(A.weeksFor(300, 12, 4), 19); assert.strictEqual(A.weeksFor(900, 12, 4), 53); assert.strictEqual(A.weeksFor(100, 12, 4), 12); assert.strictEqual(A.weeksFor(0, 12, 4), 53, 'unknown width: the full year');
});
t('seeding from files: each file counts once on the day it was last changed, marked as seeded, and the dates are not made up', () => {
  const s = A.seedFromRecords([{ type: 'file', timestamp: at(2026, 11, 20) }, { type: 'file', timestamp: at(2026, 11, 20) }, { type: 'folder', timestamp: at(2026, 11, 21) }, { type: 'workspace', timestamp: at(2026, 11, 22) }, { type: 'file' }, { type: 'file', timestamp: 'x' }, null], NOW);
  assert.deepStrictEqual(s.days, { '2026-11-20': [2, 0, 0, 0] }); assert.strictEqual(s.seeded, true);
  assert.deepStrictEqual(A.seedFromRecords([], NOW).days, {});
  assert.deepStrictEqual(A.seedFromRecords([{ type: 'file', timestamp: at(2020, 1, 1) }], NOW).days, {}, 'older than the kept range');
});
t('a state read back from storage is checked: wrong shapes become empty, bad days are dropped', () => {
  assert.deepStrictEqual(A.normalize(null).days, {}); assert.deepStrictEqual(A.normalize('x').days, {}); assert.deepStrictEqual(A.normalize({ days: 5 }).days, {});
  const s = A.normalize({ v: 1, days: { '2026-11-24': [1, 2, 3, 4], 'bad': [1], '2026-11-25': 'x', '2026-11-26': [-5, 'a', 2.7, 1e9] } });
  assert.deepStrictEqual(Object.keys(s.days), ['2026-11-24', '2026-11-26']); assert.deepStrictEqual(s.days['2026-11-26'], [0, 0, 2, 100000], 'negative, text and fractions become safe whole numbers; huge ones are capped');
});
t('the recording hooks are where saving, creating, committing and running happen, and the Profile page uses the new module', () => {
  assert.ok(/window\.CodeMiniActivity\.record\('edit', \{ key: fileId \}\)/.test(read('js/core/editor.js')), 'saves');
  assert.ok(/window\.CodeMiniActivity\.record\('run'\)/.test(read('js/core/editor.js')), 'runs');
  assert.strictEqual((read('js/core/app.js').match(/CodeMiniActivity\.record\('create'\)/g) || []).length, 2, 'creations (several at once, and one)');
  assert.ok(/CodeMiniActivity\.record\('commit'\)/.test(read('js/git/git.js')), 'commits');
  const sp = read('js/core/settings-profile.js');
  assert.ok(/getProfileHTML = \(\) => window\.CodeMiniProfilePage\.html\(\)/.test(sp) && (sp.match(/mountProfile\(/g) || []).length >= 2, 'the page is built by the new module and mounted in both places');
  assert.ok(!/Sign Up|Log In/.test(sp.slice(sp.indexOf('const getProfileHTML'), sp.indexOf('const getProfileHTML') + 600)), 'no Sign Up or Log In left in the profile builder');
  assert.ok(!/profile-auth-buttons/.test(read('css/style.css') + read('css/themes.css')), 'and no styles for the old buttons');
});
t('wiring: the key has a registry owner (so a reset clears it and an export never carries it), and the script is loaded and tested', () => {
  assert.ok(R.classifyLocal('codemini_activitylog_win_1')); assert.strictEqual(R.classifyLocal('codemini_activitylog_win_1').id, 'activity');
  assert.ok(R.ownedByWindow('codemini_activitylog_win_1', 'win_1') && !R.ownedByWindow('codemini_activitylog_win_10', 'win_1'));
  assert.ok(!R.find('activity').inExport && R.find('activity').sensitivity === 'personal');
  assert.ok(/js\/core\/activity\.js/.test(read('index.html')) && /'\/js\/core\/activity\.js'/.test(read('sw.js')) && /node tests\/activity\.test\.js/.test(read('package.json')));
  assert.ok(/CodeMiniStorage\.safeSet\(/.test(read('js/core/activity.js')), 'it writes through the safe writer');
});
console.log(n + ' activity checks passed');
