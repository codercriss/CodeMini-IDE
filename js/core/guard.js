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

    const api = freezeAtLoad({ run: () => run(), verdict });
    if (typeof module !== 'undefined' && module.exports) { module.exports = { run, verdict }; return; }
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
        const results = await run();
        const host = document.getElementById('guardHost');
        if (!host) return;
        host.textContent = '';
        const head = node('p', '', `${verdict(results)} (checked ${new Date().toLocaleTimeString()})`);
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
    document.addEventListener('click', e => {
        if (e.target.closest('[data-tab="guard"], [data-guard-run]')) setTimeout(show, 0);
    });
    root.addEventListener('load', () => {
        const open = root.openSettingsTab;
        if (typeof open === 'function') root.openSettingsTab = function (tab, ...rest) {
            const out = open.call(this, tab, ...rest);
            if (tab === 'guard') setTimeout(show, 100);
            return out;
        };
    });
})(typeof window !== 'undefined' ? window : globalThis);
