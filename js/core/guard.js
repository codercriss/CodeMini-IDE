// CDM Guard (UI/UX specs, feature 25): protection checks, screening and status. Read-only: nothing here changes or deletes your files.
// A check that cannot run says so and is never "OK". The screens are in guard-ui.js, the rules in guard-scan.js.
// It helps and warns. It is not an antivirus, and it cannot protect a compromised device or browser.
(function (root) {
    'use strict';
    const node = typeof module !== 'undefined' && !!module.exports;
    const Scan = node ? require('./guard-scan.js') : root.CodeMiniGuardScan;
    // Captured at load, so a later swap of these functions can be noticed.
    const subtle = root.crypto && root.crypto.subtle;
    const native = subtle ? { encrypt: subtle.encrypt, decrypt: subtle.decrypt, generateKey: subtle.generateKey } : null;
    const shieldAtLoad = root.CodeMiniShield || null;
    const freezeAtLoad = Object.freeze, isFrozen = Object.isFrozen;
    const Store = () => root.CodeMiniGuardStore;
    const win = () => root.localStorage.getItem('codemini_active_window') || 'win_default';

    const HOSTILE = '<img src=x onerror="a()"><script>a()<\/script><a href="javascript:a()">x</a><svg onload="a()"></svg><p>ok</p>';
    const result = (state, name, text) => ({ state, name, text });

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

    const readOpen = () => new Promise((resolve, reject) => {
        const request = db.transaction('filesystem', 'readonly').objectStore('filesystem').getAll();
        request.onsuccess = () => resolve(request.result || []);
        request.onerror = () => reject(request.error);
    });
    const screen = records => Scan.screen(records, Store()?.settings().levels);

    // The same rules in a worker, one file at a time. A file that takes more than 2 seconds is left as "not fully checked".
    async function scan(records) {
        const files = (records || []).filter(r => r && r.type === 'file'), levels = Store()?.settings().levels;
        if (!root.Worker) return screen(records);
        let worker = null;
        const results = [];
        for (let i = 0; i < files.length; i++) {
            const file = { name: files[i].name, content: files[i].content, encoding: files[i].encoding, isLocked: files[i].isLocked };
            let answer;
            try {
                worker = worker || new root.Worker('/js/core/guard-worker.js');
                answer = await new Promise((resolve, reject) => {
                    const timer = setTimeout(() => reject(new Error('slow')), i ? 2000 : 8000);
                    worker.onmessage = e => { clearTimeout(timer); resolve(e.data.result); };
                    worker.onerror = () => { clearTimeout(timer); reject(new Error('worker')); };
                    worker.postMessage({ id: i, file, levels });
                });
            } catch (e) {
                worker?.terminate();
                worker = null;
                answer = e.message === 'slow' ? { findings: [], full: false } : Scan.scanFile(file, levels);
            }
            results.push({ name: files[i].name, result: answer });
        }
        worker?.terminate();
        return Scan.summarize(results);
    }

    // ---- the checks. essential: a failure to run means "At risk". quick: cheap enough for every minute. ----
    const atLoad = new Map();
    const surfacesOpen = () => {
        const runner = root.CodeMiniRunner, set = root.getIsolationSettings?.();
        if (!runner || !set) return null;
        return Object.keys(set.surfaces || {}).filter(s => runner.modeFor(s) === 'normal');
    };
    async function canary() {
        const s = root.CodeMiniShield;
        if (!s) return result('critical', '', 'Shield is not loaded.');
        const key = await native.generateKey.call(subtle, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
        const sealed = await s.encrypt(key, 'guard', 'guard:canary');
        return (await s.decryptText(key, sealed, 'guard:canary')) === 'guard' ? result('ok', '', 'A test value was sealed and opened again.') : result('critical', '', 'The test value did not come back.');
    }
    function records() {
        const bad = [];
        try {
            const vault = root.localStorage.getItem('codemini_vault_' + win());
            if (vault) { const v = JSON.parse(vault); if (v.type !== 'codemini-vault' || !v.salt || !v.ct) bad.push('My Keys vault'); }
        } catch (e) { bad.push('My Keys vault'); }
        return readOpen().then(all => {
            all.filter(r => r.isLocked && r.lock && !(r.lock.salt && r.lock.check && r.lock.iter)).forEach(r => bad.push(r.name));
            return bad.length ? result('critical', '', `Damaged: ${names(bad)}.`) : result('ok', '', 'My Keys and file lock records are well formed.');
        });
    }
    async function headers() {
        const response = await root.fetch(root.location.pathname, { method: 'HEAD', cache: 'no-store' });
        const missing = ['X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy'].filter(h => !response.headers.get(h));
        return missing.length ? result('warning', '', `Not sent by the server: ${missing.join(', ')}.`) : result('ok', '', 'The server sends the security headers.');
    }
    async function sri() {
        const page = new DOMParser().parseFromString(await (await root.fetch('/index.html')).text(), 'text/html');
        const tags = [...page.querySelectorAll('script[src^="https:"], link[rel="stylesheet"][href^="https:"]')];
        const open = tags.filter(t => !t.integrity && !t.getAttribute('integrity')).length;
        return open ? result('warning', '', `SRI missing on ${open} of ${tags.length} third-party tags. Run node scripts/sri.js before release.`) : result('ok', '', `All ${tags.length} third-party tags are pinned with SRI.`);
    }
    const CHECKS = [
        { id: 'shield', group: 'SHIELD AND ENCRYPTION', name: 'Shield', essential: true, quick: true, run: () => {
            const s = root.CodeMiniShield;
            if (!s) return result('critical', '', 'Shield is not loaded.');
            if (s !== shieldAtLoad || !isFrozen(s)) return result('critical', '', 'Shield was replaced or can be changed.');
            return s.KDF.ITER >= 600000 ? result('ok', '', 'Loaded, locked against changes, with strong password settings.') : result('warning', '', 'Password strengthening is set lower than expected.');
        } },
        { id: 'canary', group: 'SHIELD AND ENCRYPTION', name: 'Encrypt and decrypt test', essential: true, run: canary },
        { id: 'records', group: 'SHIELD AND ENCRYPTION', name: 'Keys and file locks', essential: true, run: records },
        { id: 'trust', group: 'ISOLATION AND SANDBOX', name: 'Workspace Trust', essential: true, quick: true, run: () => !root.WorkspaceTrust ? result('critical', '', 'Workspace Trust is not loaded.')
            : root.WorkspaceTrust.isEnabled() ? result('ok', '', 'Turned on.' + (root.WorkspaceTrust.isTrusted() ? ' This workspace is trusted.' : ' This workspace is restricted.'))
                : result('warning', '', 'Turned off, so every workspace can run code.') },
        { id: 'surfaces', group: 'ISOLATION AND SANDBOX', name: 'Code isolation settings', essential: true, quick: true, run: () => {
            const open = surfacesOpen();
            if (!open) return result('unchecked', '', 'Isolation settings are not ready.');
            return open.length ? result('warning', '', `Running in the app's own origin by your settings: ${open.join(', ')}.`) : result('ok', '', 'No surface is set to run in the app\'s origin.');
        } },
        { id: 'runner', group: 'ISOLATION AND SANDBOX', name: 'Separate runner', essential: true, run: async () => {
            if (!root.CodeMiniRunner?.checkRunner) return result('unchecked', '', 'The runner client is not loaded.');
            const r = await root.CodeMiniRunner.checkRunner();
            if (r.state === 'ok') return result('ok', '', r.message);
            return result(root.navigator.onLine === false ? 'unchecked' : 'warning', '', r.message);
        } },
        { id: 'sanitizer', group: 'ISOLATION AND SANDBOX', name: 'HTML cleaning', essential: true, run: () => {
            const clean = root.CodeMiniEscape?.sanitize;
            if (!clean) return result('critical', '', 'The HTML cleaner is not loaded.');
            const doc = new DOMParser().parseFromString(clean(HOSTILE), 'text/html');
            const bad = [...doc.body.querySelectorAll('*')].some(el => el.localName === 'script'
                || [...el.attributes].some(a => a.name.startsWith('on') || /^\s*javascript:/i.test(a.value)));
            return bad ? result('critical', '', 'Unsafe test HTML got through.') : result('ok', '', 'Unsafe test HTML was removed.');
        } },
        { id: 'files', group: 'APP INTEGRITY', name: 'App files', essential: true, run: () => integrity() },
        { id: 'frozen', group: 'APP INTEGRITY', name: 'Protected objects', essential: true, quick: true, run: () => {
            if (!native) return result('critical', '', 'Web Crypto is missing.');
            const changed = [...atLoad].filter(([n, v]) => root[n] !== v).map(([n]) => n);
            if (subtle.encrypt !== native.encrypt || subtle.decrypt !== native.decrypt || subtle.generateKey !== native.generateKey || Object.freeze !== freezeAtLoad) changed.push('built-in functions');
            return changed.length ? result('critical', '', `Replaced after the app started: ${changed.join(', ')}.`) : result('ok', '', 'Nothing protected was replaced.');
        } },
        { id: 'headers', group: 'APP INTEGRITY', name: 'Security headers', essential: true, run: headers },
        { id: 'sri', group: 'APP INTEGRITY', name: 'Third-party scripts', essential: true, run: sri },
        { id: 'space', group: 'STORAGE AND DATA', name: 'Storage space', run: async () => {
            const estimate = await root.navigator.storage.estimate(), share = Math.round(estimate.usage / estimate.quota * 100);
            return share >= 90 ? result('warning', '', `${share}% of what the browser allows is used. Export important work.`) : result('ok', '', `${share}% of what the browser allows is used.`);
        } },
        { id: 'data', group: 'STORAGE AND DATA', name: 'Workspace data', run: async () => {
            const bad = inspect(await readOpen()).filter(r => r.state !== 'ok');
            return bad.length ? result(bad.some(r => r.state === 'warning') ? 'warning' : 'unchecked', '', bad.map(r => r.text).join(' '))
                : result('ok', '', 'Files, folders, notebooks and JSON read correctly.');
        } },
        { id: 'content', group: 'STORAGE AND DATA', name: 'Content screening', run: async () => {
            const all = await readOpen(), seen = await scan(all);
            const risky = seen.files.filter(f => ['held', 'suspicious'].includes(f.verdict)).map(f => f.name);
            if (risky.length) return result('warning', '', `Worth a look before running: ${names(risky)}.`);
            return seen.skipped ? result('unchecked', '', `${seen.skipped} locked or very large file(s) were not fully checked.`)
                : result('ok', '', 'No known risks found. This does not mean the files are safe.');
        } },
        { id: 'context', group: 'ENVIRONMENT', name: 'Secure context', quick: true, run: () => root.isSecureContext ? result('ok', '', 'The page is loaded securely.') : result('critical', '', 'Not a secure context, so encryption may not work.') },
        { id: 'worker', group: 'ENVIRONMENT', name: 'Service worker', quick: true, run: () => !root.navigator?.serviceWorker ? result('unchecked', '', 'This browser does not offer one here.')
            : root.navigator.serviceWorker.controller ? result('ok', '', 'It is controlling the page.') : result('warning', '', 'Not controlling this page. Reload once.') }
    ];

    // Protected only when every essential check ran and passed and nothing else needs a look.
    function statusOf(list) {
        if (list.some(r => r.state === 'critical' || (r.essential && r.failed))) return 'At risk';
        return list.some(r => r.state === 'warning' || (r.essential && r.state !== 'ok')) ? 'Attention' : 'Protected';
    }

    async function run(checks) {
        const out = [];
        for (const [name, check] of checks || CHECKS.map(c => [c.name, c.run])) {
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

    if (node) { module.exports = { run, verdict, inspect, screen, changedSince, integrity, statusOf }; return; }

    // ---- results, status, log and schedule ----
    const latest = new Map(), listeners = new Set();
    let lastFull = 0, lastRun = 0, busy = null;
    const paused = () => (Store()?.settings().pausedUntil || 0) > Date.now();
    const emit = () => listeners.forEach(fn => { try { fn(); } catch (e) { /* a screen that is gone */ } });
    const status = () => paused() ? 'Paused' : !latest.size ? 'Checking' : statusOf(CHECKS.map(c => Object.assign({ essential: c.essential }, latest.get(c.id))));
    const results = () => CHECKS.map(c => Object.assign({ id: c.id, group: c.group, check: c.name, essential: !!c.essential }, latest.get(c.id) || { state: 'unchecked', text: 'Not run yet.' }));

    // Logs and tells only when a check gets worse or recovers, never on every run.
    function record(check, found) {
        const was = latest.get(check.id)?.state;
        latest.set(check.id, found);
        if (was === found.state) return null;
        const bad = found.state === 'critical' || found.state === 'warning';
        if (!bad && !['critical', 'warning'].includes(was)) return null;
        Store()?.log(found.state === 'critical' ? 'critical' : bad ? 'warning' : 'info', 'check', `${check.name}: ${bad ? found.text : 'resolved'}`);
        return bad ? { check, found } : null;
    }
    function tell(news) {
        const notify = root.CodeMiniNotifications;
        if (!notify || !news.length) return;
        const critical = news.filter(n => n.found.state === 'critical'), rest = news.filter(n => n.found.state !== 'critical');
        critical.forEach(n => notify.add({ id: 'guard-' + n.check.id, source: 'CDM Guard', kind: 'error', title: n.check.name, text: n.found.text }));
        if (rest.length) notify.add({ id: 'guard-warnings', source: 'CDM Guard', kind: 'warning', title: `${rest.length} thing(s) to look at`, text: rest.map(n => n.check.name).join(', '), toast: false });
    }
    async function runList(list) {
        const news = [];
        for (const check of list) {
            const start = root.performance.now();
            let found;
            try { found = await Promise.race([check.run(), new Promise((_, no) => setTimeout(() => no(new Error('slow')), 30000))]); }
            catch (e) { found = Object.assign(result('unchecked', '', 'This check could not run.'), { failed: true }); }
            const item = record(check, { state: found.state, text: found.text, failed: found.failed, at: Date.now(), ms: Math.round(root.performance.now() - start) });
            if (item) news.push(item);
            emit();
        }
        lastRun = Date.now();
        tell(news);
        emit();
    }
    // One run at a time.
    const queue = list => (busy = (busy || Promise.resolve()).then(() => runList(list)).catch(() => {}));
    const runFull = () => { lastFull = Date.now(); return queue(CHECKS); };
    const runQuick = () => queue(CHECKS.filter(c => c.quick));
    const runOne = id => queue(CHECKS.filter(c => c.id === id));

    const api = freezeAtLoad({
        screen, scan, status, results, runFull, runOne,
        lastRun: () => lastRun,
        nextRun: () => lastFull ? lastFull + Store().settings().every * 60000 : 0,
        pause: () => { Store().save({ pausedUntil: Date.now() + 3600000 }); Store().log('info', 'guard', 'Scheduled checks paused for one hour'); emit(); },
        resume: () => { Store().save({ pausedUntil: 0 }); emit(); runFull(); },
        onChange: fn => { listeners.add(fn); return () => listeners.delete(fn); },
        readAll: database => new Promise(resolve => {
            try {
                const request = database.transaction('filesystem', 'readonly').objectStore('filesystem').getAll();
                request.onsuccess = () => resolve(request.result || []);
                request.onerror = () => resolve(null);
            } catch (e) { resolve(null); }
        }),
        changedSince
    });
    Object.defineProperty(root, 'CodeMiniGuard', { value: api });

    // Results about one workspace's files are dropped when another is opened, then checked again.
    let checkedFor = null;
    root.addEventListener('codemini:database', e => {
        const changed = checkedFor !== null && checkedFor !== e.detail;
        checkedFor = e.detail;
        if (!changed) return;
        const mine = ['records', 'trust', 'data', 'content'];
        mine.forEach(id => latest.delete(id));
        document.getElementById('guardWarning')?.remove();
        emit();
        if (!paused()) queue(CHECKS.filter(c => mine.includes(c.id)));
    });

    root.addEventListener('load', () => {
        ['CodeMiniShield', 'CodeMiniRunner', 'CodeMiniShare', 'CodeMiniReceive', 'CodeMiniNotifications', 'CodeMiniGuardScan', 'CodeMiniGuardStore'].forEach(n => { if (root[n]) atLoad.set(n, root[n]); });
        setTimeout(() => { if (!paused()) runFull(); }, 4000);
        setInterval(() => {
            if (paused()) { emit(); return; }
            // A hidden tab only does the cheap checks.
            if (!document.hidden && Date.now() - lastFull >= Store().settings().every * 60000) runFull(); else runQuick();
        }, 60000);
    });
})(typeof window !== 'undefined' ? window : globalThis);
