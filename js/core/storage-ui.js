// Settings > Storage (UI/UX specs, feature 31): what CodeMini keeps on this device, how full it is, and the few things you can clear from here.
// The page is described as plain data first (`buildModel`, pure, tested in Node) and drawn from it second (`render`, DOM, tested in a browser).
//
// In this first release (see OPEN-ITEMS): USAGE and Protection, the small key-value storage against its 256 KB / 1 MB rules, HISTORY AND RECOVERY
// (Trash Bin, Local History, Recently closed), APP CACHE (libraries), and SECURITY DATA (informational). Not here yet: YOUR WORK (sizes, export,
// delete per workspace), CLEAN UP suggestions, BACKUP, PREVIEW STORAGE, renaming Factory Reset to "Reset this profile" and "Erase everything".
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
        }] });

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
            closed: (W.recentlyClosed || []).length, history: { days: Number(st.historyMaxDays) || 14, versions: Number(st.historyMaxEntries) || 50 },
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
        if (r.action) {
            const a = r.action, b = el('button', a.danger ? 'settings-danger-btn st-btn' : 'st-btn', a.label); b.type = 'button'; b.dataset.stAction = a.id;
            let armed = null;
            const disarm = () => { clearTimeout(armed); armed = null; };
            const run = async (btn) => { btn.disabled = true; try { await ACTIONS[a.id](); } catch (e) { /* the page redraws with what is true now */ } again(); };
            b.addEventListener('click', () => {
                if (!a.confirm) return run(b);
                // press once to arm: the row shows what will happen with Confirm and Cancel; nothing is deleted yet
                ctl.textContent = '';
                const msg = el('span', 'st-confirm-text', a.confirm); msg.setAttribute('role', 'alert');
                const yes = el('button', 'settings-danger-btn st-btn', 'Confirm'); yes.type = 'button'; yes.dataset.stConfirm = a.id;
                const no = el('button', 'st-btn', 'Cancel'); no.type = 'button'; no.dataset.stCancel = a.id;
                yes.addEventListener('click', () => run(yes)); no.addEventListener('click', () => { disarm(); again(); });
                ctl.appendChild(msg); ctl.appendChild(yes); ctl.appendChild(no); no.focus();
            });
            ctl.appendChild(b);
        }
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
