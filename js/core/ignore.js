// Shared ignore rules (spec 30): .gitignore and .ignore, including nested ones. Files are only read.
(function (root) {
    'use strict';
    const NAMES = ['.gitignore', '.ignore'];

    function toRegex(glob, anchored) {
        let re = '';
        for (let i = 0; i < glob.length; i++) {
            const c = glob[i];
            if (c === '\\' && i + 1 < glob.length) re += '\\' + glob[++i];
            else if (c === '*' && glob[i + 1] === '*') {
                if (glob[i + 2] === '/') { re += '(?:.*/)?'; i += 2; }
                else { re += '.*'; i++; }
            } else if (c === '*') re += '[^/]*';
            else if (c === '?') re += '[^/]';
            else if (c === '[' && glob.indexOf(']', i + 1) > i) {
                const end = glob.indexOf(']', i + 1);
                re += '[' + glob.slice(i + 1, end).replace(/^!/, '^') + ']';
                i = end;
            } else re += /[.+^${}()|[\]\\]/.test(c) ? '\\' + c : c;
        }
        return new RegExp((anchored ? '^' : '^(?:.*/)?') + re + '$');
    }

    function parse(text, base) {
        return String(text || '').split(/\r?\n/).map(raw => {
            let line = raw.replace(/(?<!\\)\s+$/, '');
            if (!line || line[0] === '#' || line.length > 200) return null;
            const negate = line[0] === '!';
            if (negate) line = line.slice(1);
            const dirOnly = line.endsWith('/');
            if (dirOnly) line = line.slice(0, -1);
            const anchored = line.includes('/');
            line = line.replace(/^\//, '');
            if (!line) return null;
            try { return { base, negate, dirOnly, regex: toRegex(line, anchored) }; } catch (e) { return null; }
        }).filter(Boolean);
    }

    // files: [{ path, content }], paths from the top of the workspace.
    function createMatcher(files) {
        const rules = [];
        (files || []).map(f => ({ ...f, path: f.path.replace(/^\//, '') }))
            .filter(f => NAMES.includes(f.path.split('/').pop()))
            // Deeper files come later so they win; in one folder .ignore beats .gitignore.
            .sort((a, b) => a.path.split('/').length - b.path.split('/').length || a.path.localeCompare(b.path))
            .forEach(f => rules.push(...parse(f.content, f.path.slice(0, f.path.lastIndexOf('/') + 1))));
        return function isIgnored(path, isDir) {
            const parts = path.replace(/^\//, '').split('/');
            // An ignored folder takes everything inside it, as in Git.
            for (let i = 1; i <= parts.length; i++) {
                const current = parts.slice(0, i).join('/');
                const folder = i < parts.length || !!isDir;
                let ignored = false;
                for (const r of rules) {
                    if ((r.dirOnly && !folder) || !current.startsWith(r.base)) continue;
                    if (r.regex.test(current.slice(r.base.length))) ignored = !r.negate;
                }
                if (ignored) return true;
            }
            return false;
        };
    }

    // records: the workspace's [{ id, parentId, name, type, content }]. Returns ids of ignored records.
    function ignoredIds(records) {
        const byId = new Map(records.map(r => [r.id, r]));
        const pathOf = r => {
            const parts = [r.name];
            for (let p = byId.get(r.parentId), n = 0; p && n < 64; p = byId.get(p.parentId), n++) parts.unshift(p.name);
            return parts.join('/');
        };
        const isIgnored = createMatcher(records.filter(r => r.type === 'file' && NAMES.includes(r.name))
            .map(r => ({ path: pathOf(r), content: r.content })));
        return new Set(records.filter(r => isIgnored(pathOf(r), r.type === 'folder')).map(r => r.id));
    }

    const api = { createMatcher, ignoredIds, useInSearch: true };
    if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
    root.CodeMiniIgnore = api;

    // Explorer: ignored items are dimmed, never hidden.
    function dim() {
        const list = document.getElementById('fileList');
        if (!list || typeof db === 'undefined' || !db) return;
        const request = db.transaction('filesystem', 'readonly').objectStore('filesystem').getAll();
        request.onsuccess = () => {
            const ids = ignoredIds(request.result || []);
            list.querySelectorAll('[data-record-id]').forEach(row => {
                const ignored = ids.has(row.dataset.recordId);
                row.classList.toggle('is-ignored', ignored);
                if (ignored) row.title = 'Ignored by .gitignore or .ignore';
                else row.removeAttribute('title');
            });
        };
    }

    window.addEventListener('load', () => {
        let timer = null;
        const later = () => { clearTimeout(timer); timer = setTimeout(dim, 200); };
        const list = document.getElementById('fileList');
        if (list) new MutationObserver(later).observe(list, { childList: true });
        const save = window.performActiveSave;
        if (typeof save === 'function') window.performActiveSave = function (...args) {
            const result = save.apply(this, args);
            Promise.resolve(result).finally(later);
            return result;
        };
        later();

        const after = document.getElementById('optRegexBtn');
        if (!after) return;
        const button = document.createElement('button');
        button.id = 'useIgnoreBtn';
        button.type = 'button';
        button.className = 'search-opt-btn active';
        button.title = 'Use ignore files (.gitignore, .ignore)';
        button.setAttribute('aria-pressed', 'true');
        button.innerHTML = '<i class="ri-eye-off-line" aria-hidden="true"></i>';
        button.addEventListener('click', () => {
            api.useInSearch = !api.useInSearch;
            button.classList.toggle('active', api.useInSearch);
            button.setAttribute('aria-pressed', String(api.useInSearch));
            document.getElementById('runSearchBtn')?.click();
        });
        after.after(button);
    });
})(typeof window !== 'undefined' ? window : globalThis);
