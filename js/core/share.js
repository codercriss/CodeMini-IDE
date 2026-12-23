// CodeMini Share, Send (spec 24): a .cmpack is a ZIP holding manifest.json and the files, each with a SHA-256.
(function (root) {
    'use strict';
    const LIMIT = 100 * 1024 * 1024;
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
            if (total > LIMIT) throw new Error('This is over 100 MB. Choose fewer files.');
            const sha256 = [...new Uint8Array(await subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
            zip.file('files/' + item.path, bytes);
            list.push({ kind: /\.ipynb$/i.test(item.path) ? 'notebook' : 'files', path: item.path, size: bytes.length, sha256 });
        }
        const manifest = { format: 'codemini-pack', version: 1, app, createdAt: new Date().toISOString(), items: list, options: { includeConfig: !!includeConfig, includeOutputs: !!includeOutputs, encrypted: false } };
        zip.file('manifest.json', JSON.stringify(manifest, null, 2));
        return { zip, manifest };
    }

    // Wraps a finished package (bytes) behind a password, using Shield's PBKDF2 and AES-256-GCM.
    async function lock(bytes, password, { JSZip, shield }) {
        const salt = shield.randomBytes(16), iterations = shield.KDF.ITER;
        const key = await shield.deriveKey(password, salt, iterations, { normalize: 'NFC' });
        const sealed = await shield.encrypt(key, bytes, 'cmpack:v1:password');
        const zip = new JSZip();
        zip.file('manifest.json', JSON.stringify({ format: 'codemini-pack', version: 1, encryption: { mode: 'password', kdf: shield.KDF.name, iterations, salt: shield.toB64(salt), iv: sealed.iv } }));
        zip.file('payload.bin', shield.fromB64(sealed.ct));
        return zip;
    }

    if (typeof module !== 'undefined' && module.exports) { module.exports = { plan, build, lock }; return; }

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

    const button = (parent, text, run) => { const b = node('button', 'st-btn', text); b.type = 'button'; b.addEventListener('click', run); parent.appendChild(b); return b; };

    // ---- the sidebar (spec 24: header, tabs, sections) ----
    const size = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
    function icon(cls) { const i = node('i', cls); i.setAttribute('aria-hidden', 'true'); return i; }
    function fileIcon(path) {
        const span = node('span', 'share-icon');
        // The shared icon mapping, copied as a class and a colour so no markup is built from a file name.
        const html = typeof getFileIconHTML === 'function' ? getFileIconHTML(path.split('/').pop()) : '';
        const mark = icon(/<i class="([^"]*)"/.exec(html)?.[1] || 'ri-file-line');
        mark.style.color = /[; "]color:\s*([^;"]+)/.exec(html)?.[1] || '';
        span.appendChild(mark);
        return span;
    }
    function section(parent, title, count) {
        const head = node('div', 'sb-section-header', title);
        if (count !== undefined) head.appendChild(node('span', 'sb-count-badge', String(count)));
        parent.appendChild(head);
    }
    function option(parent, label, checked, change) {
        const row = node('label', 'share-row'), tick = node('input');
        tick.type = 'checkbox';
        tick.checked = checked;
        tick.addEventListener('change', () => change(tick.checked));
        row.append(node('span', 'share-name', label), tick);
        parent.appendChild(row);
    }
    function reveal() {
        const side = document.getElementById('shareSidebar');
        if (!side.classList.contains('open')) {
            window.closeAllSidebars?.();
            side.classList.add('open');
            document.getElementById('menuShare')?.classList.add('active');
            window.saveCurrentUIState?.();
        }
        return side;
    }
    let current = 'send', lastTargets = null;
    function show(tab) {
        current = tab;
        const side = reveal();
        side.textContent = '';
        const head = node('div', 'sb-header'), tools = node('div', 'sb-tools');
        [['ri-refresh-line', 'Refresh', () => ({ send: () => send(lastTargets), receive, history })[current]()],
            ['ri-close-line', 'Close', () => { window.closeAllSidebars?.(); window.saveCurrentUIState?.(); }]].forEach(([cls, label, run]) => {
            const b = button(tools, '', run);
            b.className = 'sb-icon-btn';
            b.title = label;
            b.setAttribute('aria-label', label);
            b.appendChild(icon(cls));
        });
        head.append(node('span', 'sb-title', 'Share'), tools);
        const tabs = node('div', 'sb-tabs');
        [['send', 'Send', () => send(lastTargets)], ['receive', 'Receive', receive], ['history', 'History', history]].forEach(([id, label, run]) => {
            const b = button(tabs, label, run);
            b.className = 'sb-tab' + (id === tab ? ' active' : '');
            b.setAttribute('aria-pressed', String(id === tab));
        });
        const body = node('div', 'share-body');
        side.append(head, tabs, body);
        return body;
    }

    // skip: files the person had unticked, so Send again does not quietly put them back.
    const ago = at => { const m = Math.round((Date.now() - at) / 60000); return m < 1 ? 'just now' : m < 60 ? m + 'm ago' : m < 1440 ? Math.floor(m / 60) + 'h ago' : new Date(at).toLocaleDateString(); };
    function history() {
        const box = show('history'), store = root.CodeMiniShareHistory, entries = store?.list() || [];
        if (!entries.length) { box.appendChild(node('p', 'share-note', 'Nothing sent or received yet. History keeps names, sizes and times, never contents.')); return; }
        const today = new Date().toDateString();
        [['Today', entries.filter(e => new Date(e.at).toDateString() === today)], ['Earlier', entries.filter(e => new Date(e.at).toDateString() !== today)]].forEach(([title, group]) => {
            if (!group.length) return;
            section(box, title);
            group.forEach(entry => {
                const row = node('div', 'share-row share-entry'), text = node('div', 'share-name', entry.name), actions = node('div', 'share-entry-actions');
                text.appendChild(node('em', 'share-note', [entry.direction, entry.method, size(entry.size), ago(entry.at), entry.encrypted ? 'encrypted' : ''].filter(Boolean).join(', ')));
                const action = (label, run) => { const b = button(actions, label, run); b.className = 'share-link'; b.setAttribute('aria-label', `${label}: ${entry.name}`); };
                if (entry.again) action('Send again', async () => {
                    const all = await readAll(db);
                    const found = entry.again.ids ? all.filter(r => entry.again.ids.includes(r.id)) : null;
                    if (found && !found.length) { actions.appendChild(node('span', 'share-note', 'Those files are gone.')); return; }
                    send(found, entry.again.skip);
                });
                action('Delete', () => { store.remove(entry.id); history(); });
                text.appendChild(actions);
                row.append(icon(entry.direction === 'Sent' ? 'ri-upload-2-line' : 'ri-download-2-line'), text);
                box.appendChild(row);
            });
        });
        // Two steps, inline: the second button is the one that clears.
        const clear = button(box, 'Clear history', () => {
            if (clear.dataset.armed) { store.clear(); history(); return; }
            clear.dataset.armed = '1';
            clear.textContent = 'Click again to clear all history';
        });
        clear.className = 'share-link';
    }

    async function send(targets, skip) {
        lastTargets = targets || null;
        const box = show('send');
        const database = db; // a window switch must not change what is being sent
        const ids = targets?.length ? targets.map(t => t.id) : null;
        let includeConfig = false, includeOutputs = false, encrypt = false;
        const secret = label => { const i = node('input', 'share-select'); i.type = 'password'; i.autocomplete = 'new-password'; i.placeholder = label; i.setAttribute('aria-label', label); return i; };
        const first = secret('Password (8 or more characters)'), again = secret('Type it again');
        const picked = new Map();
        async function draw() {
            let found;
            try { found = plan(await readAll(database), ids, { includeConfig }); }
            catch (e) { box.textContent = 'The files could not be read.'; return; }
            box.textContent = '';
            found.items.forEach(i => { if (!picked.has(i.path)) picked.set(i.path, !i.secret && !skip?.includes(i.record.id)); });
            const chosen = () => found.items.filter(i => picked.get(i.path));
            section(box, 'What to send', found.items.length);
            box.appendChild(node('p', 'share-note', ids ? 'The items you chose in the Explorer.' : 'This whole workspace. To send only some items, right-click them in the Explorer and choose Share...'));
            found.items.forEach(item => {
                const row = node('label', 'share-row' + (item.secret ? ' share-warn' : '')), tick = node('input');
                tick.type = 'checkbox';
                tick.checked = picked.get(item.path);
                tick.addEventListener('change', () => { picked.set(item.path, tick.checked); tally(); });
                const name = node('span', 'share-name', item.path);
                if (item.secret) name.appendChild(node('em', '', `May contain ${item.secret}. Tick to send anyway.`));
                row.append(tick, fileIcon(item.path), name, node('span', 'share-size', size(bytesOf(item.record).length)));
                box.appendChild(row);
            });
            found.locked.concat(found.unsafe).forEach(path => {
                const row = node('div', 'share-row');
                row.append(icon('ri-lock-line'), node('span', 'share-name', path), node('span', 'share-size', found.locked.includes(path) ? 'Locked, never sent' : 'Unsafe name'));
                box.appendChild(row);
            });
            section(box, 'Options');
            option(box, 'Include .codemini settings (can contain tasks)', includeConfig, on => { includeConfig = on; draw(); });
            option(box, 'Include notebook outputs', includeOutputs, on => { includeOutputs = on; });
            const fields = node('div', 'share-password');
            fields.append(first, again, node('p', 'share-note share-warn', 'A forgotten password cannot be recovered. Send it separately from the file.'));
            const how = node('p', 'share-note');
            const explain = () => {
                fields.hidden = !encrypt;
                how.textContent = 'File: a .cmpack you can download or pass on. ' + (encrypt ? 'Its file names and contents need the password.' : 'It is not encrypted, so anyone who gets it can read it.');
            };
            option(box, 'Encrypt with a password', encrypt, on => { encrypt = on; explain(); });
            box.appendChild(fields);
            section(box, 'How to send');
            box.appendChild(how);
            explain();
            const steps = node('p', 'share-note'), result = node('div', '');
            steps.setAttribute('role', 'status');
            const go = button(box, 'Create package', async () => {
                const items = chosen(), password = encrypt ? first.value : '';
                if (encrypt && ([...password].length < 8 || password !== again.value)) {
                    steps.textContent = password !== again.value ? 'The two passwords do not match.' : 'Use at least 8 characters.';
                    return;
                }
                go.disabled = true;
                result.textContent = '';
                const task = window.CodeMiniBackground?.start({ kind: 'export', title: 'Create package', source: 'Share' });
                const step = text => { steps.textContent = text; task?.update({ detail: text }); };
                try {
                    step('Scanning...');
                    const screened = window.CodeMiniGuard?.screen?.(items.map(i => i.record));
                    step('Packing...');
                    const { zip, manifest } = await build(items, { JSZip: await loadJSZip(), subtle: crypto.subtle, app: window.APP_INFO?.version || '', includeConfig, includeOutputs });
                    let blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
                    if (password) {
                        step('Encrypting...');
                        const sealed = await lock(new Uint8Array(await blob.arrayBuffer()), password, { JSZip: await loadJSZip(), shield: window.CodeMiniShield });
                        blob = await sealed.generateAsync({ type: 'blob' });
                        first.value = again.value = '';
                    }
                    const file = new File([blob], `project-${new Date().toISOString().slice(0, 10)}.cmpack`, { type: 'application/zip' });
                    step('Done');
                    task?.finish('success', `${manifest.items.length} file(s)`);
                    result.appendChild(node('p', 'share-name', `${file.name}, ${size(file.size)}, ${manifest.items.length} file(s)${password ? ', encrypted' : ''}`));
                    result.appendChild(node('p', 'share-note', !screened ? 'CDM Guard did not check these files.' : screened.found.length
                        ? 'CDM Guard flagged: ' + screened.found.map(x => `${x.name} (rule ${x.rule})`).join(', ') : 'CDM Guard found no known risks. That does not mean the files are safe.'));
                    const link = (text, run) => { button(result, text, run).className = 'share-link'; };
                    const again = { ids, skip: found.items.filter(i => !items.includes(i)).map(i => i.record.id) };
                    let noted = false; // one History entry per package, made when it actually leaves
                    const sent = () => { if (!noted) noted = !!root.CodeMiniShareHistory?.add({ direction: 'Sent', name: file.name, size: file.size, encrypted: !!password, again }); };
                    link('Download', () => { triggerBlobDownload(file, file.name); sent(); });
                    if (navigator.canShare?.({ files: [file] })) link('Share...', () => navigator.share({ files: [file] }).then(sent)
                        .catch(e => { if (e.name !== 'AbortError') steps.textContent = 'This device did not accept the file. Use Download.'; }));
                } catch (e) {
                    task?.fail(String(e.message || e));
                    step('The package was not created: ' + (e.message || e));
                }
                go.disabled = false;
            });
            go.className = 'btn-submit share-main';
            box.append(steps, result);
            function tally() { go.disabled = !chosen().length; }
            tally();
        }
        await draw();
    }

    function receive() {
        const box = show('receive');
        const zone = node('label', 'share-drop', 'Drop a .cmpack, ZIP or CodeMini JSON here, or Browse');
        const input = node('input');
        input.type = 'file';
        input.accept = '.cmpack,.zip,.json';
        zone.appendChild(input);
        const out = node('div', '');
        box.append(zone, out);
        const take = file => file && review(file, out);
        input.addEventListener('change', () => take(input.files[0]));
        zone.addEventListener('dragover', e => { e.preventDefault(); e.stopPropagation(); });
        zone.addEventListener('drop', e => { e.preventDefault(); e.stopPropagation(); take(e.dataTransfer.files[0]); });
    }

    async function review(file, out, password) {
        out.textContent = 'Checking...';
        let pack;
        try { pack = await root.CodeMiniReceive.readPack(await file.arrayBuffer(), { JSZip: await loadJSZip(), subtle: crypto.subtle, shield: window.CodeMiniShield, password }); }
        catch (e) {
            out.textContent = '';
            const message = node('p', 'share-note', e.message || 'The file could not be read.');
            message.setAttribute('role', 'status');
            out.appendChild(message);
            if (!e.needsPassword) return;
            const input = node('input', 'share-select');
            input.type = 'password';
            input.autocomplete = 'off';
            input.setAttribute('aria-label', 'Package password');
            const unlockNow = () => input.value && review(file, out, input.value);
            input.addEventListener('keydown', ev => { if (ev.key === 'Enter') unlockNow(); });
            out.appendChild(input);
            button(out, 'Open', unlockNow).className = 'btn-submit share-main';
            input.focus();
            return;
        }
        out.textContent = '';
        const database = db, trust = window.WorkspaceTrust;
        const records = await readAll(database);
        const good = pack.rows.filter(r => r.bytes), picked = new Set(), clashes = new Map();
        const screened = window.CodeMiniGuard?.screen?.(good.map(r => ({ id: r.path, name: r.path, type: 'file', ...root.CodeMiniReceive.contentOf(r.bytes) })));
        const risks = new Map((screened?.found || []).map(f => [f.name, f]));

        section(out, file.name);
        out.appendChild(node('p', 'share-note', 'From: Unknown sender.' + (pack.unchecked ? ' This format has no fingerprints, so damage cannot be detected.' : ' Fingerprints show the files arrived intact, not who sent them.')));
        section(out, 'Guard report');
        out.appendChild(node('span', 'share-pill' + (risks.size || !screened ? ' share-warn' : ''), !screened ? 'Not checked' : risks.size ? `${risks.size} to review` : 'No known risks found'));
        risks.forEach(f => out.appendChild(node('p', 'share-note', `${f.name}: ${f.why} (${f.level}, rule ${f.rule})`)));

        // Imports are restricted: the current workspace is offered only if it already is (or Trust is turned off).
        const restricted = !trust || !trust.isEnabled() || !trust.getState(database.name).trusted;
        const targets = [['new', 'New workspace (restricted)']];
        if (restricted) {
            targets.push(['root', 'This workspace, top level']);
            records.filter(r => r.type === 'folder' && !r.isLocked).forEach(r => targets.push([r.id, 'This workspace: ' + r.name]));
        }
        section(out, 'Target');
        const where = node('select', 'share-select');
        where.setAttribute('aria-label', 'Where to import');
        targets.forEach(([value, text]) => { const o = node('option', '', text); o.value = value; where.appendChild(o); });
        out.appendChild(where);
        if (!restricted) out.appendChild(node('p', 'share-note', 'This workspace is trusted, so the files cannot be added to it.'));
        if (trust && !trust.isEnabled()) out.appendChild(node('p', 'share-note share-warn', 'Workspace Trust is turned off, so imported code is not restricted.'));

        section(out, 'Contents', pack.rows.length);
        const list = node('div', '');
        out.appendChild(list);
        pack.rows.forEach(r => {
            const risk = r.why || risks.get(r.path)?.why || (/(^|\/)\.(codemini|vscode)\//.test(r.path) ? 'settings that can run commands' : '');
            if (r.bytes && !risk) picked.add(r);
        });
        function draw() {
            list.textContent = '';
            const existing = where.value === 'new' ? new Set() : (() => {
                const byId = new Map(records.map(x => [x.id, x]));
                const path = x => { const p = [x.name]; for (let q = byId.get(x.parentId), n = 0; q && x.parentId !== where.value && n < 64; x = q, q = byId.get(q.parentId), n++) p.unshift(q.name); return p.join('/').toLowerCase(); };
                return new Set(records.filter(x => x.type === 'file').map(path));
            })();
            pack.rows.forEach(r => {
                const risk = r.why || risks.get(r.path)?.why || (/(^|\/)\.(codemini|vscode)\//.test(r.path) ? 'settings that can run commands' : '');
                const row = node('div', 'share-row' + (risk ? ' share-warn' : '')), tick = node('input'), name = node('span', 'share-name', r.path);
                tick.type = 'checkbox';
                tick.checked = picked.has(r);
                tick.disabled = !r.bytes;
                tick.setAttribute('aria-label', 'Import ' + r.path);
                tick.addEventListener('change', () => { if (tick.checked) picked.add(r); else picked.delete(r); });
                if (risk) name.appendChild(node('em', '', r.bytes ? `Check this: ${risk}.` : `Cannot be imported: ${risk}.`));
                if (r.bytes) {
                    const more = node('details', ''), sum = node('summary', '', 'SHA-256');
                    more.append(sum, node('code', '', ''));
                    more.addEventListener('toggle', async () => { more.lastChild.textContent = [...new Uint8Array(await crypto.subtle.digest('SHA-256', r.bytes))].map(b => b.toString(16).padStart(2, '0')).join(''); });
                    name.appendChild(more);
                }
                if (r.bytes && existing.has(r.path.toLowerCase())) {
                    const clash = node('select', 'share-select');
                    clash.setAttribute('aria-label', r.path + ' already exists');
                    [['keep', 'Keep both'], ['replace', 'Replace'], ['skip', 'Skip']].forEach(([v, t]) => { const o = node('option', '', t); o.value = v; clash.appendChild(o); });
                    clash.value = clashes.get(r.path) || 'keep';
                    clash.addEventListener('change', () => clashes.set(r.path, clash.value));
                    name.appendChild(clash);
                }
                row.append(tick, fileIcon(r.path), name, node('span', 'share-size', r.bytes ? size(r.bytes.length) : ''));
                list.appendChild(row);
            });
        }
        where.addEventListener('change', draw);
        draw();
        const status = node('p', 'share-note');
        status.setAttribute('role', 'status');
        const go = button(out, 'Import selected', async () => {
            if (!picked.size) { status.textContent = 'Nothing is chosen.'; return; }
            go.disabled = true;
            try {
                status.textContent = await save(database, [...picked], where.value, p => clashes.get(p) || 'keep');
                if (status.textContent.startsWith('Imported')) root.CodeMiniShareHistory?.add({ direction: 'Received', name: file.name, size: file.size, encrypted: !!pack.encrypted });
            }
            catch (e) { status.textContent = 'Nothing was imported: ' + (e?.message || e); go.disabled = false; }
        });
        go.className = 'btn-submit share-main';
        out.appendChild(status);
    }

    async function save(current, files, where, choice) {
        let database = current, parent = where, route = null;
        const trust = window.WorkspaceTrust;
        if (where === 'new') {
            route = await trust?.newRestrictedWindow?.();
            if (!route || route === 'cancel') return 'A new workspace could not be opened (the window limit may be reached). Nothing was imported.';
            database = route.db;
            parent = route.parentId || 'root';
        } else if (trust?.isEnabled() && trust.getState(database.name).trusted) {
            return 'This workspace has been trusted since you opened the package. Nothing was imported.';
        }
        const newId = () => `${Date.now().toString(36)}-${crypto.getRandomValues(new Uint32Array(1))[0].toString(36)}`;
        const openIds = new Set([...document.querySelectorAll('.tab[data-file-id]')].map(t => t.dataset.fileId));
        const done = await new Promise((resolve, reject) => {
            // One transaction: either everything chosen is saved or nothing is.
            const tx = database.transaction('filesystem', 'readwrite'), store = tx.objectStore('filesystem');
            const request = store.getAll();
            let made;
            request.onsuccess = () => {
                made = root.CodeMiniReceive.planImport(request.result || [], files, parent, choice, openIds, newId);
                made.puts.forEach(r => store.put(r));
            };
            tx.oncomplete = () => resolve(made);
            tx.onerror = tx.onabort = () => reject(tx.error || new Error('the save was stopped'));
        });
        if (route) route.finish(); else window.loadFilesFromDB?.();
        const count = done.puts.filter(r => r.type === 'file').length;
        return `Imported ${count} file(s).` + (done.skipped.length ? ` Skipped: ${done.skipped.join(', ')}.` : '');
    }

    root.CodeMiniShare = Object.freeze({ open: send, receive });
    root.addEventListener('load', () => {
        document.getElementById('menuShare')?.addEventListener('click', () => {
            const side = document.getElementById('shareSidebar');
            if (side.classList.contains('open')) { window.closeAllSidebars?.(); window.saveCurrentUIState?.(); }
            else send();
        });
        // A sidebar restored after a reload is empty until drawn; the workspace database may not be ready yet.
        const side = document.getElementById('shareSidebar');
        if (side) new MutationObserver(() => { if (side.classList.contains('open') && !side.firstChild) setTimeout(() => { if (!side.firstChild) send(); }, 600); }).observe(side, { attributes: true, attributeFilter: ['class'] });
    });
})(typeof window !== 'undefined' ? window : globalThis);
