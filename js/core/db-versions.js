// Database versions (UI/UX specs, feature 31, "Schema versions"). Every IndexedDB database CodeMini keeps has a version in the storage registry. When
// one is found on disk at a NEWER version than this app understands (data written by a later CodeMini, then this older one opened from the same browser),
// the app must not upgrade over it or fail silently: it opens that database READ-ONLY and says so.
//
// How: at start the databases on disk are listed (`indexedDB.databases()`) and compared with the registry. Only when a newer one is found, opening that
// database is redirected to the version that is there (so no upgrade can run) and the connection refuses read-write transactions. In the normal case
// nothing is patched at all. The databases' own openers wait for the check (`whenReady`) so none opens before it has finished.
//
// Honest limits: it protects the databases through `indexedDB.open` in this page; another tab of an older CodeMini that is already open is not stopped.
// A refused write raises a ReadOnlyError at the place that tried to write, so the screen that tried may show an error instead of a friendly message;
// the notification and the Storage page say why.
(function (root) {
    'use strict';
    const W = typeof window !== 'undefined' ? window : null;

    // list: [{ name, version }] as indexedDB.databases() gives. understood(name) -> number|null. Returns what is newer, what is current, what is not ours.
    function classify(list, understood) {
        const res = { newer: [], current: [], ignored: [] };
        const known = understood || ((typeof require === 'function') ? (() => { try { return require('./storage-registry.js').idbVersionFor; } catch (e) { return () => null; } })() : () => null);
        (list || []).forEach((d) => {
            if (!d || !d.name) return;
            const u = known(d.name);
            if (u == null) { res.ignored.push(d.name); return; }
            if (Number(d.version) > u) res.newer.push({ name: d.name, found: Number(d.version), understood: u });
            else res.current.push({ name: d.name, found: Number(d.version) || 0, understood: u });
        });
        return res;
    }
    function describe(x) {
        return {
            id: 'db-newer-' + x.name,
            title: 'Some of your data is from a newer CodeMini',
            text: '"' + x.name + '" was saved by a newer version of CodeMini (database version ' + x.found + '; this one understands version ' + x.understood + '). It is open read-only: you can look at it, but changes are not saved, so nothing of it is overwritten. Update CodeMini to edit it.'
        };
    }
    // Returns a replacement for IDBFactory.prototype.open: databases in `names` are opened at whatever version is on disk (the requested version is
    // ignored, so onupgradeneeded can never run) and their connection refuses read-write and versionchange transactions. Anything else is untouched.
    function readOnlyOpen(orig, names, tell) {
        return function open(name, version) {
            if (!names.has(name)) return orig.apply(this, arguments);
            const req = orig.call(this, name);
            req.addEventListener('success', () => lockDown(req.result, name, tell));
            return req;
        };
    }
    function lockDown(database, name, tell) {
        const real = database.transaction.bind(database);
        database.transaction = function (stores, mode, options) {
            if (mode === 'readwrite' || mode === 'versionchange') {
                try { tell(name); } catch (e) { /* telling must not change the outcome */ }
                const e = new Error('"' + name + '" is from a newer CodeMini and is open read-only. Update CodeMini to change it.'); e.name = 'ReadOnlyError'; throw e;
            }
            return real(stores, mode, options);
        };
    }

    const api = { classify, describe, readOnlyOpen, lockDown };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (!W || typeof indexedDB === 'undefined') return;

    // ---- browser: check once, early ----
    const readOnly = new Set(); let newer = [], ready = false, installed = false, lastTold = 0;
    const understood = (n) => (W.CodeMiniStorage && W.CodeMiniStorage.idbVersionFor ? W.CodeMiniStorage.idbVersionFor(n) : null);
    const tell = (name) => {
        const now = Date.now(); if (now - lastTold < 4000) return; lastTold = now;           // a burst of refused writes says it once
        try { if (typeof W.showErrorToast === 'function') W.showErrorToast('Read-only: "' + name + '" is from a newer CodeMini, so this change was not saved.'); } catch (e) { /* no toast yet */ }
    };
    const check = (async () => {
        let list = null;
        try { list = indexedDB.databases ? await indexedDB.databases() : null; } catch (e) { list = null; }
        const r = classify(list || [], understood);
        newer = r.newer;
        if (newer.length) {
            newer.forEach((x) => readOnly.add(x.name));
            if (!installed) { installed = true; const proto = IDBFactory.prototype; proto.open = readOnlyOpen(proto.open, readOnly, tell); }
            const tellPeople = () => newer.forEach((x) => { const m = describe(x); if (W.CodeMiniStorage && W.CodeMiniStorage.notifyFailure) W.CodeMiniStorage.notifyFailure(m.id, m.title, m.text); });
            tellPeople(); setTimeout(tellPeople, 3000);        // again once the notification bell exists, in case it did not yet (it says each only once)
        }
        ready = true;
    })();
    W.CodeMiniDbVersions = Object.freeze(Object.assign({}, api, {
        whenReady: () => check,
        isReady: () => ready,
        newer: () => newer.slice(),
        isReadOnly: (name) => readOnly.has(name)
    }));
})(typeof window !== 'undefined' ? window : globalThis);
