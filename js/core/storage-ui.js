// Settings > Storage (UI/UX specs, feature 31): what CodeMini keeps on this device, how full it is, and the few things you can clear from here.
// The page is described as plain data first (`buildModel`, pure, tested in Node) and drawn from it second (`render`, DOM, tested in a browser).
//
// In this first release (see OPEN-ITEMS): USAGE and Protection, YOUR WORK (sizes, export and delete per workspace), the small key-value storage against its 256 KB / 1 MB rules, HISTORY AND RECOVERY
// (Trash Bin, Local History, Recently closed), APP CACHE (libraries), and SECURITY DATA (informational). Not here yet: CLEAN UP suggestions, BACKUP, PREVIEW STORAGE, (Reset and Erase everything are here now.)
// Everything is drawn with textContent; nothing builds HTML from text. Confirms are inline (press once to arm, again to do it), never a modal.
(function (root) {
    'use strict';
    const W = typeof window !== 'undefined' ? window : null;
    const QUOTA_WARN = 80, QUOTA_BAD = 95;

    function fmtBytes(b) {
        b = Number(b) || 0;
        if (b < 1024) return b + ' B';
        if (b < 1048576) return (b / 1024 < 10 ? (b / 1024).toFixed(1) : Math.round(b / 1024)) + ' KB';
        if (b < 1073741824) return (b / 1048576 < 10 ? (b / 1048576).toFixed(1) : Math.round(b / 1048576)) + ' MB';
        return (b / 1073741824).toFixed(1) + ' GB';
    }
    const plural = (n, one, many) => n + ' ' + (n === 1 ? one : (many || one + 's'));
    const tone = (pct) => (pct >= QUOTA_BAD ? 'bad' : pct >= QUOTA_WARN ? 'warn' : 'ok');

    // inputs: { estimate: {usage, quota} | null, persisted: true|false|null, canProtect, local: localReport | null, trash: {count, bytes},
    //           closed: n, history: {days, versions}, libraries: {word, ready, caches}, deviceKey: 'present'|'missing'|'unsupported'|'unknown',
    //           vault: bool, trustRecords: n, keyLimit, siteLimit }
    function buildModel(i) {
        i = i || {};
        const sections = [];
        const E = i.estimate && i.estimate.quota > 0 ? i.estimate : null;
        const pct = E ? Math.min(100, Math.floor(100 * E.usage / E.quota)) : null;
        const usage = {
            text: E ? 'Using ' + fmtBytes(E.usage) + ' of ' + fmtBytes(E.quota) : 'Your browser does not report how much space is used.',
            pct, tone: pct == null ? 'ok' : tone(pct),
            note: E ? 'This is the browser\'s estimate for everything CodeMini keeps on this device, including downloaded engines such as Python.' : ''
        };
        const persisted = i.persisted;
        sections.push({ id: 'usage', title: 'Usage', rows: [{
            id: 'protection', title: 'Protection',
            text: persisted === true ? 'Your browser will keep CodeMini\'s data unless you clear it.' : persisted === false ? 'Your browser may delete CodeMini\'s data when the device runs low on space. Safari can also delete it after about seven days without use. Exporting important work is the safest backup.' : 'This browser does not say whether storage is protected.',
            status: persisted === true ? { word: 'Protected', tone: 'ok' } : persisted === false ? { word: 'Not protected', tone: 'warn' } : null,
            action: persisted === false && i.canProtect ? { id: 'protect', label: 'Protect storage' } : null
        }, (() => {
            const nv = (i.dbVersions && i.dbVersions.newer) || [];
            return nv.length
                ? { id: 'dbversions', title: 'Database versions', text: nv.map((x) => x.name + ' (version ' + x.found + '; this CodeMini understands ' + x.understood + ')').join(', ') + '. Saved by a newer CodeMini, so ' + (nv.length === 1 ? 'it is' : 'they are') + ' open read-only: you can look, but changes are not saved. Update CodeMini to edit.', status: { word: nv.length + ' read-only', tone: 'warn' } }
                : { id: 'dbversions', title: 'Database versions', text: 'Every database CodeMini keeps is at a version this app understands.', status: { word: 'All current', tone: 'ok' } };
        })()] });

        if (i.work && Array.isArray(i.work.items)) {
            const Wk = i.work, K = root.CodeMiniWork || (typeof require === 'function' ? (() => { try { return require('./work-storage.js'); } catch (e) { return null; } })() : null);
            const ago = (ts) => (K ? K.ago(ts, Wk.now) : '');
            const measured = Wk.items.some((x) => Wk.measured && Wk.measured[x.id]);
            const wrows = [{ id: 'work-measure', title: 'Sizes', text: 'What each workspace takes. This reads every file once, so it is only done when you ask.', actions: [{ id: 'measure-work', label: measured ? 'Measure again' : 'Measure sizes' }] }];
            Wk.items.forEach((it) => {
                const m = Wk.measured && Wk.measured[it.id];
                const text = !m ? 'Not measured yet.' : m.ok === false ? 'It could not be read (' + m.error + ').' : plural(m.files, 'file') + ', ' + fmtBytes(m.bytes) + ', last changed ' + ago(m.last) + '.' + (m.locked ? ' ' + plural(m.locked, 'locked file') + (m.locked === 1 ? ' is' : ' are') + ' left out of an export.' : '');
                const actions = [{ id: 'export-work', arg: it.id, label: 'Export' }];
                if (!it.root) actions.push({ id: 'delete-work', arg: it.id, label: 'Delete', danger: true, confirm: 'Delete "' + it.name + '"' + (m && m.ok !== false ? ' and its ' + plural(m.files, 'file') : '') + ' for good? Export it first if you may want it.' });
                wrows.push({ id: 'work-' + it.id, title: it.name + (it.open ? ' (open now)' : ''), text, actions });
            });
            sections.push({ id: 'work', title: 'Your work', rows: wrows });
        }

        const L = i.local;
        const keyLimit = i.keyLimit || 262144, siteLimit = i.siteLimit || 1048576;
        const rows = [];
        if (L) {
            const over = L.overKey || [];
            rows.push({
                id: 'kv-total', title: 'Small key-value storage',
                text: 'Settings, layout and short lists. Kept under about ' + fmtBytes(siteLimit) + ' in all and ' + fmtBytes(keyLimit) + ' per item; anything bigger belongs in the database storage.',
                status: L.overBudget ? { word: 'Over budget', tone: 'bad' } : { word: fmtBytes(L.total), tone: L.total > siteLimit * 0.8 ? 'warn' : 'ok' }
            });
            if (over.length) rows.push({ id: 'kv-over', title: 'Too large for this storage', text: over.slice(0, 5).map((k) => k.key + ' (' + fmtBytes(k.size) + ')').join(', '), status: { word: plural(over.length, 'item'), tone: 'bad' } });
            const unk = L.unknown || [];
            if (unk.length) rows.push({ id: 'kv-unknown', title: 'Not in the storage list', text: 'CodeMini items that no storage area claims: ' + unk.slice(0, 5).join(', ') + (unk.length > 5 ? ' and ' + (unk.length - 5) + ' more' : '') + '.', status: { word: plural(unk.length, 'item'), tone: 'warn' } });
        }
        if (rows.length) sections.push({ id: 'kv', title: 'This device\'s small storage', rows });

        const T = i.trash || { count: 0, bytes: 0 };
        const H = i.history || {};
        sections.push({ id: 'recovery', title: 'History and recovery', rows: [
            { id: 'trash', title: 'Trash Bin', text: T.count ? plural(T.count, 'item') + ', about ' + fmtBytes(T.bytes) + '. Keeps at most 100 items and 100 MB, and removes items older than ' + plural(i.trashDays || 30, 'day') + '.' : 'Empty. Deleted files and folders wait here until they are restored or removed.', action: T.count ? { id: 'empty-trash', label: 'Empty Trash', confirm: 'Delete ' + plural(T.count, 'item') + ' for good?', danger: true } : null },
            { id: 'history', title: 'Local History', text: 'Keeps ' + plural(H.versions || 50, 'version') + ' per file for ' + plural(H.days || 14, 'day') + ' (change this in Settings > Application).', action: { id: 'clear-history', label: 'Clear history', confirm: 'Delete every kept version of every file?', danger: true } },
            { id: 'git-gc', title: 'Git history', text: 'Commits that no branch, tag or reflog entry reaches any more (after a hard reset, an amend or a deleted branch) stay stored with their file content. This removes the ones older than 14 days.' + (i.gitGc && i.gitGc.last ? ' Last cleaned ' + (i.gitGc.ago || 'before') + (i.gitGc.removed != null ? ': removed ' + plural(i.gitGc.removed, 'object') + '.' : '.') : ''), action: { id: 'clean-git', label: 'Clean up Git history', confirm: 'Remove unreachable Git commits older than 14 days? They cannot be recovered afterwards.', danger: true } },
            ...(i.hotExit ? [(() => {
                const HX = i.hotExit, items = HX.items || [], k = root.CodeMiniWork || (typeof require === 'function' ? (() => { try { return require('./work-storage.js'); } catch (e) { return null; } })() : null);
                const when = (ts) => (k ? k.ago(ts, HX.now) : '');
                const total = items.reduce((n, x) => n + (x.chars || 0), 0), mine = items.filter((x) => x.mine).length;
                const names = items.slice(0, 3).map((x) => x.name + ' (' + when(x.time) + ')').join(', ') + (items.length > 3 ? ' and ' + (items.length - 3) + ' more' : '');
                const text = items.length
                    ? plural(items.length, 'unsaved edit') + ' kept (' + fmtBytes(total) + '): ' + names + '. They come back when the file is opened again.' + (mine ? ' ' + (mine === 1 ? '1 of these is in a tab that is open now' : mine + ' of these are in tabs that are open now') + ' and is copied again as you type.' : '') + (HX.on ? '' : ' Hot exit is off now (Settings > Application), so no new ones are made.')
                    : (HX.on ? 'Nothing to restore. While you type in a file, CodeMini copies the text aside a moment later and brings it back if the page closes before you save.' : 'Hot exit is off (Settings > Application), so no unsaved edits are being copied aside.');
                return { id: 'hot-exit', title: 'Hot exit backups', text, action: items.length ? { id: 'clear-hotexit', label: 'Clear backups', confirm: 'Delete ' + plural(items.length, 'unsaved edit') + ' (' + items.slice(0, 3).map((x) => x.name).join(', ') + (items.length > 3 ? ', ...' : '') + ')? The text in them is lost unless it is saved.', danger: true } : null };
            })()] : []),
            { id: 'closed', title: 'Recently closed', text: i.closed ? plural(i.closed, 'tab') + ' you can reopen.' : 'No recently closed tabs.', action: i.closed ? { id: 'clear-closed', label: 'Clear', confirm: 'Forget the closed tabs?', danger: false } : null }
        ] });

        const B = i.libraries || {};
        sections.push({ id: 'cache', title: 'App cache', rows: [
            { id: 'libraries', title: 'Libraries and engines', text: (B.word ? B.word + '. ' : '') + 'Downloaded the first time they are used, so they work offline. Clearing them means they download again when needed.', link: { id: 'manage-components', label: 'Manage components' }, action: B.caches ? { id: 'clear-libraries', label: 'Clear library cache', confirm: 'Remove the downloaded libraries? They download again when used.', danger: true } : null }
        ] });

        const dk = { present: { word: 'Present', tone: 'ok', text: 'Seals your GitHub token so it needs no password. It is never exported and is not removed by Factory Reset.' }, missing: { word: 'Missing', tone: 'warn', text: 'No device key yet. One is made the first time a GitHub token is saved. A saved token that cannot be opened has to be entered again.' }, unsupported: { word: 'Not supported', tone: 'warn', text: 'This browser cannot keep a device key, so the GitHub token is not stored.' }, unknown: { word: 'Unknown', tone: 'ok', text: 'The device key could not be checked.' } }[i.deviceKey || 'unknown'];
        sections.push({ id: 'security', title: 'Security data', rows: [
            { id: 'vault', title: 'My Keys vault', text: i.vault ? 'An encrypted vault is saved on this device. It cannot be cleared here.' : 'No vault has been set up in this window.', status: { word: i.vault ? 'Saved' : 'None', tone: 'ok' }, locked: !!i.vault },
            { id: 'devicekey', title: 'Device key', text: dk.text, status: { word: dk.word, tone: dk.tone }, locked: true },
            { id: 'trust', title: 'Workspace Trust decisions', text: i.trustRecords ? plural(i.trustRecords, 'decision') + ' saved. Manage them in Settings > Security.' : 'None saved.', status: null }
        ] });
        sections.push({ id: 'reset', title: 'Reset', rows: [
            { id: 'reset-profile', title: 'Reset this profile', text: 'Removes this profile\'s files, workspaces and the storage its Live Preview pages created. Other windows with profiles, the device key and the downloaded libraries are not touched. A window asks you to confirm.', action: { id: 'reset-profile', label: 'Reset this profile', danger: true, dialog: true } },
            { id: 'erase-all', title: 'Erase everything in this browser', text: 'Removes all windows and profiles, every database, all caches, the offline copy of the app, the device key and the saved vault. This cannot be undone, and sealed keys (your GitHub token, the My Keys vault) cannot be recovered afterwards. Export your work first, and close other CodeMini tabs.', typed: { word: 'ERASE', open: 'Erase everything\u2026', label: 'Erase everything', placeholder: 'Type ERASE to confirm' } }
        ] });
        return { usage, sections };
    }

    const api = { fmtBytes, buildModel, tone };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (!W || typeof document === 'undefined') return;

    // ---- gathering the inputs (browser) ----
    const winId = () => { try { return localStorage.getItem('codemini_active_window') || 'win_default'; } catch (e) { return 'win_default'; } };
    async function deviceKeyState() {
        try {
            if (!(W.CodeMiniShield && W.CodeMiniShield.device && W.CodeMiniShield.device.supported)) return 'unsupported';
            const dbs = indexedDB.databases ? await indexedDB.databases() : null;
            if (!dbs) return 'unknown';
            if (!dbs.some((d) => d.name === 'codemini_shield')) return 'missing';    // look first: opening a missing database would create an empty one
            return await new Promise((res) => {
                const r = indexedDB.open('codemini_shield');
                r.onerror = () => res('unknown');
                r.onsuccess = () => {
                    const d = r.result;
                    if (!d.objectStoreNames.contains('keys')) { d.close(); return res('missing'); }
                    const g = d.transaction('keys').objectStore('keys').get('device-v1');
                    g.onsuccess = () => { d.close(); res(g.result ? 'present' : 'missing'); };
                    g.onerror = () => { d.close(); res('unknown'); };
                };
            });
        } catch (e) { return 'unknown'; }
    }
    let lastGc = {};                // what the last Git cleanup from this page removed
    let workMeasured = {};          // sizes found by the last Measure, kept while the page redraws; a delete or a new measure updates it
    const rowMsg = {};              // what an action said (an error or a note), shown once in its row after the redraw
    async function gather() {
        const S = W.CodeMiniStorage, st = (W.appSettings || {});
        let estimate = null, persisted = null;
        try { if (navigator.storage && navigator.storage.estimate) estimate = await navigator.storage.estimate(); } catch (e) { /* not reported */ }
        try { if (navigator.storage && navigator.storage.persisted) persisted = await navigator.storage.persisted(); } catch (e) { /* not reported */ }
        let local = null; try { local = S && S.report ? S.report() : null; } catch (e) { local = null; }
        const bin = W.recycleBin || [], T = W.CodeMiniTrash;
        const trashBytes = bin.reduce((n, x) => n + (T && T.sizeOf ? T.sizeOf(x) : 0), 0);
        let caches_ = [];
        try { caches_ = (await caches.keys()).filter((k) => k.indexOf('codemini-dynamic-') === 0); } catch (e) { caches_ = []; }
        let libs = {}; try { const sm = W.CodeMiniOffline && W.CodeMiniOffline.summary(); if (sm) libs = { word: sm.word, ready: sm.ready }; } catch (e) { libs = {}; }
        libs.caches = caches_.length ? caches_ : null;
        let trustRecords = 0; try { for (let k = 0; k < localStorage.length; k++) { if (localStorage.key(k).indexOf('codemini_trust_records_') === 0) { const v = JSON.parse(localStorage.getItem(localStorage.key(k)) || '{}'); trustRecords += Object.keys(v && typeof v === 'object' ? v : {}).length; } } } catch (e) { /* unreadable */ }
        return {
            estimate, persisted, canProtect: !!(W.CodeMiniAlerts && W.CodeMiniAlerts.canProtectStorage && W.CodeMiniAlerts.canProtectStorage()), local,
            trash: { count: bin.length, bytes: trashBytes }, trashDays: Number(st.trashRetentionDays) || 30,
            hotExit: await (async () => { try { if (!(W.CodeMiniHistory && W.CodeMiniHistory.backupReport && W.CodeMiniWork)) return null; const r = await W.CodeMiniHistory.backupReport(W.CodeMiniWork.items().map((x) => x.db)); return { on: r.on, items: r.items, now: Date.now() }; } catch (e) { return null; } })(),
            closed: (W.recentlyClosed || []).length, history: { days: Number(st.historyMaxDays) || 14, versions: Number(st.historyMaxEntries) || 50 },
            work: W.CodeMiniWork ? { items: W.CodeMiniWork.items(), measured: workMeasured, now: Date.now() } : null,
            gitGc: (() => { const g = W.CodeMiniGitGc; const last = g ? g.lastRun() : 0; return last ? { last, ago: (W.CodeMiniWork ? W.CodeMiniWork.ago(last, Date.now()) : 'before'), removed: lastGc.removed != null ? lastGc.removed : null } : null; })(),
            dbVersions: { newer: W.CodeMiniDbVersions ? W.CodeMiniDbVersions.newer() : [] },
            libraries: libs, deviceKey: await deviceKeyState(), vault: !!localStorage.getItem('codemini_vault_' + winId()), trustRecords,
            keyLimit: S && S.LOCAL_KEY_MAX, siteLimit: S && S.LOCAL_SITE_MAX
        };
    }

    // ---- the actions ----
    const ACTIONS = {
        protect: async () => { if (W.CodeMiniAlerts && W.CodeMiniAlerts.protectStorage) await W.CodeMiniAlerts.protectStorage(); },
        'empty-trash': async () => { if (W.recycleBin) { W.recycleBin.length = 0; if (W.CodeMiniTrash && W.CodeMiniTrash.flush) await W.CodeMiniTrash.flush(); if (W.renderStacks) { try { W.renderStacks(); } catch (e) { /* not drawn yet */ } } } },
        'clear-history': async () => { if (W.CodeMiniHistory && W.CodeMiniHistory.clearAllHistory) await W.CodeMiniHistory.clearAllHistory(); },
        'clear-closed': async () => { if (W.recentlyClosed) { W.recentlyClosed.length = 0; if (W.renderStacks) { try { W.renderStacks(); } catch (e) { /* not drawn yet */ } } } },
        'clear-libraries': async () => { const ks = (await caches.keys()).filter((k) => k.indexOf('codemini-dynamic-') === 0); await Promise.all(ks.map((k) => caches.delete(k))); if (W.CodeMiniOffline && W.CodeMiniOffline.refresh) { try { await W.CodeMiniOffline.refresh(); } catch (e) { /* the cache is cleared either way */ } } },
        'reset-profile': async () => { const b = document.getElementById('btnFactoryReset'); if (b) b.click(); },
        'erase-all': async () => { if (!(W.CodeMiniErase && W.CodeMiniErase.run)) return { error: 'This page cannot erase right now.' }; const r = await W.CodeMiniErase.run(); return r.errors && r.errors.length ? { error: 'Some things could not be removed (' + r.errors.slice(0, 3).join('; ') + '). Nothing was reloaded. Close other CodeMini tabs and try again.' } : { done: true }; },
        'clear-hotexit': async () => { const n = await W.CodeMiniHistory.clearBackupsFor(W.CodeMiniWork.items().map((x) => x.db)); return { note: n ? 'Deleted ' + plural(n, 'unsaved edit') + '.' : 'There was nothing to delete.' }; },
        'clean-git': async () => { const r = await W.CodeMiniGitGc.run({ force: true }); lastGc = { removed: r.removed }; if (r.errors.length) return { error: 'Some databases could not be cleaned: ' + r.errors.slice(0, 2).join('; ') }; if (r.refused.length) return { note: 'Left alone: no branch or reflog was found in ' + r.refused.join(', ') + ', so nothing was removed there. ' + (r.removed ? 'Removed ' + plural(r.removed, 'object') + ' elsewhere.' : '') }; return { note: r.removed ? 'Removed ' + plural(r.removed, 'unreachable object') + ' (about ' + fmtBytes(r.bytes) + ') from ' + plural(r.databases, 'database') + '.' : 'Nothing to remove: every object is reachable or newer than 14 days.' }; },
        'measure-work': async () => { workMeasured = await W.CodeMiniWork.measureAll(); },
        'export-work': async (id) => { const r = await W.CodeMiniWork.exportZip(id); if (r.error) return { error: r.error }; return { note: 'Exported ' + plural(r.files, 'file') + (r.lockedSkipped ? '; ' + plural(r.lockedSkipped, 'locked file') + ' left out' : '') + '.' }; },
        'delete-work': async (id) => { const r = await W.CodeMiniWork.deleteWorkspace(id); if (r.error) return { error: r.error }; delete workMeasured[id]; return { note: 'Deleted.' }; },
        'manage-components': async () => { if (W.CodeMiniExtensionsUI && W.CodeMiniExtensionsUI.open) W.CodeMiniExtensionsUI.open('components'); }
    };

    // ---- drawing ----
    const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    function drawRow(r, host, again) {
        const item = el('div', 'settings-item'); item.dataset.stRow = r.id;
        const info = el('div', 'settings-item-info'); info.appendChild(el('strong', '', r.title)); info.appendChild(el('span', '', r.text)); item.appendChild(info);
        const ctl = el('div', 'settings-control st-controls');
        if (r.status) ctl.appendChild(el('span', 'st-status st-' + r.status.tone, r.status.word));
        if (r.locked) { const lock = el('i', 'ri-lock-line st-lock'); lock.title = 'Cannot be cleared here'; ctl.appendChild(lock); }
        if (r.link) { const a = el('button', 'st-link', r.link.label); a.type = 'button'; a.dataset.stAction = r.link.id; a.addEventListener('click', () => ACTIONS[r.link.id] && ACTIONS[r.link.id]()); ctl.appendChild(a); }
        if (r.typed) {
            const ty = r.typed, open = el('button', 'settings-danger-btn st-btn', ty.open); open.type = 'button'; open.dataset.stAction = r.id;
            open.addEventListener('click', () => {
                ctl.textContent = '';
                const input = el('input', 'st-typed'); input.type = 'text'; input.placeholder = ty.placeholder; input.autocomplete = 'off'; input.spellcheck = false; input.dataset.stTyped = r.id; input.setAttribute('aria-label', 'Type ' + ty.word + ' to confirm');
                const go = el('button', 'settings-danger-btn st-btn', ty.label); go.type = 'button'; go.disabled = true; go.dataset.stConfirm = r.id;
                const no = el('button', 'st-btn', 'Cancel'); no.type = 'button'; no.dataset.stCancel = r.id;
                const msg = el('span', 'st-error'); msg.setAttribute('role', 'alert');
                input.addEventListener('input', () => { go.disabled = input.value !== ty.word; });    // exactly the word: case, spaces and all
                input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !go.disabled) go.click(); });
                no.addEventListener('click', () => again());
                go.addEventListener('click', async () => {
                    go.disabled = true; input.disabled = true; no.disabled = true; go.textContent = 'Erasing\u2026';
                    let out; try { out = await ACTIONS[r.id](); } catch (e) { out = { error: 'It failed: ' + ((e && e.message) || e) }; }
                    if (out && out.error) { msg.textContent = out.error; go.textContent = ty.label; input.disabled = false; no.disabled = false; go.disabled = input.value !== ty.word; }
                });
                ctl.appendChild(input); ctl.appendChild(go); ctl.appendChild(no); ctl.appendChild(msg); input.focus();
            });
            ctl.appendChild(open);
        }
        (r.actions || (r.action ? [r.action] : [])).forEach((a) => {
            const b = el('button', a.danger ? 'settings-danger-btn st-btn' : 'st-btn', a.label); b.type = 'button'; b.dataset.stAction = a.id; if (a.arg != null) b.dataset.stArg = a.arg;
            let armed = null;
            const disarm = () => { clearTimeout(armed); armed = null; };
            const run = async (btn) => { btn.disabled = true; let out; try { out = await ACTIONS[a.id](a.arg); } catch (e) { out = { error: 'It failed: ' + ((e && e.message) || e) }; } if (out && (out.error || out.note)) rowMsg[r.id] = out; again(); };
            b.addEventListener('click', () => {
                if (!a.confirm) return run(b);
                // press once to arm: the row shows what will happen with Confirm and Cancel; nothing is deleted yet
                ctl.textContent = '';
                const msg = el('span', 'st-confirm-text', a.confirm); msg.setAttribute('role', 'alert');
                const yes = el('button', 'settings-danger-btn st-btn', 'Confirm'); yes.type = 'button'; yes.dataset.stConfirm = a.id; if (a.arg != null) yes.dataset.stArg = a.arg;
                const no = el('button', 'st-btn', 'Cancel'); no.type = 'button'; no.dataset.stCancel = a.id; if (a.arg != null) no.dataset.stArg = a.arg;
                yes.addEventListener('click', () => run(yes)); no.addEventListener('click', () => { disarm(); again(); });
                ctl.appendChild(msg); ctl.appendChild(yes); ctl.appendChild(no); no.focus();
            });
            ctl.appendChild(b);
        });
        const said = rowMsg[r.id]; if (said) { delete rowMsg[r.id]; const m = el('span', said.error ? 'st-error' : 'st-note', said.error || said.note); m.setAttribute('role', said.error ? 'alert' : 'status'); ctl.appendChild(m); }
        item.appendChild(ctl); host.appendChild(item);
    }
    let drawing = 0;
    async function render(host) {
        host = host || document.getElementById('storageManager'); if (!host) return;
        const mine = ++drawing;
        let model; try { model = buildModel(await gather()); } catch (e) { model = null; }
        if (mine !== drawing || !host.isConnected) return;            // a newer draw took over, or the page was closed
        host.textContent = '';
        if (!model) { host.appendChild(el('div', 'settings-item', 'Storage could not be read.')); return; }
        const again = () => render(host);
        const u = el('div', 'st-usage'); u.dataset.stRow = 'usage';
        u.appendChild(el('div', 'st-usage-text', model.usage.text));
        const line = el('div', 'st-usage-line'); const fill = el('div', 'st-usage-fill st-' + model.usage.tone); fill.style.width = (model.usage.pct == null ? 0 : model.usage.pct) + '%'; line.appendChild(fill); u.appendChild(line);
        if (model.usage.note) u.appendChild(el('div', 'st-usage-note', model.usage.note));
        model.sections.forEach((s, n) => {
            const h = el('h3', 'settings-category-title', s.title); host.appendChild(h);
            if (n === 0) host.appendChild(u);
            s.rows.forEach((r) => drawRow(r, host, again));
        });
    }
    W.CodeMiniStorageUI = Object.freeze({ render, buildModel, fmtBytes });
})(typeof window !== 'undefined' ? window : globalThis);
