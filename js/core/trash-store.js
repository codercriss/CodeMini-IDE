// The Trash Bin's storage (UI/UX specs, feature 31). It used to be a localStorage key holding full file records (megabytes for a notebook, in a
// store that is about 5 MB for the whole site); it is now IndexedDB, one record per deleted item, with the spec's limits: 100 items, 100 MB and
// 30 days (setting trashRetentionDays), pruned a whole deleted folder at a time so a folder never loses only some of its children.
//
// `window.recycleBin` stays what it was: a plain array (a Proxy) that the rest of the app reads and changes synchronously. The array lives in
// memory and is written behind, a few milliseconds after each change, and loaded from IndexedDB shortly after start-up. Rules it keeps:
//   - Items are added and removed, never edited in place (nothing in the app edits one; an edit would not be saved).
//   - A write that fails (a full disk, a blocked database) keeps the items in memory, retries with the next change, and raises one notification.
//   - The old localStorage key is imported once and removed only after its items are safely in IndexedDB.
// The pieces that do not need a browser (limits, folder families, the store with an injected `io`) are exported for Node tests.
(function (root) {
    'use strict';
    const W = typeof window !== 'undefined' ? window : null;
    const DAY = 86400000;
    const LIMITS = Object.freeze({ maxItems: 100, maxBytes: 100 * 1024 * 1024, defaultDays: 30, minDays: 1, maxDays: 365 });

    const sizeOf = (item) => 200 + (item && typeof item.content === 'string' ? item.content.length : (() => { try { return JSON.stringify(item && item.content || '').length; } catch (e) { return 0; } })());

    // Which items to drop so the bin fits its limits. Items are oldest first. Works on families: a deleted folder and everything under it that is
    // also in the bin go together. Order: older than `days`, then too many items, then too many bytes, oldest family first. The newest family is
    // never dropped (one huge file you just deleted must not vanish at once; it is over the limit, not lost).
    function planPrune(items, o) {
        const now = (o && o.now) || Date.now(), days = Math.min(LIMITS.maxDays, Math.max(LIMITS.minDays, (o && o.days) || LIMITS.defaultDays));
        const maxItems = (o && o.maxItems) || LIMITS.maxItems, maxBytes = (o && o.maxBytes) || LIMITS.maxBytes;
        const list = (items || []).filter((x) => x && typeof x === 'object');
        const byId = new Map(); list.forEach((x) => { if (x.id != null) byId.set(x.id, x); });
        const rootOf = (x) => { let cur = x, guard = 0; while (cur.parentId != null && byId.has(cur.parentId) && byId.get(cur.parentId) !== cur && guard++ < 1000) cur = byId.get(cur.parentId); return cur; };
        const fams = new Map();
        list.forEach((x, i) => {
            const r = rootOf(x), k = r.id != null ? 'id:' + r.id : 'obj:' + list.indexOf(r);
            if (!fams.has(k)) fams.set(k, { items: [], newest: 0, first: i, bytes: 0 });
            const f = fams.get(k); f.items.push(x); f.newest = Math.max(f.newest, Number(x.deletedAt) || now); f.first = Math.min(f.first, i); f.bytes += sizeOf(x);
        });
        let live = [...fams.values()].sort((a, b) => a.newest - b.newest || a.first - b.first);
        const dropped = [];
        const drop = (f) => { dropped.push(...f.items); live = live.filter((x) => x !== f); };
        live.filter((f) => f.newest < now - days * DAY).forEach(drop);      // by age, every family (even the only one)
        const count = () => live.reduce((n, f) => n + f.items.length, 0), bytes = () => live.reduce((n, f) => n + f.bytes, 0);
        while (live.length > 1 && count() > maxItems) drop(live[0]);
        while (live.length > 1 && bytes() > maxBytes) drop(live[0]);
        return dropped;
    }

    // The store. io = { loadAll(db) -> Promise<[{k, seq, item}]>, putMany(db, rows) -> Promise, deleteMany(db, keys) -> Promise, clear(db) -> Promise }.
    // legacy = { read() -> array|null, remove() } for the old localStorage key. opts.days() gives the retention setting.
    function createTrash(opts) {
        const db = opts.db, io = opts.io, legacy = opts.legacy || null, days = opts.days || (() => LIMITS.defaultDays), now = opts.now || Date.now, onFail = opts.onFail || (() => {});
        const delay = opts.delay == null ? 50 : opts.delay;
        const target = [];
        const meta = new WeakMap();           // item -> { k, seq }: what is already in (or on its way to) the database
        const synced = new Set();             // keys that are in the database
        let seq = 0, timer = null, queue = Promise.resolve(), failed = false, loading = true, pruned = [];

        const keyFor = (item) => {
            const base = db + '|' + (item.id != null ? item.id : 'x') + '|' + (item.deletedAt || 0);
            let k = base, n = 1; const taken = new Set([...synced]); target.forEach((x) => { const m = meta.get(x); if (m) taken.add(m.k); });
            while (taken.has(k)) k = base + '|' + (n++);
            return k;
        };
        function doSync() {
            clearTimeout(timer); timer = null;
            // limits first, so what is dropped is also deleted from the database in this same round
            const drop = planPrune(target, { now: now(), days: days() });
            if (drop.length) { const set = new Set(drop); for (let i = target.length - 1; i >= 0; i--) if (set.has(target[i])) target.splice(i, 1); pruned = pruned.concat(drop); }
            const rows = [], present = new Set();
            target.forEach((item) => {
                if (!item || typeof item !== 'object') return;
                let m = meta.get(item);
                if (!m) { m = { k: keyFor(item), seq: ++seq, fresh: true }; meta.set(item, m); }
                present.add(m.k);
                if (!synced.has(m.k) || m.fresh) rows.push({ k: m.k, db, seq: m.seq, item });
            });
            const gone = [...synced].filter((k) => !present.has(k));
            if (!rows.length && !gone.length) return Promise.resolve(true);
            queue = queue.then(async () => {
                try {
                    if (rows.length) await io.putMany(db, rows);
                    if (gone.length) await io.deleteMany(db, gone);
                    rows.forEach((r) => { synced.add(r.k); const m = meta.get(r.item); if (m) m.fresh = false; });
                    gone.forEach((k) => synced.delete(k));
                    failed = false; return true;
                } catch (e) {
                    if (!failed) { failed = true; try { onFail(e); } catch (x) { /* the alert must not break saving */ } }
                    return false;                       // the items stay in memory; the next change tries again
                }
            });
            return queue;
        }
        const save = () => { if (loading) return; clearTimeout(timer); timer = setTimeout(doSync, delay); };

        const bin = new Proxy(target, {
            set(t, prop, value) { t[prop] = value; if (!isNaN(prop) || prop === 'length') save(); return true; },
            deleteProperty(t, prop) { delete t[prop]; save(); return true; },
            get(t, prop) {
                const val = t[prop];
                if (typeof val === 'function') return function (...args) { const res = Array.prototype[prop].apply(t, args); save(); return res; };
                return val;
            }
        });

        const ready = (async () => {
            let rows = [], loaded = true;
            try { rows = (await io.loadAll(db)) || []; } catch (e) { loaded = false; try { onFail(e); } catch (x) { /* ignore */ } }
            rows.sort((a, b) => a.seq - b.seq);
            const items = rows.map((r) => { meta.set(r.item, { k: r.k, seq: r.seq, fresh: false }); synced.add(r.k); seq = Math.max(seq, r.seq); return r.item; });
            let old = null; try { old = legacy && legacy.read(); } catch (e) { old = null; }
            old = Array.isArray(old) ? old.filter((x) => x && typeof x === 'object') : [];
            // what was put in the bin while this loaded stays after what was already there
            target.unshift(...items, ...old);
            loading = false;
            if (!loaded) return;                         // no database: the bin works for this page only (the old key, if any, is left alone)
            const ok = await doSync();
            if (legacy && old.length && ok) { try { legacy.remove(); } catch (e) { /* it will be read again next time and found already imported */ } }
            else if (legacy && !old.length) { try { legacy.remove(); } catch (e) { /* ignore */ } }
        })();

        return {
            bin, ready,
            flush: () => doSync().then(() => queue),
            pruned: () => pruned.slice(),
            loading: () => loading,
            clear() { target.length = 0; return doSync().then(() => queue); }
        };
    }

    const api = { LIMITS, sizeOf, planPrune, createTrash };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (!W || typeof indexedDB === 'undefined') { if (W) W.CodeMiniTrash = Object.freeze(Object.assign({ unavailable: true }, api)); return; }

    // ---- the browser's io: database CodeMiniTrash, store items (key k, index db) ----
    const DB = { name: 'CodeMiniTrash', store: 'items', version: 1 };
    let dbp = null;
    const open = () => {
        if (dbp) return dbp;
        dbp = (W.CodeMiniDbVersions ? W.CodeMiniDbVersions.whenReady() : Promise.resolve()).then(() => new Promise((res, rej) => {     // after the database version check
            const r = indexedDB.open(DB.name, DB.version);
            r.onupgradeneeded = () => { const d = r.result; if (!d.objectStoreNames.contains(DB.store)) d.createObjectStore(DB.store, { keyPath: 'k' }).createIndex('db', 'db'); };
            r.onsuccess = () => { r.result.onversionchange = () => { try { r.result.close(); } catch (e) { /* closed */ } dbp = null; }; res(r.result); };
            r.onerror = () => rej(r.error || new Error('IndexedDB would not open.'));
            r.onblocked = () => rej(new Error('IndexedDB is blocked.'));
        }));
        dbp.catch(() => { dbp = null; });
        return dbp;
    };
    const tx = (mode, fn) => open().then((d) => new Promise((res, rej) => {
        const t = d.transaction(DB.store, mode); let out;
        t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('aborted'));
        const r = fn(t.objectStore(DB.store)); if (r) r.onsuccess = () => { out = r.result; };
    }));
    const dbKeys = (st, db) => new Promise((res) => { const r = st.index('db').getAllKeys(IDBKeyRange.only(db)); r.onsuccess = () => res(r.result); });
    const io = {
        loadAll: (db) => tx('readonly', (st) => st.index('db').getAll(IDBKeyRange.only(db))),
        // while a Factory Reset is wiping storage nothing is written back (the page is about to reload)
        putMany: (db, rows) => (W.__cmResetting ? Promise.resolve() : tx('readwrite', (st) => { rows.forEach((r) => st.put(r)); })),
        deleteMany: (db, keys) => (W.__cmResetting ? Promise.resolve() : tx('readwrite', (st) => { keys.forEach((k) => st.delete(k)); })),
        clear: (db) => tx('readwrite', (st) => { const r = st.index('db').openKeyCursor(IDBKeyRange.only(db)); r.onsuccess = () => { const c = r.result; if (c) { st.delete(c.primaryKey); c.continue(); } }; })
    };
    const legacyKey = (db) => 'codemini_recycle_bin_' + db;
    const legacyFor = (db) => ({
        read: () => { try { return JSON.parse(localStorage.getItem(legacyKey(db)) || 'null'); } catch (e) { return null; } },
        remove: () => localStorage.removeItem(legacyKey(db))
    });
    const days = () => { const v = parseInt(W.appSettings && W.appSettings.trashRetentionDays, 10); return Math.min(LIMITS.maxDays, Math.max(LIMITS.minDays, v || LIMITS.defaultDays)); };
    const fail = () => { if (W.CodeMiniStorage && W.CodeMiniStorage.notifyFailure) W.CodeMiniStorage.notifyFailure('trash-write-failed', 'The Trash Bin could not be saved', 'Deleted items are still in the Trash Bin for now, but the browser would not store them, so they would be lost when you close CodeMini. Export anything you want to keep, or free space.'); };

    let current = null;
    const browser = Object.freeze(Object.assign({}, api, {
        // The bin for a window's database: an array like the old persistent array, loaded and saved in the background.
        open(db) {
            const h = createTrash({ db, io, legacy: legacyFor(db), days, onFail: fail }); current = h;
            // the Stacks view (and its Trash count) may have been drawn before the items arrived from IndexedDB: draw it again
            h.ready.then(() => { if (current === h && h.bin.length && typeof W.renderStacks === 'function') { try { W.renderStacks(); } catch (e) { /* not ready to draw */ } } });
            return h;
        },
        current: () => current,
        flush: () => (current ? current.flush() : Promise.resolve()),
        // Delete every saved item of a database now (profile deletion, Factory Reset, "Clear Trash on Exit"); also the old key.
        clear(db) { try { localStorage.removeItem(legacyKey(db)); } catch (e) { /* ignore */ } return io.clear(db).catch(() => false); },
        DB_NAME: DB.name
    }));
    W.CodeMiniTrash = browser;
})(typeof window !== 'undefined' ? window : globalThis);
