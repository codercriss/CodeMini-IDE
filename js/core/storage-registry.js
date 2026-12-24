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
        A({ id: 'filesystem', medium: 'idb', version: 4, name: ['CodeMiniDB', 'CodeMiniDB_*'], scope: 'database', holds: 'Files and folders with content, and Git objects (stores filesystem and gitobjects)', sensitivity: 'content', inExport: true, limit: {}, note: 'Git objects have no cleanup yet.' }),
        A({ id: 'history', medium: 'idb', version: 1, name: 'CodeMiniHistory', scope: 'database', holds: 'Local History snapshots and hot exit backups', sensitivity: 'content', limit: { maxItems: 50, maxAgeDays: 14, maxChars: 64000000 }, clear: { label: 'Clear history', safe: true } }),
        A({ id: 'device-key', medium: 'idb', version: 1, name: 'codemini_shield', scope: 'global', holds: 'The non-extractable device key', sensitivity: 'secret', survivesReset: true }),
        A({ id: 'trash', medium: 'idb', version: 1, name: 'CodeMiniTrash/items', owner: 'trash-store.js', scope: 'database', holds: 'The Trash Bin: one record per deleted file or folder, with its parentId so a folder restores whole', sensitivity: 'content', limit: { maxItems: 100, maxBytes: 100 * 1024 * 1024, maxAgeDays: 30 }, clear: { label: 'Empty Trash', safe: false } }),
        A({ id: 'quarantine', medium: 'idb', version: 1, name: 'CodeMiniQuarantine/items', owner: 'guard-store.js', scope: 'database', holds: 'Files CDM Guard is holding, with their content', sensitivity: 'content' }),
        A({ id: 'extensions', medium: 'idb', version: 1, name: 'CodeMiniExtensions/installed', owner: 'extensions.js', scope: 'profile', holds: 'Installed themes and snippet packs, one list per window or profile', sensitivity: 'content', limit: { maxItems: 100, maxBytes: 3 * 1024 * 1024 }, clear: { label: 'Uninstall', safe: false } }),
        // ---- Cache Storage
        A({ id: 'app-shell', medium: 'cache', name: 'codemini-static-*', owner: 'sw.js', scope: 'global', holds: 'The app shell', sensitivity: 'derived' }),
        A({ id: 'libraries', medium: 'cache', name: 'codemini-dynamic-*', owner: 'offline.js', scope: 'global', holds: 'Libraries and engines cached on first use', sensitivity: 'derived', clear: { label: 'Clear library cache', safe: true } }),
        // ---- localStorage. {win} is a window id and {db} a database name, so a reset can ask "does this key belong to window X / database Y" exactly
        // (never by whether the id appears somewhere in the key); * is any other variable part. First match wins: secrets come first.
        A({ id: 'github-token', medium: 'local', name: ['codemini_git_gh_token', 'codemini_git_gh_token_{win}', 'codemini_git_gh_tokenenc_{win}'], scope: 'window', holds: 'The GitHub token (sealed with the device key)', sensitivity: 'secret', limit: { maxChars: 4096 } }),
        A({ id: 'vault', medium: 'local', name: ['codemini_vault_{win}', 'codemini_vaultcfg_{win}', 'codemini_vaultguard_{win}'], scope: 'window', holds: 'The encrypted My Keys vault, its options and its guard record', sensitivity: 'secret' }),
        A({ id: 'git-profile', medium: 'local', name: ['codemini_git_gh_profile', 'codemini_git_gh_profile_{win}', 'codemini_git_gc_last_{win}'], scope: 'window', holds: 'The GitHub profile (name and avatar), and when Git cleanup last ran', sensitivity: 'personal' }),
        // ---- localStorage: registry and settings
        A({ id: 'windows', medium: 'local', name: ['codemini_windows', 'codemini_active_window', 'codemini_profile_states', 'codemini_syncProfileSettings', 'codemini_theme_cache', 'codemini_runner', 'codemini_runner_url'], scope: 'global', holds: 'The window and profile registry and global switches', sensitivity: 'setting', limit: { maxChars: 32768 } }),
        A({ id: 'settings', medium: 'local', name: '<settings>', scope: 'window', holds: 'Settings per window and profile (codemini_<name> or codemini_<window>_<name>)', sensitivity: 'setting', limit: { maxChars: 8192 }, note: 'Recognised by the names getDefaultSettings() reports.' }),
        A({ id: 'layout', medium: 'local', name: ['codemini_ui_state_{win}', 'codemini_activity_state_{win}', 'codemini_nowisland_state_{win}', 'codemini_preview_state_{win}', 'codemini_sidebar_width_{win}', 'codemini_bottom_panel_height_{win}', 'codemini_split_ratio_{win}', 'codemini_timeline_height_{win}', 'codemini_timeline_open', 'codemini_diff_view', 'codemini_tasksPinned', 'codemini_pv_prefs', 'codemini_explorerDefaultView', 'codemini_preview_reload_mode', 'codemini_welcome'], scope: 'window', holds: 'Layout and interface state', sensitivity: 'setting', limit: { maxChars: 16384 } }),
        A({ id: 'ext-ui', medium: 'local', name: ['codemini_quote_favorites', 'codemini_today_collapsed', 'codemini_offline_collapsed', 'codemini_keepOffline', 'codemini_{win}_keepOffline', 'codemini_extTheme', 'codemini_{win}_extTheme', 'codemini_{win}_explorerDefaultView'], owner: 'today.js, offline.js, extensions.js', scope: 'window', holds: 'Favourite quotes, collapsed sections of the Now Island, the components kept offline, the installed theme in use', sensitivity: 'setting', limit: { maxChars: 16384 } }),
        A({ id: 'activity', medium: 'local', name: 'codemini_activitylog_{win}', owner: 'activity.js', scope: 'window', holds: 'How many saves, creations, commits and runs there were each day (the Profile page\'s activity dots)', sensitivity: 'personal', limit: { maxChars: 40000 } }),
        A({ id: 'guard', medium: 'local', name: ['codemini_guard', 'codemini_{win}_guard', 'codemini_guardlog_{win}'], owner: 'guard-store.js', scope: 'window', holds: 'CDM Guard settings and its activity log (names and results, never contents)', sensitivity: 'personal', limit: { maxItems: 500 } }),
        A({ id: 'share-history', medium: 'local', name: 'codemini_share_history_{win}', owner: 'share-history.js', scope: 'window', holds: 'Names, sizes and times of packages sent and received through Share (no contents)', sensitivity: 'personal', limit: { maxItems: 50 } }),
        A({ id: 'username', medium: 'local', name: 'codemini_username_{win}', owner: 'username.js', scope: 'window', holds: 'The username shown on the Profile page', sensitivity: 'personal', limit: { maxChars: 64 } }),
        A({ id: 'session', medium: 'local', name: 'codemini_session_{win}', scope: 'window', holds: 'Open tabs (names, ids and types, no content)', sensitivity: 'personal' }),
        A({ id: 'console-state', medium: 'local', name: 'codemini_console_{win}_*', scope: 'window', holds: 'The console\'s saved output per language', sensitivity: 'content' }),
        A({ id: 'terminal-state', medium: 'local', name: 'codemini-term-{win}-state-*', scope: 'window', holds: 'A terminal\'s saved state', sensitivity: 'content' }),
        A({ id: 'misc', medium: 'local', name: ['codemini_alerts_state', 'codemini_autosave_last_mode', 'codemini_helpFeedbackDraft', 'codemini_{win}_helpFeedbackDraft', 'codemini_member_since_{win}', 'codemini_keybindings', 'codemini_snippets', 'codemini_extensions', 'codemini_{win}_extensions'], scope: 'window', holds: 'Alert timers, last auto save mode, a draft, the profile date, shortcuts and snippets, and the old (pre-IndexedDB) Extensions list that is imported once', sensitivity: 'setting' }),
        A({ id: 'trust', medium: 'local', name: ['codemini_trust_records_{win}', 'codemini_trust_banner_dismissed_{win}', 'codemini_trust_records_main', 'codemini_trust_banner_dismissed_main'], scope: 'window', holds: 'Workspace Trust decisions and a banner flag (the scope is a profile window\'s id, or "main")', sensitivity: 'personal', clear: { label: 'Clear trust decisions', safe: true } }),
        A({ id: 'git-state', medium: 'local', name: 'codemini_git_*_{db}', scope: 'database', holds: 'Git state, the reflog and the GitHub profile', sensitivity: 'content', note: 'Reflog size is not capped.' }),
        // ---- localStorage: areas that may be trimmed to make room for a write, in this order
        A({ id: 'notifications', medium: 'local', name: 'codemini_notifications', scope: 'window', holds: 'Notifications', sensitivity: 'personal', limit: { maxItems: 100 }, trim: 'clear', order: 1 }),
        A({ id: 'recently-closed', medium: 'local', name: 'codemini_recently_closed_{win}', scope: 'window', holds: 'Recently closed tabs', sensitivity: 'personal', trim: 'clear', order: 2 }),
        A({ id: 'quickopen-recent', medium: 'local', name: 'codemini_quickopen_recent_{db}', scope: 'database', holds: 'Quick Open recents', sensitivity: 'derived', trim: 'clear', order: 3 }),
        A({ id: 'search-store', medium: 'local', name: 'codemini_search_store_{win}', scope: 'window', holds: 'Search state', sensitivity: 'derived', trim: 'clear', order: 4, note: 'Not capped in the code.' }),
        A({ id: 'trash-legacy', medium: 'local', name: 'codemini_recycle_bin_{db}', owner: 'trash-store.js', scope: 'database', holds: 'The old Trash Bin (full file records). Imported into IndexedDB once, then removed; it exists only if that import failed or was never reached.', sensitivity: 'content', limit: { maxItems: 20 }, trim: 'halve', order: 5 }),
        // ---- other media
        A({ id: 'preview-storage', medium: 'runner', name: '__cmd:*', scope: 'profile', holds: 'The previewed pages\' own storage', sensitivity: 'content', clear: { label: 'Clear preview storage', safe: true } }),
        A({ id: 'preview-origin-map', medium: 'session', name: '__cm_storage_origins__', owner: 'preview.js', scope: 'window', holds: 'Which script of a previewed page wrote which storage key (the Storage inspector\'s "who wrote this"); gone when the tab closes', sensitivity: 'derived' }),
        A({ id: 'service-worker', medium: 'sw', name: '/', scope: 'global', holds: 'The service worker registration', sensitivity: 'derived' })
    ]);

    const esc = (x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    // {win} and {db} match any text when classifying, and exactly one given id when asking who owns a key; * is any text.
    const toRe = (g, ids) => new RegExp('^' + g.split(/(\{win\}|\{db\}|\*)/).map((p) => (p === '{win}' ? (ids && ids.win != null ? esc(ids.win) : '.+') : p === '{db}' ? (ids && ids.db != null ? esc(ids.db) : '.+') : p === '*' ? '.*' : esc(p))).join('') + '$');
    const globToRe = (g) => toRe(g, null);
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

    // Does this key belong to the window `id`? Exact: the id is placed where the registry puts it; a key that merely contains the id does not count.
    // A setting is codemini_<window>_<name> for a profile window (names from getDefaultSettings(), plus the few other per-window names).
    const PER_WINDOW_NAMES = ['extensions', 'keepOffline', 'extTheme', 'helpFeedbackDraft', 'explorerDefaultView'];
    function ownedByWindow(key, id, settingNames) {
        key = String(key); if (!id) return false;
        for (const a of AREAS) {
            if (a.medium !== 'local') continue;
            for (const nm of namesOf(a)) if (nm.indexOf('{win}') > -1 && toRe(nm, { win: id }).test(key)) return true;
        }
        const names = new Set([...(settingNames ? [...settingNames] : []), ...PER_WINDOW_NAMES]);
        const pre = 'codemini_' + id + '_';
        return key.length > pre.length && key.indexOf(pre) === 0 && names.has(key.slice(pre.length));
    }
    function ownedByDb(key, db) {
        key = String(key); if (!db) return false;
        for (const a of AREAS) {
            if (a.medium !== 'local') continue;
            for (const nm of namesOf(a)) if (nm.indexOf('{db}') > -1 && toRe(nm, { db }).test(key) && !ownedByWindowShape(key)) return true;
        }
        return false;
    }
    // a key shaped like a window's own (a token, a vault...) is never a database's, even when a database name could match its tail
    const ownedByWindowShape = (key) => AREAS.some((a) => a.medium === 'local' && namesOf(a).some((nm) => nm.indexOf('{win}') > -1 && toRe(nm, null).test(key)));

    const ownedByDbShape = (key) => AREAS.some((a) => a.medium === 'local' && namesOf(a).some((nm) => nm.indexOf('{db}') > -1 && toRe(nm, null).test(key))) && !ownedByWindowShape(key);
    const REGISTRY_KEYS = Object.freeze(['codemini_windows', 'codemini_active_window', 'codemini_profile_states']);
    const isOurs = (k) => /^codemini[_-]/.test(k);
    const keysOf = (st) => { const out = []; for (let i = 0; i < st.length; i++) out.push(st.key(i)); return out; };
    // What a reset of a scope would remove, without removing it.
    //  'profile': ctx { win, dbs: [the window's database and its workspaces' databases] }: that window's keys and those databases' keys, exactly.
    //  'native':  ctx { profiles: [{ id, db }] }: every CodeMini key except the registry, anything owned by a profile window or by a profile's database
    //             (a workspace database of a profile ends with _<its window id>), and keys nobody claims that carry a profile's id (kept, to be safe).
    function planClear(st, scope, ctx, settingNames) {
        const remove = [], keep = [], unclaimedNear = [], protectedUnknown = [];
        const claimed = (k) => !!classifyLocal(k, settingNames) || ownedByWindowShape(k);
        keysOf(st).forEach((k) => {
            if (!isOurs(k) || REGISTRY_KEYS.indexOf(k) > -1) { keep.push(k); return; }
            if (scope === 'profile') {
                const hit = ownedByWindow(k, ctx.win, settingNames) || (ctx.dbs || []).some((d) => ownedByDb(k, d))
                    || (ownedByDbShape(k) && k.length > ctx.win.length + 1 && k.slice(-(ctx.win.length + 1)) === '_' + ctx.win);   // a profile's workspace database ends with _<its window id>, even when its record is gone
                if (hit) remove.push(k);
                else { keep.push(k); if (!claimed(k) && (k.indexOf(ctx.win) > -1 || (ctx.dbs || []).some((d) => k.indexOf(d) > -1))) unclaimedNear.push(k); }
                return;
            }
            const profs = ctx.profiles || [];
            if (!claimed(k)) {
                // nobody claims it: keep it when it carries a profile's id or database (the cautious old rule), remove it otherwise
                if (profs.some((p) => k.indexOf(p.id) > -1 || k.indexOf(p.db) > -1)) { keep.push(k); protectedUnknown.push(k); return; }
                remove.push(k); return;
            }
            // a registered key: a profile's if its window owns it, or its database does (a profile's workspace database ends with _<its window id>)
            const theirs = profs.some((p) => ownedByWindow(k, p.id, settingNames) || ownedByDb(k, p.db) || (ownedByDbShape(k) && k.length > p.id.length + 1 && k.slice(-(p.id.length + 1)) === '_' + p.id));
            if (theirs) { keep.push(k); return; }
            remove.push(k);
        });
        return { remove, keep, unclaimedNear, protectedUnknown };
    }
    function clearScope(st, scope, ctx, settingNames) {
        const plan = planClear(st, scope, ctx, settingNames);
        plan.remove.forEach((k) => { try { st.removeItem(k); } catch (e) { /* keep going */ } });
        return { removed: plan.remove, unclaimedNear: plan.unclaimedNear, protectedUnknown: plan.protectedUnknown };
    }

    // ---- the export boundary (spec, "Export boundaries") ----
    // Files, ZIP and Share exports include only `filesystem` content. Never: the vault, tokens, the Shield device key, trust decisions (and the keyrings of
    // Agent Mini and Guard when they exist). The vault has its own backup file (the encrypted record, asked for by the person); that is not a files export.
    const EXPORT_NEVER = Object.freeze(['github-token', 'vault', 'device-key', 'trust']);
    function exportBoundary(areas) {
        areas = areas || AREAS;
        return { allowed: areas.filter((a) => a.inExport).map((a) => a.id), never: [...new Set([...EXPORT_NEVER, ...areas.filter((a) => a.sensitivity === 'secret').map((a) => a.id)])] };
    }
    // What is wrong with a list of areas as far as exports go: an empty list means the boundary holds.
    function exportBoundaryViolations(areas) {
        areas = areas || AREAS;
        const b = exportBoundary(areas), out = [];
        areas.forEach((a) => {
            if (!a.inExport) return;
            if (b.never.indexOf(a.id) > -1) out.push(a.id + ' is marked as part of an export, but it must never be');
            else if (a.id !== 'filesystem') out.push(a.id + ' is marked as part of an export, but only the filesystem (files and folders) may be');
        });
        if (!areas.some((a) => a.id === 'filesystem' && a.inExport)) out.push('the filesystem area must be exportable');
        return out;
    }

    // The version of the IndexedDB database `name` that this app understands (from the registry), or null when it is not one of CodeMini's.
    function idbVersionFor(name) {
        name = String(name);
        for (const a of AREAS) {
            if (a.medium !== 'idb') continue;
            for (const nm of namesOf(a)) if (globToRe(nm.split('/')[0]).test(name)) return a.version;
        }
        return null;
    }

    // The registry area for a Cache Storage cache name, or for a sessionStorage key, or null when it is not one of CodeMini's.
    const areaByMedium = (medium, name) => { for (const a of AREAS) { if (a.medium !== medium) continue; if (namesOf(a).some((nm) => globToRe(nm).test(String(name)))) return a; } return null; };
    const cacheFor = (name) => areaByMedium('cache', name), sessionFor = (key) => areaByMedium('session', key);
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
        if (text.length > LOCAL_KEY_MAX && !opts.allowLarge) return fail('too-big');          // allowLarge: a documented exception whose data is not capped yet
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
    // Like safeSet, but throws a QuotaExceededError when the value could not be saved: for state that must never silently diverge (Git, the vault).
    // The trimming and the one notification still happen first.
    function safeSetStrict(key, value, opts) {
        const r = safeSet(key, value, opts);
        if (!r.ok) { const e = new Error(r.reason === 'too-big' ? 'This value is too large for the small key-value storage.' : 'The browser has no room left to save this (QuotaExceededError).'); e.name = 'QuotaExceededError'; e.code = 22; e.storage = r; throw e; }
        return r;
    }
    // Serialises a state object so it fits one key: when it is over the 256 KB limit it drops the named bulky fields (a terminal's saved output), and
    // then keeps only the newest entries of the named lists, so what matters (history, folder, aliases) survives and the output is what gives way.
    function capState(state, o) {
        o = o || {}; const limit = o.limit || LOCAL_KEY_MAX;
        let text = JSON.stringify(state), trimmed = false;
        if (text.length > limit) {
            const copy = Object.assign({}, state); (o.drop || []).forEach((k) => { if (k in copy) copy[k] = ''; }); trimmed = true; text = JSON.stringify(copy);
            Object.keys(o.trim || {}).forEach((k) => { if (text.length > limit && Array.isArray(copy[k])) { copy[k] = copy[k].slice(-o.trim[k]); text = JSON.stringify(copy); } });
        }
        return { text, trimmed };
    }
    let alerted = 0;
    function alertOnce(r, key, opts) {
        const msg = r.reason === 'too-big' ? 'A setting or list was too large for the browser\'s small key-value storage, so it was not saved there.' : 'The browser had no room left to save a change. What you were working on is still open; export your files to be safe.';
        if (typeof opts.onFail === 'function') { try { opts.onFail(r, key); } catch (e) { /* the alert must not break saving */ } return; }
        if (!W || !W.CodeMiniNotifications || alerted > 0) return;
        alerted++;
        try { W.CodeMiniNotifications.add({ id: 'storage-write-failed', kind: 'storage', source: 'Storage', title: 'CodeMini could not save', text: msg }); } catch (e) { /* no notifications yet */ }
    }

    const api = Object.freeze({ cacheFor, sessionFor, idbVersionFor, exportBoundary, exportBoundaryViolations, EXPORT_NEVER, safeSetStrict, capState, ownedByWindow, ownedByDb, planClear, clearScope, REGISTRY_KEYS, LOCAL_KEY_MAX, LOCAL_SITE_MAX, MEDIA, SCOPES, SENSITIVITY, AREAS, find, classifyLocal, localReport, safeSet, isQuota });
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (W) {
        W.CodeMiniStorage = Object.freeze(Object.assign({}, api, {
            notifyFailure,
            settingNames: () => (typeof W.getDefaultSettings === 'function' ? Object.keys(W.getDefaultSettings()) : []),
            report: () => localReport(localStorage, typeof W.getDefaultSettings === 'function' ? Object.keys(W.getDefaultSettings()) : null)
        }));
    }
})(typeof window !== 'undefined' ? window : globalThis);
