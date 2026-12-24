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
    // Section headers are typed in capitals (spec: shared patterns), with the count beside the label.
    function section(parent, title, count) {
        const head = node('div', 'sb-section-header'), label = node('span', '', title);
        if (count !== undefined) label.appendChild(node('span', 'sb-count-badge', String(count)));
        head.appendChild(label);
        parent.appendChild(head);
    }
    // A Source Control style row: name with its muted path or details beside it; `under` puts them on a second line.
    function listRow(parent, { tag = 'div', lead = [], name, meta, end, cls, under }) {
        const row = node(tag, 'share-row' + (cls ? ' ' + cls : '')), text = node('span', 'share-text'), line = node('span', 'share-line' + (under ? ' under' : '')), title = node('span', 'share-name', name);
        title.title = name;
        line.appendChild(title);
        if (meta) { const extra = node('span', 'share-meta', meta); extra.title = meta; line.appendChild(extra); }
        text.appendChild(line);
        row.append(...lead, text);
        if (end) row.appendChild(end);
        parent.appendChild(row);
        return { row, text };
    }
    const split = path => { const at = path.lastIndexOf('/'); return [path.slice(at + 1), at < 0 ? '' : path.slice(0, at + 1)]; };
    function checkbox(label, checked, change) {
        const tick = node('input', 'share-check');
        tick.type = 'checkbox';
        tick.checked = checked;
        tick.setAttribute('aria-label', label);
        tick.addEventListener('change', () => change(tick.checked));
        return tick;
    }
    function option(parent, label, hint, checked, change) {
        const row = node('label', 'share-check-row');
        row.title = hint;
        row.append(checkbox(label, checked, change), node('span', '', label));
        parent.appendChild(row);
    }
    function verdict(parent, text, warn) { parent.appendChild(node('span', 'share-pill' + (warn ? ' warn' : ''), text)); }
    function select(label, choices) {
        const list = node('select', 'share-field');
        list.setAttribute('aria-label', label);
        choices.forEach(([value, text]) => { const o = node('option', '', text); o.value = value; list.appendChild(o); });
        return list;
    }
    // The step list: done, running and waiting use the shared state icons.
    function progress(parent, names) {
        const list = node('ol', 'share-steps');
        list.hidden = true;
        parent.appendChild(list);
        const draw = (at, failed) => {
            list.hidden = false;
            list.textContent = '';
            names.forEach((name, i) => {
                const state = i < at ? 'done' : i > at ? 'idle' : failed ? 'failed' : 'running';
                const item = node('li', state);
                item.append(icon({ done: 'ri-checkbox-circle-fill', running: 'ri-loader-4-line', failed: 'ri-close-circle-fill', idle: 'ri-checkbox-blank-circle-line' }[state]), node('span', '', name));
                list.appendChild(item);
            });
        };
        return { at: draw, hide: () => { list.hidden = true; } };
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
        const body = node('div', 'sb-body share-body');
        side.append(head, tabs, body);
        return body;
    }

    // skip: files the person had unticked, so Send again does not quietly put them back.
    const ago = at => { const m = Math.round((Date.now() - at) / 60000); return m < 1 ? 'just now' : m < 60 ? m + 'm ago' : m < 1440 ? Math.floor(m / 60) + 'h ago' : new Date(at).toLocaleDateString(); };
    function empty(box, cls, title, text) {
        const wrap = node('div', 'share-empty');
        wrap.append(icon(cls), node('p', 'share-empty-title', title), node('p', '', text));
        box.appendChild(wrap);
    }
    function history() {
        const box = show('history'), store = root.CodeMiniShareHistory, entries = store?.list() || [];
        if (!entries.length) { empty(box, 'ri-history-line', 'Nothing sent or received yet', 'History keeps names, sizes and times, never contents.'); return; }
        const today = new Date().toDateString();
        [['TODAY', entries.filter(e => new Date(e.at).toDateString() === today)], ['EARLIER', entries.filter(e => new Date(e.at).toDateString() !== today)]].forEach(([title, group]) => {
            if (!group.length) return;
            section(box, title, group.length);
            group.forEach(entry => {
                const actions = node('span', 'share-actions');
                const meta = [entry.direction, entry.method, size(entry.size), ago(entry.at), entry.encrypted ? 'encrypted' : ''].filter(Boolean).join(', ');
                const { text } = listRow(box, { lead: [icon((entry.direction === 'Sent' ? 'ri-upload-2-line' : 'ri-download-2-line') + ' share-lead')], name: entry.name, meta: meta.split(', ').join(' \u00b7 '), cls: 'share-entry', under: true });
                const action = (label, cls, run) => { const b = button(actions, label, run); b.className = cls; b.setAttribute('aria-label', `${label}: ${entry.name}`); };
                if (entry.again) action('Send again', 'share-link', async () => {
                    const all = await readAll(db);
                    const found = entry.again.ids ? all.filter(r => entry.again.ids.includes(r.id)) : null;
                    if (found && !found.length) { actions.appendChild(node('span', 'share-meta', 'Those files are gone.')); return; }
                    send(found, entry.again.skip);
                });
                action('Delete', 'share-link danger', () => { store.remove(entry.id); history(); });
                text.appendChild(actions);
            });
        });
        // Two steps, inline: nothing is cleared until the second button.
        const foot = node('div', 'share-foot');
        box.appendChild(foot);
        const ask = () => {
            foot.textContent = '';
            button(foot, 'Clear history', () => {
                foot.textContent = '';
                foot.appendChild(node('span', 'share-meta', 'Clear all history?'));
                button(foot, 'Clear', () => { store.clear(); history(); }).className = 'share-link danger';
                button(foot, 'Cancel', ask).className = 'share-link';
            }).className = 'share-link';
        };
        ask();
    }

    async function send(targets, skip) {
        lastTargets = targets || null;
        const box = show('send');
        const database = db; // a window switch must not change what is being sent
        const ids = targets?.length ? targets.map(t => t.id) : null;
        let includeConfig = false, includeOutputs = false, encrypt = false;
        const secret = label => { const i = node('input', 'share-field'); i.type = 'password'; i.autocomplete = 'new-password'; i.placeholder = label; i.setAttribute('aria-label', label); return i; };
        const first = secret('Password (8 or more characters)'), again = secret('Type it again');
        const picked = new Map();
        async function draw() {
            let found;
            try { found = plan(await readAll(database), ids, { includeConfig }); }
            catch (e) { box.textContent = 'The files could not be read.'; return; }
            const scrolled = box.scrollTop;
            box.textContent = '';
            const foot = node('div', 'share-commit'), result = node('div', ''), steps = node('p', 'share-meta');
            steps.setAttribute('role', 'status');
            box.append(foot, result);
            found.items.forEach(i => { if (!picked.has(i.path)) picked.set(i.path, !i.secret && !skip?.includes(i.record.id)); });
            const chosen = () => found.items.filter(i => picked.get(i.path));
            section(box, 'WHAT TO SEND', found.items.length);
            box.appendChild(node('p', 'share-note', ids ? 'The items you chose in the Explorer.' : 'This whole workspace. To send only some, right-click them in the Explorer and choose Share...'));
            if (!found.items.length && !found.locked.length && !found.unsafe.length) empty(box, 'ri-folder-open-line', 'No files to send', 'Add a file to this workspace, then press Refresh.');
            found.items.forEach(item => {
                const [name, folder] = split(item.path);
                const tick = checkbox(item.secret ? 'Send anyway: ' + item.path : 'Send ' + item.path, picked.get(item.path), on => { picked.set(item.path, on); tally(); });
                const { text } = listRow(box, { tag: 'label', lead: [tick, fileIcon(item.path)], name, meta: folder, cls: item.secret ? 'share-warn' : '',
                    end: node('span', 'share-size', size(bytesOf(item.record).length)) });
                if (item.secret) text.append(node('span', 'share-reason', `May contain ${item.secret}.`), node('span', 'share-anyway', 'Tick to send anyway'));
            });
            found.locked.concat(found.unsafe).forEach(path => {
                const [name, folder] = split(path);
                listRow(box, { lead: [icon('ri-lock-line share-lead')], name, meta: (folder ? folder + ', ' : '') + (found.locked.includes(path) ? 'locked, never sent' : 'unsafe name, not sent') });
            });
            const fields = node('div', 'share-fields');
            fields.append(first, again, node('p', 'share-meta share-caution', 'A forgotten password cannot be recovered. Send it separately from the file.'));
            const how = node('p', 'share-hint');
            const explain = () => {
                fields.hidden = !encrypt;
                how.textContent = encrypt ? 'File names and contents need the password.' : 'Not encrypted, so anyone who gets the file can read it.';
            };
            option(foot, 'Encrypt with a password', 'Protects file names and contents', encrypt, on => { encrypt = on; explain(); });
            foot.appendChild(fields);
            explain();
            section(box, 'OPTIONS');
            const options = node('div', 'share-pad');
            box.appendChild(options);
            option(options, 'Include .codemini settings', 'Can contain tasks', includeConfig, on => { includeConfig = on; draw(); });
            option(options, 'Include notebook outputs', 'May show data printed while running', includeOutputs, on => { includeOutputs = on; });
            section(box, 'HOW TO SEND');
            const method = node('label', 'share-check-row share-pad'), radio = node('input', 'share-check');
            radio.type = 'radio';
            radio.checked = true;
            method.append(radio, node('span', '', 'File (.cmpack to download or pass on)'));
            box.append(method, how);
            const go = button(foot, 'Create package', async () => {
                const items = chosen(), password = encrypt ? first.value : '';
                if (encrypt && ([...password].length < 8 || password !== again.value)) {
                    bar.hide();
                    steps.textContent = password !== again.value ? 'The two passwords do not match.' : 'Use at least 8 characters.';
                    return;
                }
                go.disabled = true;
                result.textContent = '';
                let stage = 0;
                names.splice(0, names.length, 'Scanning', 'Packing', ...(password ? ['Encrypting'] : []), 'Done');
                const task = window.CodeMiniBackground?.start({ kind: 'export', title: 'Create package', source: 'Share' });
                const step = at => { stage = at; bar.at(at); steps.textContent = names[at] + (at < names.length - 1 ? '...' : ''); task?.update({ detail: steps.textContent }); };
                try {
                    step(0);
                    const screened = await window.CodeMiniGuard?.scan?.(items.map(i => i.record));
                    step(1);
                    const { zip, manifest } = await build(items, { JSZip: await loadJSZip(), subtle: crypto.subtle, app: window.APP_INFO?.version || '', includeConfig, includeOutputs });
                    let blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
                    if (password) {
                        step(2);
                        const sealed = await lock(new Uint8Array(await blob.arrayBuffer()), password, { JSZip: await loadJSZip(), shield: window.CodeMiniShield });
                        blob = await sealed.generateAsync({ type: 'blob' });
                        first.value = again.value = '';
                    }
                    const file = new File([blob], `project-${new Date().toISOString().slice(0, 10)}.cmpack`, { type: 'application/zip' });
                    bar.at(names.length);
                    steps.textContent = 'Package created.';
                    task?.finish('success', `${manifest.items.length} file(s)`);
                    section(result, 'RESULT');
                    const actions = node('span', 'share-actions');
                    const made = listRow(result, { lead: [icon('ri-checkbox-circle-fill share-lead share-ok')], name: file.name, under: true,
                        meta: `${size(file.size)}, ${manifest.items.length} file(s)${password ? ', encrypted' : ''}` });
                    const report = node('div', 'share-block');
                    verdict(report, !screened ? 'Not checked by CDM Guard' : screened.found.length ? `CDM Guard: ${screened.found.length} to review` : screened.skipped ? 'Not fully checked' : 'Checked by CDM Guard', !screened || screened.found.length > 0 || screened.skipped > 0);
                    if (screened?.skipped) report.appendChild(node('p', 'share-meta', `${screened.skipped} large, locked or archive file(s) were not fully checked.`));
                    screened?.found.forEach(x => report.appendChild(node('p', 'share-meta', `${x.name}: ${x.why} (rule ${x.rule})`)));
                    if (screened && !screened.found.length && !screened.skipped) report.appendChild(node('p', 'share-meta', 'No known risks found. That does not mean the files are safe.'));
                    made.text.appendChild(actions);
                    result.appendChild(report);
                    const link = (text, run) => { button(actions, text, run).className = 'share-link'; };
                    const again = { ids, skip: found.items.filter(i => !items.includes(i)).map(i => i.record.id) };
                    let noted = false; // one History entry per package, made when it actually leaves
                    const sent = () => { if (!noted) noted = !!root.CodeMiniShareHistory?.add({ direction: 'Sent', name: file.name, size: file.size, encrypted: !!password, again }); };
                    link('Download', () => { triggerBlobDownload(file, file.name); sent(); });
                    if (navigator.canShare?.({ files: [file] })) link('Share...', () => navigator.share({ files: [file] }).then(sent)
                        .catch(e => { if (e.name !== 'AbortError') steps.textContent = 'This device did not accept the file. Use Download.'; }));
                } catch (e) {
                    task?.fail(String(e.message || e));
                    bar.at(stage, true);
                    steps.textContent = 'The package was not created: ' + (e.message || e);
                }
                go.disabled = false;
            });
            go.className = 'share-btn';
            go.prepend(icon('ri-archive-line'));
            const names = ['Scanning', 'Packing', ...(encrypt ? ['Encrypting'] : []), 'Done'];
            const bar = progress(foot, names);
            foot.appendChild(steps);
            function tally() { go.disabled = !chosen().length; }
            tally();
            box.scrollTop = scrolled;
        }
        await draw();
    }

    function receive() {
        const box = show('receive');
        const zone = node('label', 'share-drop'), words = node('span', '', 'Drop a .cmpack, ZIP or CodeMini JSON, or ');
        words.appendChild(node('b', '', 'Browse'));
        const input = node('input', 'share-file');
        input.type = 'file';
        input.accept = '.cmpack,.zip,.json';
        zone.append(icon('ri-upload-cloud-2-line'), words, input);
        const out = node('div', '');
        box.append(zone, out);
        const take = file => file && review(file, out);
        input.addEventListener('change', () => { take(input.files[0]); input.value = ''; });
        const over = on => e => { e.preventDefault(); e.stopPropagation(); zone.classList.toggle('over', on); };
        zone.addEventListener('dragover', over(true));
        zone.addEventListener('dragleave', over(false));
        zone.addEventListener('drop', e => { over(false)(e); take(e.dataTransfer.files[0]); });
    }

    async function review(file, out, password) {
        out.textContent = '';
        out.appendChild(node('p', 'share-note', 'Checking...'));
        let pack;
        try { pack = await root.CodeMiniReceive.readPack(await file.arrayBuffer(), { JSZip: await loadJSZip(), subtle: crypto.subtle, shield: window.CodeMiniShield, password }); }
        catch (e) {
            out.textContent = '';
            const block = node('div', 'share-block'), message = node('p', 'share-meta', e.message || 'The file could not be read.');
            message.setAttribute('role', 'status');
            block.appendChild(message);
            out.appendChild(block);
            if (!e.needsPassword) return;
            const input = node('input', 'share-field');
            input.type = 'password';
            input.autocomplete = 'off';
            input.placeholder = 'Package password';
            input.setAttribute('aria-label', 'Package password');
            const unlockNow = () => input.value && review(file, out, input.value);
            input.addEventListener('keydown', ev => { if (ev.key === 'Enter') unlockNow(); });
            block.appendChild(input);
            button(block, 'Open', unlockNow).className = 'share-btn';
            input.focus();
            return;
        }
        out.textContent = '';
        const database = db, trust = window.WorkspaceTrust;
        const records = await readAll(database);
        const good = pack.rows.filter(r => r.bytes), picked = new Set(), clashes = new Map();
        const screened = await window.CodeMiniGuard?.scan?.(good.map(r => ({ id: r.path, name: r.path, type: 'file', ...root.CodeMiniReceive.contentOf(r.bytes) })));
        const verdicts = new Map((screened?.files || []).map(f => [f.name, f]));
        const LABEL = { clean: 'No known risks found', unchecked: 'Not fully checked', notice: 'Notice', suspicious: 'Suspicious', held: 'Held by policy' };

        section(out, 'IMPORT REVIEW');
        listRow(out, { lead: [icon('ri-archive-line share-lead')], name: file.name, under: true, meta: `From: Unknown sender, ${size(file.size)}` });
        out.appendChild(node('p', 'share-note', pack.unchecked ? 'This format has no fingerprints, so damage cannot be detected.' : 'Fingerprints show the files arrived intact, not who sent them.'));
        section(out, 'GUARD REPORT');
        const report = node('div', 'share-block');
        const count = v => (screened?.files || []).filter(f => f.verdict === v).length;
        verdict(report, screened ? LABEL[screened.worst] : 'Not checked', !screened || screened.worst !== 'clean');
        const summary = ['held', 'suspicious', 'notice', 'unchecked'].filter(count).map(v => `${count(v)} ${LABEL[v].toLowerCase()}`).join(', ');
        if (summary) report.appendChild(node('p', 'share-meta', summary + '.'));
        button(report, 'Open CDM Guard', () => window.openSettingsTab?.('guard')).className = 'share-link';
        out.appendChild(report);

        // Imports are restricted: the current workspace is offered only if it already is (or Trust is turned off).
        const restricted = !trust || !trust.isEnabled() || !trust.getState(database.name).trusted;
        const targets = [['new', 'New workspace (restricted)']];
        if (restricted) {
            targets.push(['root', 'This workspace, top level']);
            records.filter(r => r.type === 'folder' && !r.isLocked).forEach(r => targets.push([r.id, 'This workspace: ' + r.name]));
        }

        section(out, 'CONTENTS', pack.rows.length);
        const list = node('div', '');
        out.appendChild(list);
        pack.rows.forEach(r => {
            // Clean and Notice start ticked. Suspicious, Held, unreadable and command-running settings do not.
            const level = verdicts.get(r.path)?.verdict;
            if (r.bytes && !r.why && level !== 'held' && level !== 'suspicious' && !/(^|\/)\.(codemini|vscode)\//.test(r.path)) picked.add(r);
        });
        function draw() {
            list.textContent = '';
            const existing = where.value === 'new' ? new Set() : (() => {
                const byId = new Map(records.map(x => [x.id, x]));
                const path = x => { const p = [x.name]; for (let q = byId.get(x.parentId), n = 0; q && x.parentId !== where.value && n < 64; x = q, q = byId.get(q.parentId), n++) p.unshift(q.name); return p.join('/').toLowerCase(); };
                return new Set(records.filter(x => x.type === 'file').map(path));
            })();
            pack.rows.forEach(r => {
                const found = verdicts.get(r.path), level = found?.verdict || 'clean';
                const flagged = found?.findings.map(f => `${f.why} (rule ${f.rule}${f.line ? ', line ' + f.line : ''})`).join('; ');
                const risk = r.why || flagged || (/(^|\/)\.(codemini|vscode)\//.test(r.path) ? 'settings that can run commands' : '');
                const tick = checkbox('Import ' + r.path, picked.has(r), on => { if (on) picked.add(r); else picked.delete(r); tally(); });
                // Held files cannot be imported. Suspicious ones need a second, deliberate step, and only ever go to a restricted place.
                const blocked = level === 'held' || (level === 'suspicious' && trust && !trust.isEnabled());
                tick.disabled = !r.bytes || blocked;
                if (blocked) picked.delete(r);
                const [name, folder] = split(r.path);
                const state = !r.bytes ? 'ri-close-circle-fill share-bad' : risk ? 'ri-error-warning-line share-caution-icon' : '';
                const lead = [tick, fileIcon(r.path)];
                const end = node('span', 'share-size', r.bytes ? size(r.bytes.length) : '');
                if (state) end.prepend(icon(state));
                const { text } = listRow(list, { lead, name, meta: folder, end, cls: risk ? 'share-warn' : '' });
                if (risk) text.appendChild(node('span', 'share-reason', !r.bytes ? `Cannot be imported: ${risk}.` : blocked ? `${LABEL[level]}, cannot be imported: ${risk}.` : `${LABEL[level] === LABEL.clean ? 'Check this' : LABEL[level]}: ${risk}.`));
                else if (level === 'unchecked') text.appendChild(node('span', 'share-reason', 'Not fully checked.'));
                if (r.bytes && level === 'suspicious' && !blocked) {
                    // The first tick only asks; the box stays empty until the risk is accepted.
                    tick.addEventListener('change', () => {
                        if (!tick.checked || tick.dataset.accepted) return;
                        tick.checked = false;
                        picked.delete(r);
                        tally();
                        if (text.querySelector('.share-accept')) return;
                        button(text, 'I understand the risk, include it', b => { tick.dataset.accepted = '1'; tick.checked = true; picked.add(r); tally(); b.target.remove(); }).className = 'share-link share-accept';
                    });
                }
                if (r.bytes && (level === 'held' || level === 'suspicious')) {
                    const keep = button(text, 'Hold in Quarantine', async () => {
                        keep.disabled = true;
                        try {
                            await window.CodeMiniGuardStore.hold({ db: database.name, path: r.path, source: 'package ' + file.name, verdict: level, reason: flagged, size: r.bytes.length, ...root.CodeMiniReceive.contentOf(r.bytes) });
                            picked.delete(r);
                            tick.checked = false;
                            tick.disabled = true;
                            tally();
                            keep.textContent = 'Held in Quarantine';
                        } catch (e) { keep.disabled = false; keep.textContent = 'Could not be held. Try again'; }
                    });
                    keep.className = 'share-link';
                }
                if (r.bytes && existing.has(r.path.toLowerCase())) {
                    const clash = select(r.path + ' already exists', [['keep', 'Already exists: keep both'], ['replace', 'Already exists: replace'], ['skip', 'Already exists: skip']]);
                    clash.value = clashes.get(r.path) || 'keep';
                    clash.addEventListener('change', () => clashes.set(r.path, clash.value));
                    text.appendChild(clash);
                }
                if (r.bytes) {
                    const more = node('details', 'share-hash'), code = node('code', '');
                    more.append(node('summary', '', 'SHA-256'), code);
                    more.addEventListener('toggle', async () => { code.textContent = [...new Uint8Array(await crypto.subtle.digest('SHA-256', r.bytes))].map(b => b.toString(16).padStart(2, '0')).join(''); });
                    text.appendChild(more);
                }
            });
        }
        section(out, 'TARGET');
        const foot = node('div', 'share-block'), where = select('Where to import', targets);
        foot.appendChild(where);
        if (!restricted) foot.appendChild(node('p', 'share-meta', 'This workspace is trusted, so the files cannot be added to it.'));
        if (trust && !trust.isEnabled()) foot.appendChild(node('p', 'share-meta share-caution', 'Workspace Trust is turned off, so imported code is not restricted.'));
        out.appendChild(foot);
        const status = node('p', 'share-meta');
        status.setAttribute('role', 'status');
        where.addEventListener('change', draw);
        draw();
        const go = button(foot, 'Import selected', async () => {
            if (!picked.size) { status.textContent = 'Nothing is chosen.'; return; }
            go.disabled = true;
            try {
                status.textContent = await save(database, [...picked], where.value, p => clashes.get(p) || 'keep');
                if (status.textContent.startsWith('Imported')) root.CodeMiniShareHistory?.add({ direction: 'Received', name: file.name, size: file.size, encrypted: !!pack.encrypted });
            }
            catch (e) { status.textContent = 'Nothing was imported: ' + (e?.message || e); go.disabled = false; }
        });
        go.className = 'share-btn';
        button(foot, 'Choose another file', receive).className = 'share-link';
        foot.appendChild(status);
        function tally() { go.disabled = !picked.size; }
        where.addEventListener('change', draw);
        draw();
        tally();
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

    // Releasing from Quarantine always goes to a new restricted workspace.
    const release = files => (window.WorkspaceTrust?.isEnabled() ? save(db, files, 'new', () => 'keep') : Promise.resolve('Turn Workspace Trust on first, so the released file stays restricted.'));
    root.CodeMiniShare = Object.freeze({ open: send, receive, release });
    let shownFor = null;
    root.addEventListener('codemini:database', e => {
        const changed = shownFor !== null && shownFor !== e.detail;
        shownFor = e.detail;
        const side = document.getElementById('shareSidebar');
        if (!changed || !side?.classList.contains('open')) return;
        const tab = side.querySelector('.sb-tab.active')?.textContent;
        if (tab === 'Receive') receive(); else if (tab === 'History') history(); else send();
    });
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
