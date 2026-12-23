// CodeMini Share, Send (spec 24): a .cmpack is a ZIP holding manifest.json and the files, each with a SHA-256.
(function (root) {
    'use strict';
    const LIMIT = 300 * 1024 * 1024;
    const SECRETS = [
        [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'a private key'],
        [/gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}/, 'a GitHub token'],
        [/\bAKIA[0-9A-Z]{16}\b/, 'an AWS access key'],
        [/\bsk-[A-Za-z0-9_-]{20,}|\bAIza[0-9A-Za-z_-]{35}|\bxox[abprs]-[A-Za-z0-9-]{10,}/, 'an API key or token'],
        [/(password|passwd|secret|api[_-]?key|access[_-]?token)["']?\s*[:=]\s*["'][^"'\s]{8,}["']/i, 'a password or key written in the file']
    ];
    const safeName = n => typeof n === 'string' && n !== '' && n !== '.' && n !== '..' && !/[\/\\\x00-\x1f]/.test(n);

    function bytesOf(r) {
        if (r.encoding !== 'base64') return new TextEncoder().encode(String(r.content || ''));
        const raw = atob(String(r.content || '').replace(/^data:[^,]*,/, ''));
        return Uint8Array.from(raw, c => c.charCodeAt(0));
    }
    function secretIn(r, path) {
        if (/(^|\/)\.env(\.(?!example|sample)[^/]*)?$/i.test(path)) return 'an environment file, which usually holds secrets';
        // Binary uploads are stored as base64 too, so decode before looking; a NUL byte means it is not text.
        const bytes = bytesOf(r);
        if (bytes.length > 2000000 || bytes.includes(0)) return null;
        const text = new TextDecoder().decode(bytes);
        const hit = SECRETS.find(([re]) => re.test(text));
        return hit ? hit[1] : null;
    }

    // ids: the chosen records, or null for the whole workspace. Locked items never leave, nor does anything inside them.
    function plan(records, ids, options) {
        const byId = new Map(records.map(r => [r.id, r]));
        const kids = new Map();
        records.forEach(r => { const p = r.parentId || 'root'; if (!kids.has(p)) kids.set(p, []); kids.get(p).push(r); });
        const above = r => { const out = []; for (let p = byId.get(r.parentId); p && !out.includes(p); p = byId.get(p.parentId)) out.push(p); return out; };
        const chosen = ids ? ids.map(id => byId.get(id)).filter(Boolean) : (kids.get('root') || []);
        const roots = chosen.filter(r => !above(r).some(p => chosen.includes(p)));
        const items = [], locked = [], unsafe = [], seen = new Set(), used = new Set();
        const walk = (r, prefix, name) => {
            if (seen.has(r.id)) return;
            seen.add(r.id);
            const path = prefix + name;
            if (r.isLocked) { locked.push(path); return; }
            if (!safeName(name)) { unsafe.push(path); return; }
            if (r.type === 'folder' || r.type === 'workspace') {
                if (name === '.git' || (name === '.codemini' && !options?.includeConfig)) return;
                (kids.get(r.id) || []).forEach(c => walk(c, path + '/', c.name));
            } else if (r.type === 'file') items.push({ path, record: r, secret: secretIn(r, path) });
        };
        roots.forEach(r => {
            if (above(r).some(p => p.isLocked)) { locked.push(r.name); return; }
            // Two chosen items can share a name; the second one is numbered rather than overwriting the first.
            let name = r.name;
            for (let n = 2; used.has(String(name).toLowerCase()); n++) name = String(r.name).replace(/(\.[^.]*)?$/, ` (${n})$1`);
            used.add(String(name).toLowerCase());
            walk(r, '', name);
        });
        return { items, locked, unsafe };
    }

    // Outputs can show data or tokens printed while running, so they stay behind unless asked for.
    function withoutOutputs(record) {
        try {
            const book = JSON.parse(record.content);
            book.cells.forEach(c => { c.outputs = []; delete c.execution_count; if (c.metadata) delete c.metadata.executionCount; });
            return new TextEncoder().encode(JSON.stringify(book));
        } catch (e) { throw new Error(record.name + ' could not be read, so its outputs cannot be removed. Untick it, or include outputs.'); }
    }

    // Returns { zip, manifest }. JSZip and crypto.subtle are passed in so this can be tested.
    async function build(items, { JSZip, subtle, app, includeConfig, includeOutputs }) {
        const zip = new JSZip(), list = [];
        let total = 0;
        for (const item of items) {
            const strip = !includeOutputs && /\.ipynb$/i.test(item.path) && item.record.encoding !== 'base64' && String(item.record.content || '').trim();
            const bytes = strip ? withoutOutputs(item.record) : bytesOf(item.record);
            total += bytes.length;
            if (total > LIMIT) throw new Error('This is over 300 MB. Choose fewer files.');
            const sha256 = [...new Uint8Array(await subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
            zip.file('files/' + item.path, bytes);
            list.push({ kind: /\.ipynb$/i.test(item.path) ? 'notebook' : 'files', path: item.path, size: bytes.length, sha256 });
        }
        const manifest = { format: 'codemini-pack', version: 1, app, createdAt: new Date().toISOString(), items: list, options: { includeConfig: !!includeConfig, includeOutputs: !!includeOutputs, encrypted: false } };
        zip.file('manifest.json', JSON.stringify(manifest, null, 2));
        return { zip, manifest };
    }

    if (typeof module !== 'undefined' && module.exports) { module.exports = { plan, build }; return; }

    function node(tag, cls, text) {
        const el = document.createElement(tag);
        if (cls) el.className = cls;
        if (text) el.textContent = text;
        return el;
    }
    const readAll = database => new Promise((resolve, reject) => {
        const request = database.transaction('filesystem', 'readonly').objectStore('filesystem').getAll();
        request.onsuccess = () => resolve(request.result || []);
        request.onerror = () => reject(request.error);
    });

    // targets: Explorer records, or nothing for the whole workspace.
    async function open(targets) {
        document.getElementById('shareDialog')?.remove();
        const database = db; // a window switch must not change what is being sent
        const ids = targets?.length ? targets.map(t => t.id) : null;
        const veil = node('div', 'share-veil'), box = node('div', 'share-box');
        veil.id = 'shareDialog';
        box.setAttribute('role', 'dialog');
        box.setAttribute('aria-modal', 'true');
        box.setAttribute('aria-label', 'Share: send files');
        veil.appendChild(box);
        document.body.appendChild(veil);
        const close = () => veil.remove();
        veil.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
        const button = (parent, text, run) => { const b = node('button', 'st-btn', text); b.type = 'button'; b.addEventListener('click', run); parent.appendChild(b); return b; };

        let includeConfig = false, includeOutputs = false;
        const picked = new Map(); // path -> ticked
        async function draw() {
            let found;
            try { found = plan(await readAll(database), ids, { includeConfig }); }
            catch (e) { box.textContent = 'The files could not be read.'; button(box, 'Close', close); return; }
            box.textContent = '';
            box.append(node('h3', '', 'Send files'), node('p', '', 'Creates a .cmpack file. It is not encrypted, so anyone who gets it can read it.'));
            const list = node('div', 'share-list');
            const count = node('p', '');
            found.items.forEach(item => {
                if (!picked.has(item.path)) picked.set(item.path, !item.secret);
                const row = node('label', 'share-row'), tick = node('input');
                tick.type = 'checkbox';
                tick.checked = picked.get(item.path);
                tick.addEventListener('change', () => { picked.set(item.path, tick.checked); tally(); });
                const text = node('span', '', item.path);
                if (item.secret) text.appendChild(node('em', '', `Left out: may contain ${item.secret}. Tick to send anyway.`));
                row.append(tick, text);
                list.appendChild(row);
            });
            box.appendChild(list);
            if (found.locked.length) box.appendChild(node('p', '', `Locked, never sent: ${found.locked.join(', ')}`));
            if (found.unsafe.length) box.appendChild(node('p', '', `Names that are not safe to unpack, left out: ${found.unsafe.join(', ')}`));
            const config = node('label', 'share-row'), configTick = node('input');
            configTick.type = 'checkbox';
            configTick.checked = includeConfig;
            configTick.addEventListener('change', () => { includeConfig = configTick.checked; draw(); });
            config.append(configTick, node('span', '', 'Include .codemini settings folders (they can contain tasks that run commands)'));
            box.appendChild(config);
            if (found.items.some(i => /\.ipynb$/i.test(i.path))) {
                const row = node('label', 'share-row'), tick = node('input');
                tick.type = 'checkbox';
                tick.checked = includeOutputs;
                tick.addEventListener('change', () => { includeOutputs = tick.checked; });
                row.append(tick, node('span', '', 'Include notebook outputs'));
                box.appendChild(row);
            }
            box.appendChild(count);

            const actions = node('div', 'share-actions');
            const chosen = () => found.items.filter(i => picked.get(i.path));
            const make = async () => {
                const task = window.CodeMiniBackground?.start({ kind: 'export', title: 'Create package', source: 'Share' });
                try {
                    const { zip, manifest } = await build(chosen(), { JSZip: await loadJSZip(), subtle: crypto.subtle, app: window.APP_INFO?.version || '', includeConfig, includeOutputs });
                    const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
                    task?.finish('success', `${manifest.items.length} file(s)`);
                    return new File([blob], `project-${new Date().toISOString().slice(0, 10)}.cmpack`, { type: 'application/zip' });
                } catch (e) {
                    task?.fail(String(e.message || e));
                    count.textContent = 'The package was not created: ' + (e.message || e);
                    return null;
                }
            };
            const download = button(actions, 'Download', async () => { const file = await make(); if (file) { triggerBlobDownload(file, file.name); close(); } });
            const probe = new File(['x'], 'x.zip', { type: 'application/zip' });
            let share = null;
            if (navigator.canShare?.({ files: [probe] })) share = button(actions, 'Share...', async () => {
                const file = await make();
                if (!file) return;
                try { await navigator.share({ files: [file] }); close(); }
                catch (e) { if (e.name !== 'AbortError') count.textContent = 'This device did not accept the file. Use Download instead.'; }
            });
            button(actions, 'Cancel', close);
            box.appendChild(actions);
            function tally() {
                const n = chosen().length;
                count.textContent = n ? `${n} file(s) will be sent.` : 'Nothing is chosen.';
                [download, share].forEach(b => { if (b) b.disabled = !n; });
            }
            tally();
        }
        await draw();
    }
    root.CodeMiniShare = Object.freeze({ open });
})(typeof window !== 'undefined' ? window : globalThis);
