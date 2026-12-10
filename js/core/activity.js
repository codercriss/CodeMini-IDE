// Profile activity: a small per-window record of how many things you did each day (saves, creations, commits, runs), and the pure rules that turn it
// into the dot grid on the Profile page. It lives in localStorage under codemini_activitylog_<window> (about 400 days of four numbers: a few KB), is
// written through the storage registry's safe writer, is never part of an export, and is removed by a reset of its window.
//
// Honest limits: it counts from the day it was first used. On first use it is seeded once from the files' own "last changed" dates (each file counts once,
// on its last day), because nothing older was ever recorded; the page says so. Saves are counted at most once per file per ten minutes, so auto-save does
// not turn typing into hundreds of "contributions".
(function (root) {
    'use strict';
    const W = typeof window !== 'undefined' ? window : null;
    const KINDS = ['edit', 'create', 'commit', 'run'];
    const KIND_WORDS = { edit: ['save', 'saves'], create: ['creation', 'creations'], commit: ['commit', 'commits'], run: ['run', 'runs'] };
    const KEEP_DAYS = 400, MAX_PER_KIND = 100000, DAY = 86400000;
    const pad = (n) => (n < 10 ? '0' : '') + n;
    const dayKey = (ts) => { const d = new Date(ts); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
    const parseDay = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d, 12); };       // noon: no daylight-saving edge
    const addDays = (date, n) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + n, 12);

    const emptyState = () => ({ v: 1, days: {}, seeded: false });
    const total = (arr) => (arr || []).reduce((a, b) => a + (Number(b) || 0), 0);
    function addEvent(state, kind, ts) {
        const i = KINDS.indexOf(kind); if (i < 0) return false;
        const k = dayKey(ts == null ? Date.now() : ts);
        const row = state.days[k] || (state.days[k] = [0, 0, 0, 0]);
        if (row[i] < MAX_PER_KIND) row[i]++;
        return true;
    }
    function prune(state, now) {
        const cutoff = dayKey((now || Date.now()) - (KEEP_DAYS - 1) * DAY - 12 * 3600000);
        Object.keys(state.days).forEach((k) => { if (k < cutoff) delete state.days[k]; });
        return state;
    }
    // GitHub-like: 0 for nothing, then four steps by how close the day is to the busiest day shown.
    function levelFor(count, max) {
        if (!(count > 0) || !(max > 0)) return 0;
        const r = count / max; return r <= 0.25 ? 1 : r <= 0.5 ? 2 : r <= 0.75 ? 3 : 4;
    }
    function buildGrid(days, o) {
        o = o || {}; const now = o.now || Date.now(), weeks = Math.max(1, Math.min(60, o.weeks || 53));
        const today = new Date(now), todayKey = dayKey(now);
        const dow = (today.getDay() + 6) % 7;                                              // Monday = 0
        const start = addDays(new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12), -dow - (weeks - 1) * 7);
        const columns = []; let max = 0, sum = 0, active = 0;
        for (let w = 0; w < weeks; w++) {
            const col = [];
            for (let r = 0; r < 7; r++) {
                const d = addDays(start, w * 7 + r), k = dayKey(d.getTime()), future = k > todayKey;
                const kinds = (!future && days && days[k]) || null, count = kinds ? total(kinds) : 0;
                col.push({ date: k, count, kinds, future, today: k === todayKey, level: 0 });
                if (count > max) max = count; sum += count; if (count > 0) active++;
            }
            columns.push(col);
        }
        columns.forEach((col) => col.forEach((c) => { c.level = levelFor(c.count, max); }));
        const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], months = []; let lastMonth = -1;
        columns.forEach((col, i) => { const m = Number(col[0].date.slice(5, 7)) - 1, first = i === 0 || Number(col[0].date.slice(8)) <= 7; if (first && m !== lastMonth) { if (!(i === 0 && Number(col[0].date.slice(8)) > 7 && false)) months.push({ col: i, label: names[m] }); lastMonth = m; } });
        return { columns, months, max, total: sum, activeDays: active };
    }
    function streaks(days, now) {
        const keys = Object.keys(days || {}).filter((k) => total(days[k]) > 0).sort();
        let longest = 0, run = 0, prev = null;
        keys.forEach((k) => { if (prev && dayKey(addDays(parseDay(prev), 1).getTime()) === k) run++; else run = 1; if (run > longest) longest = run; prev = k; });
        const set = new Set(keys); let cur = 0, d = new Date(now || Date.now()); d = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12);
        if (!set.has(dayKey(d.getTime()))) d = addDays(d, -1);                             // today is not over yet: yesterday still counts
        while (set.has(dayKey(d.getTime()))) { cur++; d = addDays(d, -1); }
        return { longest, current: cur };
    }
    function describeCell(cell, o) {
        if (!cell || cell.future) return '';
        const loc = (o && o.locale) || undefined;
        const date = parseDay(cell.date).toLocaleDateString(loc, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
        if (!cell.count) return 'No contributions on ' + date;
        const parts = (cell.kinds || []).map((n, i) => (n ? n + ' ' + KIND_WORDS[KINDS[i]][n === 1 ? 0 : 1] : '')).filter(Boolean);
        return cell.count + ' contribution' + (cell.count === 1 ? '' : 's') + ' on ' + date + (parts.length ? ': ' + parts.join(', ') : '');
    }
    const weeksFor = (width, dot, gap) => (width > 0 ? Math.max(12, Math.min(53, Math.floor((width + gap) / (dot + gap)))) : 53);
    function seedFromRecords(records, now) {
        const s = emptyState(); s.seeded = true;
        (records || []).forEach((r) => { if (r && r.type === 'file' && Number(r.timestamp) > 0) addEvent(s, 'edit', Number(r.timestamp)); });
        prune(s, now); return s;
    }
    const DAYKEY = /^\d{4}-\d{2}-\d{2}$/;
    function normalize(raw) {
        const s = emptyState(); if (!raw || typeof raw !== 'object' || !raw.days || typeof raw.days !== 'object') return s;
        s.seeded = raw.seeded === true;
        Object.keys(raw.days).forEach((k) => {
            const row = raw.days[k]; if (!DAYKEY.test(k) || !Array.isArray(row)) return;
            s.days[k] = [0, 1, 2, 3].map((i) => { const x = Math.floor(Number(row[i])); return x > 0 ? Math.min(x, MAX_PER_KIND) : 0; });
        });
        return s;
    }

    const api = { KINDS, dayKey, emptyState, total, addEvent, prune, levelFor, buildGrid, streaks, describeCell, weeksFor, seedFromRecords, normalize };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (!W) return;

    // ---- browser ----
    const winId = () => { try { return localStorage.getItem('codemini_active_window') || 'win_default'; } catch (e) { return 'win_default'; } };
    const keyFor = (win) => 'codemini_activitylog_' + (win || winId());
    let state = null, stateWin = null, timer = null; const lastEdit = new Map();
    function load() {
        const w = winId(); if (state && stateWin === w) return state;
        let raw = null; try { raw = JSON.parse(localStorage.getItem(keyFor(w)) || 'null'); } catch (e) { raw = null; }
        state = normalize(raw); stateWin = w; state.__fresh = raw == null; return state;
    }
    function save() {
        clearTimeout(timer);
        timer = setTimeout(() => { try { const s = load(); prune(s, Date.now()); const out = { v: 1, days: s.days, seeded: s.seeded }; if (W.CodeMiniStorage) W.CodeMiniStorage.safeSet(keyFor(stateWin), JSON.stringify(out)); } catch (e) { /* activity is a convenience */ } }, 500);
    }
    // kind: edit | create | commit | run. opts.key: what the event is about; an edit of the same key counts once per ten minutes.
    function record(kind, opts) {
        try {
            if (W.__cmNoActivity) return false;
            const now = Date.now(), s = load();
            if (kind === 'edit' && opts && opts.key != null) { const k = stateWin + '|' + opts.key; if (lastEdit.has(k) && now - lastEdit.get(k) < 10 * 60000) return false; lastEdit.set(k, now); }
            const ok = addEvent(s, kind, now); if (ok) save(); return ok;
        } catch (e) { return false; }
    }
    // First use: nothing older than today was ever recorded, so the files' last-changed dates stand in once. Returns true when it seeded.
    async function seedIfNew() {
        const s = load(); if (!s.__fresh || !W.CodeMiniWork || !W.CodeMiniWork.readRecords) return false;
        s.__fresh = false;
        try {
            let all = []; for (const it of W.CodeMiniWork.items()) all = all.concat(await W.CodeMiniWork.readRecords(it.db, it.skipTypes));
            const seeded = seedFromRecords(all, Date.now()); const added = Object.keys(seeded.days);
            added.forEach((k) => { const row = s.days[k] || (s.days[k] = [0, 0, 0, 0]); row[0] += seeded.days[k][0]; });
            if (!added.length) return false;                 // nothing to seed from: say nothing about it, and look again next time
            s.seeded = true; save(); return true;
        } catch (e) { return false; }
    }
    W.CodeMiniActivity = Object.freeze(Object.assign({}, api, { record, seedIfNew, state: () => load(), grid: (o) => buildGrid(load().days, o), streaksNow: () => streaks(load().days, Date.now()), flush: () => { clearTimeout(timer); try { const s = load(); if (W.CodeMiniStorage) W.CodeMiniStorage.safeSet(keyFor(stateWin), JSON.stringify({ v: 1, days: s.days, seeded: s.seeded })); } catch (e) { /* ignore */ } } }));
})(typeof window !== 'undefined' ? window : globalThis);
