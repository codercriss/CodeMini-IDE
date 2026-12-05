// The storage registry and the safe write helper (UI/UX specs, feature 31, "Storage map"). One frozen list of what CodeMini keeps and where, so that
// nothing has to guess from a key name what it holds, how big it may grow, whether it is safe to clear, or whether an export may include it.
// Plain data and pure rules, exported for Node; the browser half only adds `safeSet`'s alert and the live settings names.
//
// Honest limits of this first release:
//  - It lists what the spec's table says plus what the Extensions, Offline and Today features added. `owner` is left out where it is not known.
//  - Settings (codemini_<name> and codemini_<window>_<name>) are recognised by the names that getDefaultSettings() reports, so they are only
//    classified in the browser (or when a test passes the names in).
//  - Factory Reset, the Settings > Storage page and the export boundary do not read this yet; they come next (see OPEN-ITEMS).
(function (root) {
    'use strict';
    const W = typeof window !== 'undefined' ? window : null;

    const LOCAL_KEY_MAX = 256 * 1024;      // no single localStorage key over this (characters)
    const LOCAL_SITE_MAX = 1024 * 1024;    // about 1 MB for the whole site (characters)
    const MEDIA = ['idb', 'local', 'cache', 'session', 'runner', 'sw'];
    const SCOPES = ['global', 'window', 'database', 'workspace', 'profile'];
    const SENSITIVITY = ['secret', 'content', 'personal', 'setting', 'derived'];

    // `name`: an exact name, a pattern where * means "anything", or an array of them. Order matters: the first match wins, so the specific
    // secret keys come before the general Git state. `trim` and `order` mark an area that may be trimmed to make room for a write (1 first).
    const A = (o) => Object.freeze(Object.assign({ version: 1, survivesReset: false, inExport: false, clear: null, limit: {} }, o, { limit: Object.freeze(Object.assign({}, o.limit)), clear: o.clear ? Object.freeze(Object.assign({}, o.clear)) : null }));
    const AREAS = Object.freeze([
        // ---- IndexedDB
        A({ id: 'filesystem', medium: 'idb', name: ['CodeMiniDB', 'CodeMiniDB_*'], scope: 'database', holds: 'Files and folders with content, and Git objects (stores filesystem and gitobjects)', sensitivity: 'content', inExport: true, limit: {}, note: 'Git objects have no cleanup yet.' }),
        A({ id: 'history', medium: 'idb', name: 'CodeMiniHistory', scope: 'database', holds: 'Local History snapshots and hot exit backups', sensitivity: 'content', limit: { maxItems: 50, maxAgeDays: 14, maxChars: 64000000 }, clear: { label: 'Clear history', safe: true } }),
        A({ id: 'device-key', medium: 'idb', name: 'codemini_shield', scope: 'global', holds: 'The non-extractable device key', sensitivity: 'secret', survivesReset: true }),
        A({ id: 'trash', medium: 'idb', name: 'CodeMiniTrash/items', owner: 'trash-store.js', scope: 'database', holds: 'The Trash Bin: one record per deleted file or folder, with its parentId so a folder restores whole', sensitivity: 'content', limit: { maxItems: 100, maxBytes: 100 * 1024 * 1024, maxAgeDays: 30 }, clear: { label: 'Empty Trash', safe: false } }),
        A({ id: 'extensions', medium: 'idb', name: 'CodeMiniExtensions/installed', owner: 'extensions.js', scope: 'profile', holds: 'Installed themes and snippet packs, one list per window or profile', sensitivity: 'content', limit: { maxItems: 100, maxBytes: 3 * 1024 * 1024 }, clear: { label: 'Uninstall', safe: false } }),
        // ---- Cache Storage
        A({ id: 'app-shell', medium: 'cache', name: 'codemini-static-*', owner: 'sw.js', scope: 'global', holds: 'The app shell', sensitivity: 'derived' }),
        A({ id: 'libraries', medium: 'cache', name: 'codemini-dynamic-*', owner: 'offline.js', scope: 'global', holds: 'Libraries and engines cached on first use', sensitivity: 'derived', clear: { label: 'Clear library cache', safe: true } }),
        // ---- localStorage: secrets first
        A({ id: 'github-token', medium: 'local', name: ['codemini_git_gh_token', 'codemini_git_gh_token_*', 'codemini_git_gh_tokenenc_*'], scope: 'global', holds: 'The GitHub token (sealed with the device key)', sensitivity: 'secret', limit: { maxChars: 4096 } }),
        A({ id: 'vault', medium: 'local', name: ['codemini_vault_*', 'codemini_vaultcfg_*', 'codemini_vaultguard_*'], scope: 'window', holds: 'The encrypted My Keys vault, its options and its guard record', sensitivity: 'secret' }),
        // ---- localStorage: registry and settings
        A({ id: 'windows', medium: 'local', name: ['codemini_windows', 'codemini_active_window', 'codemini_profile_states', 'codemini_syncProfileSettings', 'codemini_theme_cache', 'codemini_runner', 'codemini_runner_url'], scope: 'global', holds: 'The window and profile registry and global switches', sensitivity: 'setting', limit: { maxChars: 32768 } }),
        A({ id: 'settings', medium: 'local', name: '<settings>', scope: 'window', holds: 'Settings per window and profile (codemini_<name> or codemini_<window>_<name>)', sensitivity: 'setting', limit: { maxChars: 8192 }, note: 'Recognised by the names getDefaultSettings() reports.' }),
        A({ id: 'layout', medium: 'local', name: ['codemini_ui_state_*', 'codemini_activity_state_*', 'codemini_nowisland_state_*', 'codemini_preview_state_*', 'codemini_sidebar_width_*', 'codemini_bottom_panel_height_*', 'codemini_split_ratio_*', 'codemini_timeline_*', 'codemini_diff_view', 'codemini_tasksPinned', 'codemini_pv_prefs', 'codemini_explorerDefaultView', 'codemini_preview_reload_mode'], scope: 'window', holds: 'Layout and interface state', sensitivity: 'setting', limit: { maxChars: 16384 } }),
        A({ id: 'ext-ui', medium: 'local', name: ['codemini_quote_favorites', 'codemini_today_collapsed', 'codemini_offline_collapsed', 'codemini_keepOffline', 'codemini_*_keepOffline', 'codemini_extTheme', 'codemini_*_extTheme'], owner: 'today.js, offline.js, extensions.js', scope: 'window', holds: 'Favourite quotes, collapsed sections of the Now Island, the components kept offline, the installed theme in use', sensitivity: 'setting', limit: { maxChars: 16384 } }),
        A({ id: 'session', medium: 'local', name: 'codemini_session_*', scope: 'window', holds: 'Open tabs (names, ids and types, no content)', sensitivity: 'personal' }),
        A({ id: 'misc', medium: 'local', name: ['codemini_alerts_state', 'codemini_autosave_last_mode', 'codemini_helpFeedbackDraft', 'codemini_*_helpFeedbackDraft', 'codemini_member_since_*', 'codemini_keybindings', 'codemini_snippets'], scope: 'window', holds: 'Alert timers, last auto save mode, a draft, the profile date, shortcuts and snippets', sensitivity: 'setting' }),
        A({ id: 'trust', medium: 'local', name: ['codemini_trust_records_*', 'codemini_trust_banner_dismissed_*'], scope: 'workspace', holds: 'Workspace Trust decisions and a banner flag', sensitivity: 'personal', clear: { label: 'Clear trust decisions', safe: true } }),
        A({ id: 'git-state', medium: 'local', name: 'codemini_git_*', scope: 'database', holds: 'Git state, the reflog and the GitHub profile', sensitivity: 'content', note: 'Reflog size is not capped.' }),
        // ---- localStorage: areas that may be trimmed to make room for a write, in this order
        A({ id: 'notifications', medium: 'local', name: 'codemini_notifications', scope: 'window', holds: 'Notifications', sensitivity: 'personal', limit: { maxItems: 100 }, trim: 'clear', order: 1 }),
        A({ id: 'recently-closed', medium: 'local', name: 'codemini_recently_closed_*', scope: 'window', holds: 'Recently closed tabs', sensitivity: 'personal', trim: 'clear', order: 2 }),
        A({ id: 'quickopen-recent', medium: 'local', name: 'codemini_quickopen_recent_*', scope: 'window', holds: 'Quick Open recents', sensitivity: 'derived', trim: 'clear', order: 3 }),
        A({ id: 'search-store', medium: 'local', name: 'codemini_search_store_*', scope: 'window', holds: 'Search state', sensitivity: 'derived', trim: 'clear', order: 4, note: 'Not capped in the code.' }),
        A({ id: 'trash-legacy', medium: 'local', name: 'codemini_recycle_bin_*', owner: 'trash-store.js', scope: 'database', holds: 'The old Trash Bin (full file records). Imported into IndexedDB once, then removed; it exists only if that import failed or was never reached.', sensitivity: 'content', limit: { maxItems: 20 }, trim: 'halve', order: 5 }),
        // ---- other media
        A({ id: 'preview-storage', medium: 'runner', name: '__cmd:*', scope: 'profile', holds: 'The previewed pages\' own storage', sensitivity: 'content', clear: { label: 'Clear preview storage', safe: true } }),
        A({ id: 'service-worker', medium: 'sw', name: '/', scope: 'global', holds: 'The service worker registration', sensitivity: 'derived' })
    ]);

    const globToRe = (g) => new RegExp('^' + g.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
    const namesOf = (a) => (Array.isArray(a.name) ? a.name : [a.name]);
    const compiled = AREAS.map((a) => ({ area: a, res: namesOf(a).filter((n) => n !== '<settings>').map(globToRe), dynamic: namesOf(a).indexOf('<settings>') > -1 }));

    // The area that owns a localStorage key, or null. `settingNames` are the names getDefaultSettings() reports (an array or Set).
    function classifyLocal(key, settingNames) {
        key = String(key);
        for (const c of compiled) { if (c.area.medium === 'local' && c.res.some((re) => re.test(key))) return c.area; }
        if (settingNames) {
            const set = settingNames instanceof Set ? settingNames : new Set(settingNames);
            // codemini_<name> or codemini_<window id>_<name>, the window id having any shape
            const tail = key.replace(/^codemini_/, '');
            for (const n of set) { if (tail === n || tail.endsWith('_' + n)) return AREAS.find((a) => a.id === 'settings'); }
        }
        return null;
    }
    const find = (id) => AREAS.find((a) => a.id === id) || null;

    // What a Storage-like object holds, against the rules: every key's size (characters), keys over the single-key limit, the whole against the site
    // budget, and `codemini` keys that no area claims.
    function localReport(storage, settingNames) {
        const keys = [];
        for (let i = 0; i < storage.length; i++) { const k = storage.key(i); const v = storage.getItem(k) || ''; keys.push({ key: k, size: k.length + v.length }); }
        const total = keys.reduce((n, x) => n + x.size, 0);
        keys.sort((a, b) => b.size - a.size);
        keys.forEach((x) => { const a = classifyLocal(x.key, settingNames); x.area = a ? a.id : null; });
        return {
            total, keys,
            overKey: keys.filter((x) => x.size > LOCAL_KEY_MAX),
            overBudget: total > LOCAL_SITE_MAX,
            unknown: keys.filter((x) => /^codemini[_-]/.test(x.key) && !x.area).map((x) => x.key)
        };
    }

    const isQuota = (e) => !!e && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014 || /quota/i.test(String(e.message || '')));
    function trimKey(storage, k, how) {
        if (how === 'halve') {
            // the newest items are at the end (the Trash Bin keeps its last 20): drop the older half, or the whole key when it is not a list
            try { const v = JSON.parse(storage.getItem(k)); if (Array.isArray(v) && v.length > 1) { storage.setItem(k, JSON.stringify(v.slice(Math.ceil(v.length / 2)))); return; } } catch (e) { /* not a list */ }
        }
        storage.removeItem(k);
    }
    // Writes one localStorage value. Over 256 KB it refuses (the caller keeps the data and should use IndexedDB); when the browser says the
    // store is full it trims the expendable areas one at a time, in their order, retrying after each, and never touches the key it is writing.
    // It never throws and never drops the caller's data: the answer says what happened, and a failure raises one notification.
    function safeSet(key, value, opts) {
        opts = opts || {};
        const storage = opts.storage || (typeof localStorage !== 'undefined' ? localStorage : null);
        const text = typeof value === 'string' ? value : JSON.stringify(value);
        const fail = (reason, trimmed, error) => { const r = { ok: false, reason, trimmed: trimmed || [], error: error || null }; alertOnce(r, key, opts); return r; };
        if (!storage) return fail('unavailable');
        if (text.length > LOCAL_KEY_MAX) return fail('too-big');
        try { storage.setItem(key, text); return { ok: true, trimmed: [] }; } catch (e) { if (!isQuota(e)) return fail('error', [], e); }
        const trimmed = [];
        const order = compiled.filter((c) => c.area.medium === 'local' && c.area.trim).sort((a, b) => a.area.order - b.area.order);
        for (const c of order) {
            const hit = []; for (let i = 0; i < storage.length; i++) { const k = storage.key(i); if (k !== key && c.res.some((re) => re.test(k))) hit.push(k); }
            if (!hit.length) continue;
            hit.forEach((k) => trimKey(storage, k, c.area.trim)); trimmed.push(c.area.id);
            try { storage.setItem(key, text); return { ok: true, trimmed }; } catch (e) { if (!isQuota(e)) return fail('error', trimmed, e); }
        }
        return fail('quota', trimmed);
    }
    // One notification per kind of failure per page load (a failing area must not flood the bell).
    const told = new Set();
    function notifyFailure(id, title, text) {
        if (!W || !W.CodeMiniNotifications || told.has(id)) return false;
        told.add(id);
        try { W.CodeMiniNotifications.add({ id, kind: 'storage', source: 'Storage', title, text }); return true; } catch (e) { return false; }
    }
    let alerted = 0;
    function alertOnce(r, key, opts) {
        const msg = r.reason === 'too-big' ? 'A setting or list was too large for the browser\'s small key-value storage, so it was not saved there.' : 'The browser had no room left to save a change. What you were working on is still open; export your files to be safe.';
        if (typeof opts.onFail === 'function') { try { opts.onFail(r, key); } catch (e) { /* the alert must not break saving */ } return; }
        if (!W || !W.CodeMiniNotifications || alerted > 0) return;
        alerted++;
        try { W.CodeMiniNotifications.add({ id: 'storage-write-failed', kind: 'storage', source: 'Storage', title: 'CodeMini could not save', text: msg }); } catch (e) { /* no notifications yet */ }
    }

    const api = Object.freeze({ LOCAL_KEY_MAX, LOCAL_SITE_MAX, MEDIA, SCOPES, SENSITIVITY, AREAS, find, classifyLocal, localReport, safeSet, isQuota });
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (W) {
        W.CodeMiniStorage = Object.freeze(Object.assign({}, api, {
            notifyFailure,
            settingNames: () => (typeof W.getDefaultSettings === 'function' ? Object.keys(W.getDefaultSettings()) : []),
            report: () => localReport(localStorage, typeof W.getDefaultSettings === 'function' ? Object.keys(W.getDefaultSettings()) : null)
        }));
    }
})(typeof window !== 'undefined' ? window : globalThis);
