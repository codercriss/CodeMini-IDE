// Share History (spec 24): names, sizes and times only, never contents. Latest 50 per window.
(function (root) {
    'use strict';
    const MAX = 50;
    const key = () => {
        let win = null;
        try { win = root.localStorage.getItem('codemini_active_window'); } catch (e) { /* storage blocked */ }
        return `codemini_share_history_${win || 'win_default'}`;
    };
    function list() {
        try { const all = JSON.parse(root.localStorage.getItem(key()) || '[]'); return Array.isArray(all) ? all.filter(e => e && e.name && e.at) : []; }
        catch (e) { return []; }
    }
    const save = entries => !!root.CodeMiniStorage?.safeSet(key(), entries.slice(0, MAX)).ok;
    // An encrypted package keeps nothing about what was inside, not even which files to pick again.
    function clean(entry) {
        const out = { id: entry.id || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, at: entry.at || Date.now(),
            direction: entry.direction === 'Received' ? 'Received' : 'Sent', method: 'File', name: String(entry.name).slice(0, 120), size: Number(entry.size) || 0, encrypted: !!entry.encrypted };
        if (!out.encrypted && out.direction === 'Sent' && entry.again) out.again = entry.again;
        return out;
    }
    const api = Object.freeze({
        list, clean,
        add: entry => save([clean(entry), ...list()]),
        remove: id => save(list().filter(e => e.id !== id)),
        clear: () => save([])
    });
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.CodeMiniShareHistory = api;
})(typeof window !== 'undefined' ? window : globalThis);
