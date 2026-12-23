// CodeMini Guard, first part (spec 25): protection checks. Read-only. A check that cannot run says so and is never "OK".
(function (root) {
    'use strict';
    // Captured at load, so a later swap of these functions can be noticed.
    const subtle = root.crypto && root.crypto.subtle;
    const native = subtle ? { encrypt: subtle.encrypt, decrypt: subtle.decrypt, generateKey: subtle.generateKey } : null;
    const shieldAtLoad = root.CodeMiniShield || null;
    const freezeAtLoad = Object.freeze;

    const HOSTILE = '<img src=x onerror="a()"><script>a()<\/script><a href="javascript:a()">x</a><svg onload="a()"></svg><p>ok</p>';
    const result = (state, name, text) => ({ state, name, text });

    const CHECKS = [
        ['Secure context', () => root.isSecureContext ? result('ok', '', 'The page is loaded securely.') : result('critical', '', 'Not a secure context, so encryption may not work.')],
        ['Service worker', () => !root.navigator?.serviceWorker ? result('unchecked', '', 'This browser does not offer one here.')
            : root.navigator.serviceWorker.controller ? result('ok', '', 'It is controlling the page.') : result('warning', '', 'Not controlling this page. Reload once.')],
        ['Encryption functions', async () => {
            if (!native) return result('critical', '', 'Web Crypto is missing.');
            if (subtle.encrypt !== native.encrypt || subtle.decrypt !== native.decrypt || subtle.generateKey !== native.generateKey || Object.freeze !== freezeAtLoad) {
                return result('critical', '', 'Built-in functions were replaced after the app started.');
            }
            // A throwaway key: the device key and your saved data are never touched.
            const key = await native.generateKey.call(subtle, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
            const iv = root.crypto.getRandomValues(new Uint8Array(12));
            const sealed = await native.encrypt.call(subtle, { name: 'AES-GCM', iv }, key, new TextEncoder().encode('guard'));
            const open = new TextDecoder().decode(await native.decrypt.call(subtle, { name: 'AES-GCM', iv }, key, sealed));
            return open === 'guard' ? result('ok', '', 'A test value was encrypted and read back.') : result('critical', '', 'The test value did not come back.');
        }],
        ['Shield', () => {
            const s = root.CodeMiniShield;
            if (!s) return result('critical', '', 'Shield is not loaded.');
            if (s !== shieldAtLoad || !Object.isFrozen(s)) return result('critical', '', 'Shield was replaced or can be changed.');
            return s.KDF.ITER >= 600000 ? result('ok', '', 'Loaded, locked against changes, with strong password settings.') : result('warning', '', 'Password strengthening is set lower than expected.');
        }],
        ['HTML cleaning', () => {
            const clean = root.CodeMiniEscape?.sanitize;
            if (!clean) return result('critical', '', 'The HTML cleaner is not loaded.');
            const doc = new DOMParser().parseFromString(clean(HOSTILE), 'text/html');
            const bad = [...doc.body.querySelectorAll('*')].some(el => el.localName === 'script'
                || [...el.attributes].some(a => a.name.startsWith('on') || /^\s*javascript:/i.test(a.value)));
            return bad ? result('critical', '', 'Unsafe test HTML got through.') : result('ok', '', 'Unsafe test HTML was removed.');
        }],
        ['Workspace Trust', () => !root.WorkspaceTrust ? result('critical', '', 'Workspace Trust is not loaded.')
            : root.WorkspaceTrust.isEnabled() ? result('ok', '', 'Turned on.' + (root.WorkspaceTrust.isTrusted() ? ' This workspace is trusted.' : ' This workspace is restricted.'))
                : result('warning', '', 'Turned off, so every workspace can run code.')],
        ['Code isolation', () => {
            const runner = root.CodeMiniRunner, set = root.getIsolationSettings?.();
            if (!runner || !set) return result('unchecked', '', 'Isolation settings are not ready.');
            const open = Object.keys(set.surfaces || {}).filter(s => runner.modeFor(s) === 'normal');
            if (open.length) return result('warning', '', `Running in the app's own origin by your settings: ${open.join(', ')}.`);
            const status = runner.status();
            if (status === 'isolated') return result('ok', '', 'The separate runner answered.');
            if (status === 'fallback' || status === 'unavailable') return result('warning', '', 'The runner cannot be reached, so code may run in the app\'s origin.');
            return result('unchecked', '', 'Not used yet in this session. Run some code, then check again.');
        }]
    ];

    // ---- data health: looks at the open workspace's records and names what is wrong. Nothing is changed. ----
    const names = list => list.slice(0, 5).join(', ') + (list.length > 5 ? ` and ${list.length - 5} more` : '');

    // VS Code style JSON allows comments and trailing commas, so those are not damage.
    function parses(text) {
        try { JSON.parse(text); return true; } catch (e) { /* try again without comments */ }
        const bare = text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, str) => str || '')
            .replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (m, str) => str || '');
        try { JSON.parse(bare); return true; } catch (e) { return false; }
    }

    function inspect(records) {
        const byId = new Map(records.map(r => [r.id, r]));
        const parentOf = r => r.parentId || 'root';
        const lost = [], looped = [], twice = [], broken = [], seen = new Set();
        let skipped = 0;
        records.forEach(r => {
            const name = r.name || '(no name)';
            if (!r.id || !r.name || !r.type || (parentOf(r) !== 'root' && !byId.has(r.parentId))) lost.push(name);
            const walked = new Set([r.id]);
            for (let p = byId.get(r.parentId); p; p = byId.get(p.parentId)) {
                if (walked.has(p.id)) { looped.push(name); break; }
                walked.add(p.id);
            }
            const spot = parentOf(r) + '/' + String(name).toLowerCase();
            if (seen.has(spot)) twice.push(name);
            seen.add(spot);
            if (r.type !== 'file') return;
            const lower = String(name).toLowerCase();
            if (!/\.(json|ipynb)$/.test(lower)) return;
            if (r.isLocked || r.encoding === 'base64') { skipped++; return; }
            if (!String(r.content || '').trim()) return;
            if (lower.endsWith('.json')) { if (!parses(r.content)) broken.push(name); return; }
            try { if (!Array.isArray(JSON.parse(r.content).cells)) broken.push(name); } catch (e) { broken.push(name); }
        });
        const one = (title, list, good, bad) => list.length ? result('warning', title, `${bad}: ${names(list)}.`) : result('ok', title, good);
        const files = one('Notebooks and JSON', broken, 'Every one that was read opens correctly.', 'Possibly damaged');
        if (skipped && !broken.length) Object.assign(files, { state: 'unchecked', text: `${skipped} locked or binary file(s) were not read. The rest open correctly.` });
        return [
            one('File records', lost, 'Every file and folder can be reached.', 'Incomplete or unreachable'),
            one('Folder loops', looped, 'No folder contains itself.', 'Inside a loop'),
            one('Duplicate names', twice, 'No folder has two items with one name.', 'Same name twice in a folder'),
            files
        ];
    }

    // ---- content screening, first part: a few narrow signs, named with the rule in USAGE.md. A match is a reason to
    // look, not proof; no match is not proof of safety. Files are read as text and never run.
    const IMAGE = { png: 'iVBORw0KGgo', jpg: '/9j/', jpeg: '/9j/', gif: 'R0lGOD' };
    const READS = /document\.cookie|localStorage|sessionStorage|indexedDB/;
    const SENDS = /\bfetch\s*\(|XMLHttpRequest|sendBeacon|new\s+WebSocket/;
    const MINER = /coinhive|cryptonight|coinimp|webminerpool/i;

    function screen(records) {
        const found = [];
        let skipped = 0;
        records.filter(r => r.type === 'file' && r.name).forEach(r => {
            const lower = r.name.toLowerCase(), ext = lower.split('.').pop(), text = String(r.content || '');
            const add = (rule, level, why) => found.push({ name: r.name, rule, level, why });
            if (/\.(jpg|jpeg|png|gif|pdf|txt|docx?)\.(exe|scr|bat|cmd|js|vbs|html?)$/.test(lower)) add('P4', 'Suspicious', 'two extensions, so it can pass for another kind of file');
            if (r.isLocked || text.length > 1000000) { skipped++; return; }
            if (r.encoding === 'base64') {
                const data = text.replace(/^data:[^,]*,/, '');
                if (data.startsWith('TVqQ') || data.startsWith('f0VMRg')) add('P6', 'Notice', 'a native program, which CodeMini cannot run');
                else if (IMAGE[ext] && data && !data.startsWith(IMAGE[ext])) add('P6', 'Notice', 'its content does not match the .' + ext + ' name');
                return;
            }
            if (!/\.(m?js|cjs|jsx|tsx?|html?|py|sh|vue|svelte)$/.test(lower)) return;
            if (MINER.test(text)) add('P5', 'Suspicious', 'mentions a known coin miner');
            if (READS.test(text) && SENDS.test(text)) add('P3', 'Suspicious', 'reads browser storage or cookies and also sends data');
        });
        return { found, skipped };
    }

    // ---- arrival warnings: after upload, import, clone or pull, screen only what is new or changed. ----
    const changedSince = (before, after) => {
        const old = new Map(before.map(r => [r.id, r.content]));
        return after.filter(r => !old.has(r.id) || old.get(r.id) !== r.content);
    };
    const readAll = database => new Promise(resolve => {
        try {
            const request = database.transaction('filesystem', 'readonly').objectStore('filesystem').getAll();
            request.onsuccess = () => resolve(request.result || []);
            request.onerror = () => resolve(null);
        } catch (e) { resolve(null); }
    });

    // The work is started at once: a drop's items can only be read inside the event. The read of the old
    // records is queued first, so it still sees the workspace as it was.
    function watch(database, work) {
        const before = database ? readAll(database) : Promise.resolve(null);
        const done = work();
        Promise.resolve(done).catch(() => {}).then(() => new Promise(r => setTimeout(r, 500))).then(async () => {
            const was = await before, now = was && await readAll(database);
            if (now) warn(screen(changedSince(was, now)).found);
        });
        return done;
    }

    // Warns only. Nothing is blocked, changed or deleted.
    function warn(found) {
        if (!found.length || !root.document) return;
        let box = document.getElementById('guardWarning');
        if (!box) {
            box = node('div', 'guard-warning');
            box.id = 'guardWarning';
            box.setAttribute('role', 'alert');
            document.body.appendChild(box);
        }
        box.textContent = '';
        box.appendChild(node('strong', '', 'CDM Guard: take a look before running these'));
        found.slice(0, 4).forEach(f => box.appendChild(node('div', '', `${f.name}: ${f.why} (${f.level}, rule ${f.rule})`)));
        if (found.length > 4) box.appendChild(node('div', '', `and ${found.length - 4} more`));
        const button = (text, run) => {
            const b = node('button', 'st-btn', text);
            b.type = 'button';
            b.addEventListener('click', () => { box.remove(); if (run) run(); });
            box.appendChild(b);
        };
        button('Open CDM Guard', () => root.openSettingsTab?.('guard'));
        button('Dismiss');
    }

    async function health() {
        const out = [];
        try {
            const { usage, quota } = await root.navigator.storage.estimate();
            const share = Math.round(usage / quota * 100);
            out.push(share >= 90 ? result('warning', 'Storage space', `${share}% of what the browser allows is used. Export important work.`)
                : result('ok', 'Storage space', `${share}% of what the browser allows is used.`));
        } catch (e) { out.push(result('unchecked', 'Storage space', 'This browser does not report it.')); }
        try {
            const records = await new Promise((resolve, reject) => {
                const request = db.transaction('filesystem', 'readonly').objectStore('filesystem').getAll();
                request.onsuccess = () => resolve(request.result || []);
                request.onerror = () => reject(request.error);
            });
            out.push(...inspect(records));
            const { found, skipped } = screen(records);
            const unread = skipped ? ` ${skipped} locked or very large file(s) were not read.` : '';
            if (!found.length) out.push(result(skipped ? 'unchecked' : 'ok', 'Content screening', 'No known risks found. This does not mean the files are safe.' + unread));
            found.slice(0, 20).forEach(f => out.push(result(f.level === 'Notice' ? 'unchecked' : 'warning', f.name, `${f.level}, rule ${f.rule}: ${f.why}.`)));
            if (found.length > 20) out.push(result('warning', 'More findings', `${found.length - 20} more files matched.` + unread));
        } catch (e) { out.push(result('unchecked', 'Files', 'The open workspace could not be read.')); }
        return out;
    }

    // ---- file integrity: the cached app files against the list made at release (tools/make-integrity.js).
    // It catches damaged or half-updated files. It cannot stop someone who can also replace the list.
    const hex = buffer => [...new Uint8Array(buffer)].map(b => b.toString(16).padStart(2, '0')).join('');
    async function integrity(env) {
        const name = 'App files';
        const { fetch: get, caches: store } = env || root;
        let manifest;
        try {
            const response = await get('/integrity.json', { cache: 'no-store' });
            if (!response.ok) throw new Error('missing');
            manifest = await response.json();
        } catch (e) { return result('unchecked', name, 'No release list (integrity.json) was found, so the files were not compared.'); }
        if (!store || !(await store.has(manifest.version))) return result('unchecked', name, 'This release is not cached yet. Reload once, then check again.');
        const cache = await store.open(manifest.version);
        const changed = [], missing = [];
        for (const [url, hash] of Object.entries(manifest.files)) {
            const hit = await cache.match(url);
            if (!hit) missing.push(url);
            else if (hex(await (env?.subtle || subtle).digest('SHA-256', await hit.arrayBuffer())) !== hash) changed.push(url);
        }
        if (changed.length) return result('critical', name, `Different from the release: ${names(changed)}.`);
        if (missing.length) return result('warning', name, `Not cached, so offline use may fail: ${names(missing)}.`);
        return result('ok', name, `${Object.keys(manifest.files).length} cached files match the release list.`);
    }

    async function run(checks) {
        const out = [];
        for (const [name, check] of checks || CHECKS) {
            try { out.push(Object.assign(await check(), { name })); }
            catch (e) { out.push(result('unchecked', name, 'This check could not run.')); }
        }
        return out;
    }
    // Never green while something is unverified.
    function verdict(results) {
        const has = s => results.some(r => r.state === s);
        if (has('critical')) return 'At risk';
        if (has('warning')) return 'Needs attention';
        return has('unchecked') || !results.length ? 'Not fully checked' : 'All checks passed';
    }

    const api = freezeAtLoad({ run: () => run(), verdict, screen });
    if (typeof module !== 'undefined' && module.exports) { module.exports = { run, verdict, inspect, screen, changedSince, integrity }; return; }
    Object.defineProperty(root, 'CodeMiniGuard', { value: api });

    const LOOK = { ok: ['ri-checkbox-circle-line', 'OK', '--text-success'], warning: ['ri-error-warning-line', 'Warning', '--warning-fg'],
        critical: ['ri-close-circle-line', 'Critical', '--danger-text'], unchecked: ['ri-question-line', 'Not checked', '--text-muted'] };
    function node(tag, cls, text) {
        const el = document.createElement(tag);
        if (cls) el.className = cls;
        if (text) el.textContent = text;
        return el;
    }
    async function show() {
        const files = await integrity().catch(() => result('unchecked', 'App files', 'This check could not run.'));
        const results = (await run()).concat(files, await health());
        const host = document.getElementById('guardHost');
        if (!host) return;
        host.textContent = '';
        const head = node('p', 'guard-verdict', `${verdict(results)} (checked ${new Date().toLocaleTimeString()})`);
        head.setAttribute('role', 'status');
        host.appendChild(head);
        results.forEach(r => {
            const [icon, word, color] = LOOK[r.state];
            const row = node('div', 'settings-item');
            const info = node('div', 'settings-item-info');
            info.append(node('strong', '', r.name), node('span', '', r.text));
            const mark = node('div', 'settings-control', ' ' + word);
            mark.style.color = `var(${color})`;
            const i = node('i', icon);
            i.setAttribute('aria-hidden', 'true');
            mark.prepend(i);
            row.append(info, mark);
            host.appendChild(row);
        });
    }
    // The phone tab strip scrolls with a hidden scrollbar, so bring the chosen tab into view.
    const reveal = () => document.querySelector('.settings-tab.active')?.scrollIntoView({ block: 'nearest', inline: 'center' });
    document.addEventListener('click', e => {
        if (e.target.closest('[data-guard-open]')) root.openSettingsTab?.('guard');
        if (e.target.closest('.settings-tab')) setTimeout(reveal, 50);
        if (e.target.closest('[data-tab="guard"], [data-guard-run]')) setTimeout(show, 0);
    });
    root.addEventListener('load', () => {
        // Upload, drop (JSON import goes through both) and everything Git writes into the workspace.
        [['processFileList', () => db], ['handleDropItems', () => db], ['gitApplyTree', args => args[0]]].forEach(([name, database]) => {
            const original = root[name];
            if (typeof original !== 'function') return;
            root[name] = function (...args) {
                let target = null;
                try { target = database(args); } catch (e) { /* no workspace yet */ }
                return watch(target, () => original.apply(this, args));
            };
        });
        const open = root.openSettingsTab;
        if (typeof open === 'function') root.openSettingsTab = function (tab, ...rest) {
            const out = open.call(this, tab, ...rest);
            setTimeout(reveal, 150);
            if (tab === 'guard') setTimeout(show, 100);
            return out;
        };
    });
})(typeof window !== 'undefined' ? window : globalThis);
