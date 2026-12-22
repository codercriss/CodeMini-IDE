// App Map API (spec 28): get, lookup, list, index, available, open.
(function (root) {
    'use strict';
    const node = typeof module !== 'undefined' && module.exports;
    const data = node ? require('./app-map-data.js') : root.CodeMiniAppMapData || [];
    const shipped = () => data.filter(e => e.status === 'shipped');
    const byId = id => shipped().find(e => e.id === id);
    const keyText = id => (id && root.CodeMiniKeybindings?.label?.(id)) || '';
    const copy = e => e && Object.assign({}, e, { keys: keyText(e.keybinding) });

    // One wrong, missing, extra or swapped letter still matches words of four letters or more.
    function near(a, b) {
        if (a.length < 4 || Math.abs(a.length - b.length) > 1) return false;
        let i = 0;
        while (i < a.length && a[i] === b[i]) i++;
        const swapped = a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
        return swapped || a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i);
    }

    function score(entry, query) {
        const names = [entry.name, ...entry.aliases].map(s => s.toLowerCase());
        if (names.includes(query)) return 100;
        if (names.some(n => n.startsWith(query))) return 80;
        if (names.some(n => n.includes(query))) return 60;
        const words = `${names.join(' ')} ${entry.summary}`.toLowerCase().split(/\W+/);
        const asked = query.split(/\s+/);
        const hits = asked.filter(q => words.some(w => w === q || near(q, w))).length;
        return hits === asked.length ? 40 : 0;
    }

    function available(id) {
        const entry = byId(id);
        if (!entry) return { ok: false, reason: 'Not part of this version' };
        if (entry.selector && root.document && !root.document.querySelector(entry.selector)) return { ok: false, reason: 'Not on screen' };
        return { ok: true };
    }

    function open(id) {
        const entry = byId(id);
        if (!entry?.open) return { ok: false, reason: 'This can only be pointed out, not opened' };
        const state = available(id);
        if (!state.ok) return state;
        if (entry.open.type === 'settings') {
            if (typeof root.openSettingsTab !== 'function') return { ok: false, reason: 'Settings is not ready' };
            root.openSettingsTab(entry.open.tab);
        } else {
            const target = root.document.querySelector(entry.open.target);
            // Clicking the item that is already open would close its sidebar.
            if (!target.classList.contains('active')) target.click();
        }
        return { ok: true };
    }

    const api = Object.freeze({
        get: id => copy(byId(id)) || null,
        lookup(query, { kind, limit = 5 } = {}) {
            const q = String(query || '').trim().toLowerCase();
            if (!q) return [];
            return shipped().filter(e => !kind || e.kind === kind)
                .map(e => [score(e, q), e]).filter(([s]) => s)
                .sort((a, b) => b[0] - a[0]).slice(0, limit).map(([, e]) => copy(e));
        },
        list: ({ kind } = {}) => shipped().filter(e => !kind || e.kind === kind).map(copy),
        index: () => shipped().map(({ id, name, summary }) => ({ id, name, summary })),
        available,
        open
    });

    if (node) module.exports = api;
    else root.CodeMiniAppMap = api;
})(typeof window !== 'undefined' ? window : globalThis);
