// CodeMini Share, Receive (spec 24). Nothing is trusted: every path is checked, only listed files are read,
// each must match its fingerprint, and nothing is written until the person says so.
(function (root) {
    'use strict';
    const MAX_FILES = 5000, MAX_BYTES = 100 * 1024 * 1024;
    const safePath = p => typeof p === 'string' && p.length < 1000 && p.split('/').every(s => s && s !== '.' && s !== '..' && s !== '.git' && !/[\\\x00-\x1f]/.test(s));

    // A CodeMini JSON export: records linked by parentId. It carries no fingerprints.
    function readJson(text) {
        const records = JSON.parse(text);
        if (!Array.isArray(records) || records.length > MAX_FILES) throw new Error('This is not a CodeMini export, or it is too large.');
        const byId = new Map(records.map(r => [r.id, r]));
        let total = 0;
        const rows = records.filter(r => r && r.type === 'file' && !r.isLocked).map(r => {
            const parts = [r.name];
            for (let p = byId.get(r.parentId), n = 0; p && n < 64; p = byId.get(p.parentId), n++) parts.unshift(p.name);
            const path = parts.join('/');
            if (!safePath(path)) return { path, why: 'unsafe path' };
            const bytes = r.encoding === 'base64' ? Uint8Array.from(atob(String(r.content || '')), c => c.charCodeAt(0)) : new TextEncoder().encode(String(r.content || ''));
            total += bytes.length;
            if (total > MAX_BYTES) throw new Error('This export is more than 100 MB.');
            return { path, bytes };
        });
        return { rows, createdAt: '', unchecked: true };
    }

    // A password package holds only the KDF settings and payload.bin, which is a whole ordinary package
    // (names, contents list and files) sealed with Shield. Nothing about the files is readable without it.
    async function unlock(zip, info, { shield, password }) {
        const payload = zip.file('payload.bin');
        if (info.mode !== 'password' || !payload || !shield?.validIter(info.iterations) || !shield.validSalt(info.salt)) throw new Error('This encrypted package is damaged or not supported.');
        if ((payload._data?.uncompressedSize || 0) > MAX_BYTES * 1.1) throw new Error('The package is more than 100 MB.');
        if (!password) throw Object.assign(new Error('This package needs a password.'), { needsPassword: true });
        const key = await shield.deriveKey(password, shield.fromB64(info.salt), info.iterations, { normalize: 'NFC' });
        try {
            return await shield.decrypt(key, { iv: info.iv, ct: shield.toB64(await payload.async('uint8array')) }, 'cmpack:v1:password');
        } catch (e) {
            throw Object.assign(new Error('Wrong password, or the package was changed.'), { needsPassword: true });
        }
    }

    async function readPack(data, options) {
        const { JSZip, subtle } = options;
        if (new Uint8Array(data || [], 0, data ? 1 : 0)[0] === 91) return readJson(new TextDecoder().decode(data)); // "["
        const zip = await JSZip.loadAsync(data);
        // Judged from the listing, before anything is unpacked (paths are checked file by file below).
        const bomb = root.CodeMiniGuardScan?.archive(Object.values(zip.files || {}).filter(f => !f.dir).map((f, i) => ({ name: String(i), size: f._data?.uncompressedSize || 0, packed: f._data?.compressedSize || 0 })));
        if (bomb) throw new Error(bomb);
        const entry = zip.file('manifest.json');
        if (!entry) {
            // A plain ZIP: same path and size rules, but nothing to compare the files with.
            const files = Object.values(zip.files || {}).filter(f => !f.dir);
            if (!files.length || files.length > MAX_FILES) throw new Error('The ZIP is empty or has too many files.');
            const out = [];
            let size = 0;
            for (const f of files) {
                if (!safePath(f.name) || (f.unsafeOriginalName && f.unsafeOriginalName !== f.name)) { out.push({ path: f.unsafeOriginalName || f.name, why: 'unsafe path' }); continue; }
                if (size + (f._data?.uncompressedSize || 0) > MAX_BYTES) throw new Error('The package unpacks to more than 100 MB.');
                const bytes = await f.async('uint8array');
                size += bytes.length;
                if (size > MAX_BYTES) throw new Error('The package unpacks to more than 100 MB.');
                out.push({ path: f.name, bytes });
            }
            return { rows: out, createdAt: '', unchecked: true };
        }
        const manifest = JSON.parse(await entry.async('string'));
        if (manifest.format !== 'codemini-pack' || manifest.version !== 1) throw new Error('This package format is not supported.');
        if (manifest.encryption) {
            if (options.inner) throw new Error('A package inside a package cannot be encrypted again.');
            return { ...await readPack(await unlock(zip, manifest.encryption, options), { JSZip, subtle, inner: true }), encrypted: true };
        }
        if (!Array.isArray(manifest.items) || manifest.items.length > MAX_FILES) throw new Error('The package list is missing or too long.');
        const rows = [], seen = new Set();
        let total = 0;
        for (const item of manifest.items) {
            const path = String(item?.path), row = { path };
            rows.push(row);
            if (!safePath(item?.path)) { row.why = 'unsafe path'; continue; }
            if (seen.has(path.toLowerCase())) { row.why = 'listed twice'; continue; }
            seen.add(path.toLowerCase());
            const file = zip.file('files/' + path);
            if (!file) { row.why = 'missing from the package'; continue; }
            // The declared size is checked before unpacking, so a small ZIP cannot expand without limit.
            const declared = file._data?.uncompressedSize || 0;
            if (total + declared > MAX_BYTES) throw new Error('The package unpacks to more than 100 MB.');
            const bytes = await file.async('uint8array');
            total += bytes.length;
            if (total > MAX_BYTES) throw new Error('The package unpacks to more than 100 MB.');
            const hash = [...new Uint8Array(await subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
            if (hash !== item.sha256) { row.why = 'damaged or changed (fingerprint differs)'; continue; }
            row.bytes = bytes;
        }
        return { rows, createdAt: String(manifest.createdAt || '') };
    }

    function contentOf(bytes) {
        try {
            if (!bytes.includes(0)) return { content: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) };
        } catch (e) { /* not text */ }
        let raw = '';
        for (let i = 0; i < bytes.length; i += 32768) raw += String.fromCharCode(...bytes.subarray(i, i + 32768));
        return { content: btoa(raw), encoding: 'base64' };
    }

    // choice: 'keep' (number the new one), 'replace' or 'skip'. Locked items and open files are never replaced.
    function planImport(records, files, parentId, choice, openIds, newId) {
        const all = records.slice(), puts = [], skipped = [];
        const find = (parent, name) => all.find(r => (r.parentId || 'root') === parent && String(r.name).toLowerCase() === name.toLowerCase());
        const add = r => { all.push(r); puts.push(r); return r; };
        for (const file of files) {
            const parts = file.path.split('/'), name = parts.pop();
            let parent = parentId, blocked = '';
            for (const part of parts) {
                let dir = find(parent, part);
                if (dir && (dir.type === 'file' || dir.isLocked)) { blocked = dir.isLocked ? 'folder is locked' : 'a file has that folder name'; break; }
                if (!dir) dir = add({ id: newId(), parentId: parent, name: part, type: 'folder', timestamp: Date.now() });
                parent = dir.id;
            }
            if (blocked) { skipped.push(`${file.path} (${blocked})`); continue; }
            const old = find(parent, name);
            const what = typeof choice === 'function' ? choice(file.path) : choice;
            const fresh = n => add({ id: newId(), parentId: parent, name: n, type: 'file', ...contentOf(file.bytes), timestamp: Date.now() });
            if (!old) fresh(name);
            else if (what === 'skip') skipped.push(file.path);
            else if (what === 'replace') {
                if (old.isLocked || old.type !== 'file' || openIds.has(old.id)) { skipped.push(`${file.path} (${old.isLocked ? 'locked' : openIds.has(old.id) ? 'open in a tab' : 'is a folder'})`); continue; }
                const next = { ...old, ...contentOf(file.bytes), timestamp: Date.now() };
                if (!contentOf(file.bytes).encoding) delete next.encoding;
                puts.push(next);
            } else {
                let n = 2, other = name;
                while (find(parent, other)) other = name.replace(/(\.[^.]*)?$/, ` (${n++})$1`);
                fresh(other);
            }
        }
        return { puts, skipped };
    }

    if (typeof module !== 'undefined' && module.exports) module.exports = { readPack, planImport };
    else root.CodeMiniReceive = Object.freeze({ readPack, planImport, contentOf });
})(typeof window !== 'undefined' ? window : globalThis);
