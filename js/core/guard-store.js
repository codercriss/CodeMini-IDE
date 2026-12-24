// What CDM Guard keeps: its settings and Activity Log (small, localStorage, per window) and the Quarantine (its own IndexedDB database).
// The log holds file names, rule numbers and results, never file contents.
(function (root) {
    'use strict';
    const LOG_CAP = 500, DEFAULTS = Object.freeze({ levels: {}, every: 15, pausedUntil: 0 });
    // A profile window's own id, or 'main' for every regular window: what may be seen there.
    function scope() {
        try {
            const id = root.localStorage.getItem('codemini_active_window') || 'win_default';
            return JSON.parse(root.localStorage.getItem('codemini_windows'))?.find(w => w.id === id)?.profile ? id : 'main';
        } catch (e) { return 'main'; }
    }
    // Settings follow "sync profile settings" like other settings; the log and Quarantine never cross a profile.
    const keys = () => ({ settings: root.getPrefixedKey('guard'), log: 'codemini_guardlog_' + scope() });
    const read = (k, fallback) => { try { return JSON.parse(root.localStorage.getItem(k)) ?? fallback; } catch (e) { return fallback; } };
    const write = (k, v) => { try { root.CodeMiniStorage.safeSet(k, JSON.stringify(v)); } catch (e) { /* kept for this page only */ } };

    function settings() {
        const s = read(keys().settings, {}), levels = {};
        // Only P3, P5 and P6 can be changed; anything else stored there is ignored.
        ['P3', 'P5', 'P6'].forEach(r => { if (['off', 'notice', 'suspicious', 'held'].includes(s.levels?.[r])) levels[r] = s.levels[r]; });
        return { levels, every: [10, 15, 30, 60].includes(s.every) ? s.every : DEFAULTS.every, pausedUntil: Number(s.pausedUntil) || 0 };
    }
    const save = patch => write(keys().settings, Object.assign(settings(), patch));

    const entries = () => { const list = read(keys().log, []); return Array.isArray(list) ? list : []; };
    function log(severity, type, detail, action) {
        const item = { at: Date.now(), severity, type, detail: String(detail).slice(0, 160), action: action || '' };
        write(keys().log, [item].concat(entries()).slice(0, LOG_CAP));
        return item;
    }
    const clearLog = () => root.localStorage.removeItem(keys().log);

    let opened = null;
    function database() {
        if (!opened) opened = new Promise((resolve, reject) => {
            const req = indexedDB.open('CodeMiniQuarantine', 1);
            req.onupgradeneeded = () => req.result.createObjectStore('items', { keyPath: 'id' });
            req.onsuccess = () => { req.result.onversionchange = () => { req.result.close(); opened = null; }; resolve(req.result); };
            req.onerror = () => { opened = null; reject(req.error); };
        });
        return opened;
    }
    // Resolves only when the transaction has committed, so a caller may safely remove the original afterwards.
    async function run(mode, work) {
        const db = await database();
        return new Promise((resolve, reject) => {
            const tx = db.transaction('items', mode), req = work(tx.objectStore('items'));
            tx.oncomplete = () => resolve(req?.result);
            tx.onerror = tx.onabort = () => reject(tx.error || new Error('Quarantine could not be written'));
        });
    }
    // Item data is inert: it is shown as text and names only, never run or previewed.
    const hold = item => run('readwrite', s => s.put(Object.assign({ scope: scope(), id: 'q' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), at: Date.now() }, item)));
    const all = async () => (await run('readonly', s => s.getAll())) || [];
    const held = async () => (await all()).filter(x => (x.scope || 'main') === scope()).sort((a, b) => b.at - a.at);
    const remove = id => run('readwrite', s => s.delete(id));
    // Goes with the databases it came from (workspace or window deletion, profile reset).
    async function dropForDatabases(names) {
        const gone = (await all()).filter(x => names.includes(x.db));
        for (const x of gone) await remove(x.id);
    }

    root.CodeMiniGuardStore = Object.freeze({ settings, save, entries, log, clearLog, hold, held, remove, dropForDatabases });
}(window));
