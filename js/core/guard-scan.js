// CDM Guard's screening rules (UI/UX specs, feature 25). Plain functions over text: nothing is run, evaluated or sent anywhere.
// Used by the page, by guard-worker.js (so a bad file cannot freeze the app) and by the Node tests.
// Heuristics, not proof: a clever or obfuscated file can pass, and an honest tool can be flagged.
(function (root) {
    'use strict';
    const TEXT_CAP = 2000000, BINARY_CAP = 8000000;
    const CODE = /\.(m?js|cjs|jsx|tsx?|html?|py|sh|bat|cmd|ps1|vue|svelte|ipynb|svg)$/i;
    const DOUBLE = /\.(png|jpe?g|gif|pdf|txt|docx?|xlsx?|mp[34])\.(js|mjs|html?|exe|bat|cmd|scr|ps1|sh)$/i;
    const INSTALLER = /\.(exe|msi|apk|jar|dmg|iso|scr|com|dll)$/i, SCRIPT = /\.(bat|cmd|ps1)$/i;
    const RULES = Object.freeze({
        P1: { level: 'held', title: 'Tries to read CodeMini’s own data' },
        P2: { level: 'held', title: 'Tries to leave the preview or runner, or turn protection off' },
        P3: { level: 'suspicious', title: 'Sends data about you or this device somewhere else' },
        P4: { level: 'held', title: 'Looks like a destructive, phishing or mining program' },
        P5: { level: 'suspicious', title: 'Could freeze the device or flood a server' },
        P6: { level: 'notice', title: 'Is not what its name says, or cannot be used here' }
    });
    const ORDER = ['clean', 'unchecked', 'notice', 'suspicious', 'held'];

    const P1 = [/\bcodemini_(vault|vaultcfg|vaultguard|git_gh_token|trust_records|shield|windows|active_window|runner)/i, /indexedDB\s*\.\s*open\(\s*['"`]CodeMini/i,
        /(?<![.\w$])(?:window|parent|top)\s*\.\s*(?:(?:parent|top)\s*\.\s*)?CodeMini(Shield|Keys|Vault|Guard|Storage)\b/, /\bgetPrefixedKey\s*\(/];
    const P2 = [/(?<![.\w$])(?:window\s*\.\s*)?(parent|top)\s*\.\s*(document|localStorage|sessionStorage|indexedDB|eval|fetch|location|WorkspaceTrust|CodeMini\w+)\b/,
        /\bcmRunner\b/, /\bWorkspaceTrust\s*\.\s*(disable|setEnabled|trust|grant|setTrusted)/, /\bisolation(Console|Preview|Notebooks)\b\s*[=:]\s*(false|['"]off)/i];
    const SEND = /\b(fetch|sendBeacon|axios(?:\.\w+)?|requests\.(?:post|get|put)|\$\.(?:ajax|post|get)|XMLHttpRequest|new\s+WebSocket|new\s+Image)\b/g;
    const PRIVATE = /document\.cookie|JSON\.stringify\(\s*(localStorage|sessionStorage)|os\.environ|navigator\.clipboard\.readText/;
    const STORE = /localStorage|sessionStorage/;

    const lineOf = (text, at) => text.slice(0, at).split('\n').length;
    // The text of a call, from its name to the matching bracket.
    function callAt(text, at) {
        const open = text.indexOf('(', at);
        if (open < 0 || open - at > 60) return text.slice(at, at + 200);
        let depth = 0, i = open;
        for (; i < text.length && i < open + 600; i++) {
            if (text[i] === '(') depth++; else if (text[i] === ')' && !--depth) break;
        }
        return text.slice(at, i + 1);
    }
    function blockAt(text, at) {
        const open = text.indexOf('{', at);
        if (open < 0 || open - at > 80) return '';
        let depth = 0, i = open;
        for (; i < text.length && i < open + 3000; i++) {
            if (text[i] === '{') depth++; else if (text[i] === '}' && !--depth) break;
        }
        return text.slice(open, i + 1);
    }

    function codeRules(name, text, add) {
        const first = (rule, list, why) => { for (const re of list) { const m = re.exec(text); if (m) { add(rule, why, m.index); return; } } };
        first('P1', P1, 'reads CodeMini’s storage, keys or internals');
        first('P2', P2, 'reaches into the parent page or changes protection settings');

        // P3: private data that ends up in something sent. Reading a setting and fetching an unrelated file is not enough.
        const tainted = [...text.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*[^;\n]*(?:document\.cookie|localStorage|sessionStorage|os\.environ|\.clipboard\.readText)/g)].map(m => m[1]);
        for (const m of text.matchAll(SEND)) {
            const call = callAt(text, m.index), after = text.slice(m.index, m.index + 300);
            const local = /\(\s*['"`](\.{0,2}\/(?!\/))/.test(call);   // a relative address stays on the same site
            const usesStore = STORE.test(call) || tainted.some(v => new RegExp('(?<![.\\w$\'"`/])' + v.replace(/\$/g, '\\$') + '(?![\\w$\'"`])').test(call.slice(m[0].length)));
            const external = /['"`](https?:|wss?:)\/\//i.test(call);
            if (PRIVATE.test(call) || (PRIVATE.test(after) && /new\s+Image/.test(m[0])) || (usesStore && !local && (external || STORE.test(call))) || (!local && tainted.length && /document\.cookie/.test(text) && usesStore)) {
                add('P3', 'sends cookies, stored data or secrets away', m.index); break;
            }
        }
        for (const m of text.matchAll(/(?:addEventListener\(\s*['"]key(?:down|press|up)['"]|\bonkey(?:down|press|up)\s*=)/g)) {
            if (new RegExp(SEND.source).test(text.slice(m.index, m.index + 400))) { add('P3', 'records key presses and sends them away', m.index); break; }
        }
        const frame = /<iframe\b(?=[^>]*(display\s*:\s*none|\bhidden\b|width\s*=\s*["']?0\b))[^>]*src\s*=\s*["']https?:/i.exec(text);
        if (frame) add('P3', 'loads a hidden frame from another site', frame.index);

        // P4
        const p4 = [[/\b(coinhive|cryptonight|stratum\+tcp|xmrig|coin-?hive|cryptoloot)\b/i, 'looks like a cryptocurrency miner'],
            [/\beval\s*\(\s*atob\s*\(|new\s+Function\s*\(\s*atob\s*\(|\bexec\s*\(\s*base64\.b64decode/, 'decodes and runs hidden code'],
            [/\b(curl|wget)\b[^\n|]*\|\s*(ba|z)?sh\b/, 'downloads a script and runs it at once'],
            [/\brm\s+-[a-z]*(rf|fr)[a-z]*\s+(\/|~|\$HOME)(?![\w.-])|\bmkfs\.|\bshutil\.rmtree\(\s*['"](\/|~)['"]/, 'deletes a whole drive or home folder'],
            [/\/dev\/tcp\/|\bnc\s+-e\s+\/bin\//, 'opens a remote shell']];
        p4.forEach(([re, why]) => { const m = re.exec(text); if (m) add('P4', why, m.index); });
        const form = /<form\b[^>]*action\s*=\s*["']?(https?:)?\/\/[^>]*>/i.exec(text);
        if (form && /type\s*=\s*["']?password/i.test(text)) add('P4', 'a password form that sends what you type to another site', form.index);
        if (/\b(createCipheriv|Fernet|subtle\.encrypt)\b/.test(text) && /\b(readdir|os\.walk|listdir)/.test(text) && /\b(unlink|os\.remove|rmSync)\b/.test(text)) add('P4', 'encrypts many files and deletes the originals', 0);

        // P5
        for (const m of text.matchAll(/\bwhile\s*\(\s*(true|1|!0)\s*\)|\bfor\s*\(\s*;\s*;\s*\)/g)) {
            const block = blockAt(text, m.index) || text.slice(m.index, m.index + 200);
            const exits = /\b(break|return|throw)\b/.test(block), net = /\b(fetch|XMLHttpRequest|WebSocket|sendBeacon|new\s+Worker)\b/.test(block);
            if (!exits && (net || !/\b(await|yield)\b/.test(block))) { add('P5', net ? 'an endless loop of network requests' : 'a loop with no way out', m.index); break; }
        }
        const timer = /setInterval\([\s\S]{0,200}?\b(fetch|sendBeacon|XMLHttpRequest)\b[\s\S]{0,200}?,\s*[0-9]\s*\)/.exec(text);
        if (timer) add('P5', 'sends requests many times a second', timer.index);
        const py = /^([ \t]*)while\s+(True|1)\s*:\s*\n((?:\1[ \t]+.*\n?|[ \t]*\n)+)/m.exec(text);
        if (/\.py$/i.test(name) && py && !/\b(break|return|raise|sys\.exit)\b/.test(py[3]) && /requests\.|os\.fork|socket\./.test(py[3])) add('P5', 'an endless loop of requests or new processes', py.index);
        const bomb = /:\(\)\s*\{\s*:\|:&\s*\};\s*:/.exec(text);
        if (bomb) add('P5', 'a fork bomb', bomb.index);
    }

    function svgRules(text, add) {
        const run = /<script\b|<[^>]+\son\w+\s*=|(href|src)\s*=\s*["']\s*javascript:/i.exec(text);
        if (run) add('P4', 'an image that runs script', run.index, 'suspicious');
        const out = /<foreignObject\b|(?:href|src)\s*=\s*["']\s*https?:/i.exec(text);
        if (out) add('P6', 'an image that embeds a page or loads from another site', out.index);
    }

    // What the bytes really are. `text` is the content; base64 for binary files.
    function typeRules(name, text, binary, add) {
        if (DOUBLE.test(name)) add('P4', 'a double extension that hides what the file is', 0, 'suspicious');
        if (INSTALLER.test(name)) add('P6', 'a program or installer: it cannot run here and may be harmful elsewhere', 0);
        if (SCRIPT.test(name)) add('P6', 'a system script: it cannot run here and is risky elsewhere', 0);
        if (!binary) return;
        let head;
        try { head = atob(text.slice(0, 16)); } catch (e) { return; }
        if (/^(MZ|\x7fELF|\xfe\xed\xfa|\xcf\xfa\xed\xfe|\xca\xfe\xba\xbe)/.test(head)) add('P4', /\.(exe|dll|com|scr)$/i.test(name) ? 'a native program' : 'a native program disguised by its name', 0, 'suspicious');
        const images = { png: '\x89PNG', jpg: '\xff\xd8\xff', jpeg: '\xff\xd8\xff', gif: 'GIF8', pdf: '%PDF' };
        const ext = (/\.(\w+)$/.exec(name.toLowerCase()) || [])[1];
        if (images[ext] && !head.startsWith(images[ext])) add('P6', 'the content does not match the .' + ext + ' name', 0);
        if (ext === 'pdf' || /^(do[ct]|xls|ppt)[xm]?$/.test(ext || '')) {
            let raw = '';
            try { raw = atob(text.replace(/\s/g, '').slice(0, Math.floor(BINARY_CAP / 3) * 4)); } catch (e) { return; }
            if (ext === 'pdf' && /\/(JavaScript|JS|Launch)\b/.test(raw)) add('P4', 'a PDF with scripts or launch actions', 0, 'suspicious');
            if (ext !== 'pdf' && /vbaProject\.bin|_VBA_PROJECT/.test(raw)) add('P4', 'an office file with macros', 0, 'suspicious');
        }
    }

    // -> { findings: [{ rule, level, why, line }], full: true when every byte was looked at }
    function scanFile(file, levels) {
        const findings = [], name = String(file.name || '').split('/').pop();
        const content = typeof file.content === 'string' ? file.content : '';
        const binary = file.encoding === 'base64';
        if (file.isLocked || (content.length > (binary ? BINARY_CAP : TEXT_CAP))) { typeRules(name, '', false, adder('')); return { findings, full: false }; }
        function adder(text) {
            return (rule, why, at, level) => {
                const set = levels && levels[rule];
                if (set === 'off' || findings.some(f => f.rule === rule && f.why === why)) return;
                findings.push({ rule, why, level: (/^P[356]$/.test(rule) && set) || level || RULES[rule].level, line: text ? lineOf(text, at || 0) : 0 });
            };
        }
        let text = content, full = true;
        if (/\.ipynb$/i.test(name) && !binary) {
            try { text = JSON.parse(content).cells.filter(c => c.cell_type === 'code').map(c => [].concat(c.source).join('')).join('\n'); } catch (e) { full = false; }
        }
        typeRules(name, content, binary, adder(''));
        if (binary) {
            // Archives are not opened here, so they are never reported as clean.
            if (/\.(zip|jar|apk|7z|rar|gz|tar|cmpack)$/i.test(name)) full = false;
        } else {
            if (/\.svg$/i.test(name)) svgRules(text, adder(text));
            if (CODE.test(name)) codeRules(name, text, adder(text));
        }
        return { findings, full };
    }

    function verdictOf(result) {
        const worst = result.findings.reduce((w, f) => Math.max(w, ORDER.indexOf(f.level)), 0);
        return ORDER[Math.max(worst, result.full ? 0 : 1)];
    }

    // Many files. `files` keeps every file's own result; `found` is the flat list of findings with the file's name.
    function summarize(results) {
        const found = [], files = [];
        results.forEach(({ name, result }) => {
            files.push({ name, verdict: verdictOf(result), findings: result.findings, full: result.full });
            result.findings.forEach(f => found.push(Object.assign({ name }, f)));
        });
        return {
            files, found,
            skipped: files.filter(f => !f.full).length,
            worst: files.reduce((w, f) => ORDER.indexOf(f.verdict) > ORDER.indexOf(w) ? f.verdict : w, 'clean')
        };
    }
    const screen = (records, levels) => summarize((records || []).filter(r => r && r.type === 'file').map(r => ({ name: r.name, result: scanFile(r, levels) })));

    // Limits for an archive, judged from its listing before anything is unpacked. entries: [{ name, size, packed }]
    function archive(entries) {
        const total = entries.reduce((s, e) => s + (e.size || 0), 0), packed = entries.reduce((s, e) => s + (e.packed || 0), 0);
        if (entries.length > 5000) return 'The archive has too many files.';
        if (total > 200 * 1024 * 1024) return 'The archive unpacks to more than 200 MB.';
        if (total > 10 * 1024 * 1024 && total > Math.max(packed, 1) * 100) return 'The archive unpacks to far more than its size, like a zip bomb.';
        if (entries.some(e => /(^|\/)\.\.(\/|$)|^\/|^[a-z]:|\\/i.test(e.name))) return 'The archive contains a path that points outside it.';
        if (new Set(entries.map(e => e.name.toLowerCase())).size !== entries.length) return 'The archive lists the same file name twice.';
        return '';
    }

    const api = Object.freeze({ RULES, ORDER, TEXT_CAP, scanFile, verdictOf, summarize, screen, archive });
    root.CodeMiniGuardScan = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
}(typeof self !== 'undefined' ? self : typeof window !== 'undefined' ? window : globalThis));
