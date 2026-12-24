// Settings > Storage > YOUR WORK (UI/UX specs, feature 31): what each workspace (and the window's own files) takes, with Export and Delete. The rules
// that do not need a browser (measuring, what goes into a ZIP and where, how long ago) are exported for Node; the browser half reads each database
// read-only, builds the ZIP the same way the Explorer's ZIP download does, and deletes a workspace the same way the workspace switcher does.
//
// Honest limits: sizes are the stored text or decoded base64 length, not the database's real footprint (that is in the Usage estimate above it);
// "last changed" is the newest file timestamp (the app does not record when a workspace was last opened); only the active window's work is listed.
(function (root) {
    'use strict';
    const W = typeof window !== 'undefined' ? window : null;
    const DAY = 86400000;

    const isContainer = (r) => !!r && (r.type === 'folder' || r.type === 'workspace');
    function sizeOf(r) {
        if (!r || isContainer(r)) return 0;
        const c = r.content;
        if (typeof c === 'string') return r.encoding === 'base64' ? Math.floor(c.length * 3 / 4) : c.length;
        if (c && typeof c.byteLength === 'number') return c.byteLength;
        if (c && typeof c.size === 'number') return c.size;
        return 0;
    }
    // records: every record of one database. skipTypes: record types that are not the person's files here (the window's own database also holds the
    // workspace records, which are not files).
    function measure(records, opts) {
        const skip = new Set((opts && opts.skipTypes) || []);
        const out = { files: 0, folders: 0, bytes: 0, last: 0, locked: 0 };
        (records || []).forEach((r) => {
            if (!r || skip.has(r.type)) return;
            if (r.type === 'folder') out.folders++;
            else { out.files++; out.bytes += sizeOf(r); if (r.isLocked) out.locked++; }
            const ts = Number(r.timestamp) || 0; if (ts > out.last) out.last = ts;
        });
        return out;
    }

    const clean = (name) => { const n = String(name == null ? '' : name).replace(/[\\/]+/g, '_').replace(/^\.+$/, '_').trim(); return n || 'untitled'; };
    // The files of a database as ZIP entries, folders and all. topIds: parent ids that mean "at the top" ('root', and a workspace's own id);
    // a record whose parent is not in the database is put at the top too, so nothing is silently left out. Locked files are skipped (their text is
    // encrypted in storage, as in the Explorer's ZIP) and counted. Names that repeat in one folder get " (2)".
    function zipPlan(records, topIds, opts) {
        const skip = new Set((opts && opts.skipTypes) || []);
        const recs = (records || []).filter((r) => r && !skip.has(r.type));
        const ids = new Set(recs.map((r) => r.id));
        const tops = new Set(topIds || ['root']);
        const kids = new Map();
        recs.forEach((r) => { const p = tops.has(r.parentId || 'root') || !ids.has(r.parentId) ? '\u0000top' : r.parentId; if (!kids.has(p)) kids.set(p, []); kids.get(p).push(r); });
        const entries = [], seen = new Set(); let lockedSkipped = 0;
        const walk = (parent, prefix) => {
            const used = new Set();
            (kids.get(parent) || []).forEach((r) => {
                if (seen.has(r.id)) return; seen.add(r.id);       // a corrupt parent loop cannot make it run forever
                let base = clean(r.name), name = base, n = 2; while (used.has(name.toLowerCase())) name = base + ' (' + n++ + ')'; used.add(name.toLowerCase());
                if (r.type === 'folder') { entries.push({ path: prefix + name + '/', dir: true }); walk(r.id, prefix + name + '/'); }
                else if (r.isLocked) lockedSkipped++;
                else entries.push({ path: prefix + name, dir: false, record: r });
            });
        };
        walk('\u0000top', '');
        return { entries, lockedSkipped };
    }

    function ago(ts, now) {
        if (!ts) return 'never';
        const d = Math.floor(((now || Date.now()) - ts) / DAY);
        if (d <= 0) return 'today'; if (d === 1) return 'yesterday'; if (d < 31) return d + ' days ago';
        if (d < 365) { const m = Math.floor(d / 30); return m + (m === 1 ? ' month ago' : ' months ago'); }
        const y = Math.floor(d / 365); return y + (y === 1 ? ' year ago' : ' years ago');
    }
    const stamp = (now) => new Date(now || Date.now()).toISOString().slice(0, 10);
    const fileNameFor = (name, now) => clean(name).replace(/\s+/g, '-') + '-' + stamp(now) + '.zip';

    const api = { sizeOf, measure, zipPlan, ago, fileNameFor, clean };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (!W || typeof indexedDB === 'undefined') return;

    // ---- browser: read-only access to a database ----
    async function exists(name) { try { const l = indexedDB.databases ? await indexedDB.databases() : null; return !l || l.some((d) => d.name === name); } catch (e) { return true; } }
    // Opens without a version number, so it can never create a database or upgrade one; an absent database or one without a files store reads as empty.
    async function readAll(name) {
        if (!(await exists(name))) return [];
        return new Promise((res, rej) => {
            const r = indexedDB.open(name);
            r.onerror = () => rej(r.error || new Error('Could not open ' + name));
            r.onsuccess = () => {
                const d = r.result;
                if (!d.objectStoreNames.contains('filesystem')) { d.close(); return res([]); }
                const q = d.transaction('filesystem', 'readonly').objectStore('filesystem').getAll();
                q.onsuccess = () => { d.close(); res(q.result || []); };
                q.onerror = () => { d.close(); rej(q.error); };
            };
        });
    }
    const rootDb = () => (typeof cellActiveWindow !== 'undefined' && cellActiveWindow ? cellActiveWindow.db : 'CodeMiniDB');
    const dbOf = (ws) => ws.db || ('CodeMiniDB_WS_' + ws.id);
    // The things listed under YOUR WORK: the window's own files, then each workspace.
    function items() {
        const list = [{ id: 'root', name: 'Files in this window', db: rootDb(), root: true, skipTypes: ['workspace'], topIds: ['root'] }];
        (W.workspacesList || []).filter((w) => w && w.type === 'workspace').forEach((w) => list.push({ id: w.id, name: w.name || 'Workspace', db: dbOf(w), root: false, skipTypes: [], topIds: ['root', w.id] }));
        const open = (typeof folderStack !== 'undefined' && folderStack && folderStack[0]) ? folderStack[0].id : 'root';
        list.forEach((x) => { x.open = x.id === open; });
        return list;
    }
    async function measureAll() {
        const out = {};
        for (const it of items()) { try { out[it.id] = Object.assign({ ok: true }, measure(await readAll(it.db), { skipTypes: it.skipTypes })); } catch (e) { out[it.id] = { ok: false, error: (e && e.message) || String(e) }; } }
        return out;
    }
    async function exportZip(id) {
        const it = items().find((x) => x.id === id); if (!it) return { error: 'That workspace is not in this window any more.' };
        const records = await readAll(it.db);
        const plan = zipPlan(records, it.topIds, { skipTypes: it.skipTypes });
        if (!plan.entries.some((e) => !e.dir)) return { error: plan.lockedSkipped ? 'Every file in it is locked, and locked files cannot be put in a ZIP. Remove the locks first.' : 'There are no files to export.' };
        const JSZipLib = await (typeof loadJSZip === 'function' ? loadJSZip() : Promise.reject(new Error('The ZIP library is not available.')));
        const zip = new JSZipLib();
        plan.entries.forEach((e) => { if (e.dir) zip.folder(e.path.replace(/\/$/, '')); else if (e.record.encoding === 'base64') zip.file(e.path, e.record.content || '', { base64: true }); else zip.file(e.path, e.record.content || ''); });
        const blob = await zip.generateAsync({ type: 'blob' });
        if (typeof triggerBlobDownload === 'function') triggerBlobDownload(blob, fileNameFor(it.name));
        else { const u = URL.createObjectURL(blob), a = document.createElement('a'); a.href = u; a.download = fileNameFor(it.name); a.click(); setTimeout(() => URL.revokeObjectURL(u), 4000); }
        return { ok: true, files: plan.entries.filter((e) => !e.dir).length, lockedSkipped: plan.lockedSkipped };
    }
    // Same steps as the workspace switcher's delete (script.js): leave it if it is open, remove its record from the window's root database, delete its
    // own database, its Local History and its trust decision, and anything of it in the Trash Bin.
    async function deleteWorkspace(id) {
        const ws = (W.workspacesList || []).find((w) => w && w.id === id && w.type === 'workspace'); if (!ws) return { error: 'That workspace is not in this window any more.' };
        const wsDb = dbOf(ws), rdb = rootDb();
        if (typeof folderStack !== 'undefined' && folderStack[0] && folderStack[0].id === ws.id && typeof initDatabase === 'function') {
            await new Promise((res) => initDatabase(rdb, () => { folderStack = [{ id: 'root', name: 'CodeMini' }]; res(); }));     // a database cannot be deleted while this page has it open
        }
        await new Promise((res, rej) => {
            const rq = indexedDB.open(rdb, (W.CODEMINI_DB_VERSION || 4));
            rq.onupgradeneeded = (e) => { if (W.ensureCodeMiniSchema) W.ensureCodeMiniSchema(e.target.result); };
            rq.onerror = () => rej(rq.error);
            rq.onsuccess = (e) => { const d = e.target.result; const tx = d.transaction('filesystem', 'readwrite'); tx.objectStore('filesystem').delete(ws.id); tx.oncomplete = () => { d.close(); res(); }; tx.onerror = () => { d.close(); rej(tx.error); }; };
        });
        try { indexedDB.deleteDatabase(wsDb); } catch (e) { /* completes when nothing holds it open */ }
        try { await W.CodeMiniGuardStore?.dropForDatabases([wsDb]); } catch (e) { /* stays held, never run */ }
        try { if (W.CodeMiniHistory && W.CodeMiniHistory.purgeDatabases) await W.CodeMiniHistory.purgeDatabases([wsDb]); } catch (e) { /* history is a convenience */ }
        try { if (W.WorkspaceTrust && W.WorkspaceTrust.forget) W.WorkspaceTrust.forget(wsDb); } catch (e) { /* none saved */ }
        try { const bin = W.recycleBin; if (bin) for (let i = bin.length - 1; i >= 0; i--) { if (bin[i] && bin[i]._db === wsDb) bin.splice(i, 1); } } catch (e) { /* ignore */ }
        try { if (typeof loadFilesFromDB === 'function') loadFilesFromDB(); } catch (e) { /* not drawn */ }
        return { ok: true };
    }
    // The records of one database (read-only), without the given record types: for the Profile activity's one-time seeding.
    async function readRecords(name, skipTypes) { const skip = new Set(skipTypes || []); return (await readAll(name)).filter((r) => r && !skip.has(r.type)); }
    W.CodeMiniWork = Object.freeze(Object.assign({}, api, { items, measureAll, exportZip, deleteWorkspace, readRecords }));
})(typeof window !== 'undefined' ? window : globalThis);
