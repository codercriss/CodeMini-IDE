// Git cleanup (UI/UX specs, feature 31: "garbage collection of objects unreachable from any branch or the reflog and older than 14 days, run from the
// Clean Up row and when idle"). Git objects only ever grew: a hard reset, an amend or a deleted branch leaves commits (with their full file content)
// behind forever. This removes the ones nothing can reach any more and that are old enough that nobody is about to want them back.
//
// What counts as reachable (and so is kept, with its whole history behind it): any branch tip, any tag, every sha in any branch's reflog, and every sha
// in the in-progress merge / rebase / remote-tracking state, followed through `parents`. What may be removed: an object that is none of those AND whose
// commit time is older than the grace period (14 days). Safety: with no roots at all it removes nothing (refs that could not be read must never make
// everything look like garbage), an object with no timestamp is never removed, and it only ever deletes rows of the `gitobjects` store.
//
// The planning is pure (exported for Node); the browser half gathers the roots from storage, deletes, and keeps the in-memory cache in step.
(function (root) {
    'use strict';
    const W = typeof window !== 'undefined' ? window : null;
    const DAY = 86400000, GRACE_DAYS = 14;
    const SHA = /^[0-9a-f]{40,64}$/;

    // Every sha-looking string anywhere inside `value` that is the name of a stored object.
    function shasIn(value, objects, out) {
        out = out || new Set();
        const seen = new Set();
        (function walk(v, depth) {
            if (depth > 12 || v == null) return;
            if (typeof v === 'string') { if (SHA.test(v) && Object.prototype.hasOwnProperty.call(objects, v)) out.add(v); return; }
            if (typeof v !== 'object' || seen.has(v)) return; seen.add(v);
            (Array.isArray(v) ? v : Object.values(v)).forEach((x) => walk(x, depth + 1));
        })(value, 0);
        return out;
    }
    // repo: { refs, tags, stash } as stored; states: other parsed state records (reflogs, merge / rebase / remote-tracking).
    function collectRoots(o) {
        const objects = o.objects || {}, roots = new Set();
        if (o.repo) { shasIn(o.repo.refs, objects, roots); shasIn(o.repo.tags, objects, roots); shasIn(o.repo.stash, objects, roots); }
        (o.states || []).forEach((st) => shasIn(st, objects, roots));
        return roots;
    }
    // Keys of this database's Git state that can name commits. The log, the config and the staged list cannot; the repo key is read on its own.
    const NOT_ROOT_STATE = ['log', 'config', 'staged', 'repo', 'gc_last'];
    function isRootStateKey(key, dbName) {
        key = String(key); const pre = 'codemini_git_', suf = '_' + dbName;
        if (key.indexOf(pre) !== 0 || key.length <= pre.length + suf.length || key.slice(-suf.length) !== suf) return false;
        const mid = key.slice(pre.length, key.length - suf.length);
        return NOT_ROOT_STATE.indexOf(mid) === -1;
    }
    function planGc(o) {
        const objects = o.objects || {}, now = o.now || Date.now(), days = o.days == null ? GRACE_DAYS : o.days;
        const all = Object.keys(objects);
        const roots = [...new Set((o.roots || []).filter((r) => typeof r === 'string' && Object.prototype.hasOwnProperty.call(objects, r)))];
        const out = { keep: new Set(), remove: [], bytes: 0, refused: null, scanned: all.length };
        if (all.length && !roots.length) { out.refused = 'no-roots'; all.forEach((s) => out.keep.add(s)); return out; }
        const stack = roots.slice();
        while (stack.length) {
            const s = stack.pop(); if (out.keep.has(s)) continue; out.keep.add(s);
            ((objects[s] && objects[s].parents) || []).forEach((p) => { if (Object.prototype.hasOwnProperty.call(objects, p) && !out.keep.has(p)) stack.push(p); });
        }
        const cutoff = now - days * DAY;
        all.forEach((s) => {
            if (out.keep.has(s)) return;
            const ts = Number(objects[s] && objects[s].timestamp);
            if (!ts || ts >= cutoff) { out.keep.add(s); return; }          // unknown age, or not older than the grace period
            out.remove.push(s);
            try { out.bytes += JSON.stringify(objects[s]).length; } catch (e) { /* size is only a report */ }
        });
        return out;
    }

    const api = { GRACE_DAYS, collectRoots, isRootStateKey, planGc, shasIn };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (!W || typeof indexedDB === 'undefined') return;

    // ---- browser ----
    const winId = () => { try { return localStorage.getItem('codemini_active_window') || 'win_default'; } catch (e) { return 'win_default'; } };
    const LAST_KEY = () => 'codemini_git_gc_last_' + winId();
    const isActive = (dbName) => { try { return typeof db !== 'undefined' && !!db && db.name === dbName; } catch (e) { return false; } };
    const openExisting = (name) => new Promise((resolve, reject) => {
        indexedDB.databases().then((l) => {
            if (!l.some((d) => d.name === name)) return resolve(null);               // never create a database just to clean it
            const r = indexedDB.open(name);
            r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
        }, reject);
    });
    const allObjects = (database) => new Promise((resolve) => {
        try {
            if (!database.objectStoreNames.contains('gitobjects')) return resolve({});
            const q = database.transaction('gitobjects', 'readonly').objectStore('gitobjects').getAll();
            q.onsuccess = () => { const o = {}; (q.result || []).forEach((r) => { o[r.sha] = r.commit; }); resolve(o); };
            q.onerror = () => resolve({});
        } catch (e) { resolve({}); }
    });
    const deleteShas = (database, shas) => new Promise((resolve, reject) => {
        const tx = database.transaction('gitobjects', 'readwrite'); const st = tx.objectStore('gitobjects');
        shas.forEach((s) => st.delete(s));
        tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error || new Error('aborted'));
    });
    const parse = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } };

    // Cleans one database. Returns { db, scanned, removed, bytes, refused } and never throws.
    async function gcDatabase(dbName, o) {
        o = o || {};
        const res = { db: dbName, scanned: 0, removed: 0, bytes: 0, refused: null, error: null };
        try {
            if (W.CodeMiniDbVersions && W.CodeMiniDbVersions.isReadOnly(dbName)) { res.refused = 'read-only'; return res; }
            const active = isActive(dbName);
            let conn = active ? db : await openExisting(dbName);
            if (!conn) return res;
            try {
                const objects = (active && typeof gitObjectCache !== 'undefined' && gitObjectCache.get(dbName)) || await allObjects(conn);
                const repo = parse('codemini_git_repo_' + dbName);
                const states = []; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (isRootStateKey(k, dbName)) states.push(parse(k)); }
                const plan = planGc({ objects, roots: [...collectRoots({ repo, states, objects })], now: o.now, days: o.days });
                res.scanned = plan.scanned; res.refused = plan.refused;
                if (!plan.remove.length) return res;
                await deleteShas(conn, plan.remove);
                if (active && typeof gitObjectCache !== 'undefined') {                // keep the in-memory copy in step so it is never flushed back
                    const cache = gitObjectCache.get(dbName), known = typeof gitObjectCacheKnownShas !== 'undefined' ? gitObjectCacheKnownShas.get(dbName) : null;
                    plan.remove.forEach((s) => { if (cache) delete cache[s]; if (known) known.delete(s); });
                }
                res.removed = plan.remove.length; res.bytes = plan.bytes;
            } finally { if (!active && conn) { try { conn.close(); } catch (e) { /* closed */ } } }
        } catch (e) { res.error = (e && e.message) || String(e); }
        return res;
    }
    const databases = () => {
        const out = []; try { out.push(cellActiveWindow.db); } catch (e) { out.push('CodeMiniDB'); }
        (W.workspacesList || []).filter((w) => w && w.type === 'workspace').forEach((w) => out.push(w.db || ('CodeMiniDB_WS_' + w.id)));
        return [...new Set(out)];
    };
    let running = null;
    // Cleans this window's root database and each of its workspaces, one after another.
    function run(o) {
        if (running) return running;
        running = (async () => {
            const results = []; for (const d of databases()) results.push(await gcDatabase(d, o));
            const sum = { databases: results.length, scanned: results.reduce((n, r) => n + r.scanned, 0), removed: results.reduce((n, r) => n + r.removed, 0), bytes: results.reduce((n, r) => n + r.bytes, 0), errors: results.filter((r) => r.error).map((r) => r.db + ': ' + r.error), refused: results.filter((r) => r.refused && r.refused !== 'read-only').map((r) => r.db), results };
            if (W.CodeMiniStorage && !(o && o.dry)) W.CodeMiniStorage.safeSet(LAST_KEY(), String(Date.now()));
            try { if (sum.removed && typeof gitLog === 'function') gitLog('gc', 'Removed ' + sum.removed + ' unreachable Git object' + (sum.removed === 1 ? '' : 's') + ' older than ' + GRACE_DAYS + ' days', 'info'); } catch (e) { /* the log is not required */ }
            return sum;
        })().finally(() => { running = null; });
        return running;
    }
    // When idle: at most once a day, a minute after the app has started.
    async function runIfDue(o) {
        let last = 0; try { last = Number(localStorage.getItem(LAST_KEY())) || 0; } catch (e) { last = 0; }
        if (!(o && o.force) && Date.now() - last < DAY) return null;
        return run(o);
    }
    const idle = (fn) => (typeof W.requestIdleCallback === 'function' ? W.requestIdleCallback(fn, { timeout: 30000 }) : setTimeout(fn, 0));
    if (!W.__cmNoIdleGc) setTimeout(() => idle(() => { runIfDue().catch(() => {}); }), 60000);
    W.CodeMiniGitGc = Object.freeze(Object.assign({}, api, { gcDatabase, run, runIfDue, databases, lastRun: () => { try { return Number(localStorage.getItem(LAST_KEY())) || 0; } catch (e) { return 0; } } }));
})(typeof window !== 'undefined' ? window : globalThis);
