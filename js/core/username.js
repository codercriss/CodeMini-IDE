// The username on the Profile page: editable, one per window (so each profile window has its own), with rules a person can understand and a check
// that no two windows end up with the same name. Stored under codemini_username_<window>; a window that never chose one keeps the name it always showed
// (user_local for the native window, profile_user_<id> for a profile window). It is a label on this device: it is not an account and gates nothing.
(function (root) {
    'use strict';
    const W = typeof window !== 'undefined' ? window : null;
    const MIN = 3, MAX = 32, RULE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

    function defaultFor(win) {
        if (!win || !win.profile) return 'user_local';
        const part = String(win.id || '').split('_')[1];
        return 'profile_user_' + (part || '000');
    }
    // others: the names (lower or any case) the other windows use.
    function validate(input, others) {
        const v = String(input == null ? '' : input).trim();
        if (v.length < MIN || v.length > MAX) return { ok: false, error: 'Use ' + MIN + ' to ' + MAX + ' characters.' };
        if (!RULE.test(v)) return { ok: false, error: 'Start with a letter or number, then use only letters, numbers, dots, dashes and underscores.' };
        if ((others || []).some((o) => String(o).toLowerCase() === v.toLowerCase())) return { ok: false, error: 'Another window already uses that name. Pick a different one.' };
        return { ok: true, value: v };
    }
    // A stored value is trusted only if it still passes the character rules (a damaged or hand-edited value must not be shown as it is).
    function cleanStored(raw) {
        if (typeof raw !== 'string') return null; const v = raw.trim();
        return v.length >= MIN && v.length <= MAX && RULE.test(v) ? v : null;
    }
    function usedByOthers(windows, selfId, getStored) {
        const out = [];
        (Array.isArray(windows) ? windows : []).forEach((w) => {
            if (!w || !w.id || w.id === selfId) return;
            out.push(cleanStored(getStored(w.id)) || defaultFor(w));
        });
        return out;
    }

    // The address that goes with a name: the old default addresses are kept until a name is chosen, so nothing changes for anyone who never edits it.
    function emailFor(username, win) {
        const v = cleanStored(username);
        if (!v) return win && win.profile ? defaultFor(win) + '@codemini.local' : 'user@codemini.local';
        if (v === defaultFor(win)) return win && win.profile ? v + '@codemini.local' : 'user@codemini.local';
        return v + '@codemini.local';
    }
    // A name the person chose, or null when the window just has its default (so a place with its own default, like the terminal's "user", can keep it).
    function customFrom(raw, win) { const v = cleanStored(raw); return v && v !== defaultFor(win) ? v : null; }

    const api = { MIN, MAX, defaultFor, validate, cleanStored, usedByOthers, emailFor, customFrom };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (!W) return;

    const key = (id) => 'codemini_username_' + id;
    const stored = (id) => { try { return localStorage.getItem(key(id)); } catch (e) { return null; } };
    const windows = () => { try { const l = JSON.parse(localStorage.getItem('codemini_windows') || '[]'); return Array.isArray(l) && l.length ? l : [{ id: 'win_default', profile: false }]; } catch (e) { return [{ id: 'win_default', profile: false }]; } };
    const current = () => (typeof cellActiveWindow !== 'undefined' && cellActiveWindow ? cellActiveWindow : { id: 'win_default', profile: false });
    function get(win) { win = win || current(); return cleanStored(stored(win.id)) || defaultFor(win); }
    // Returns { ok, value } or { ok:false, error }.
    function set(input, win) {
        win = win || current();
        const r = validate(input, usedByOthers(windows(), win.id, stored)); if (!r.ok) return r;
        const w = W.CodeMiniStorage ? W.CodeMiniStorage.safeSet(key(win.id), r.value) : { ok: false };
        if (!w.ok) return { ok: false, error: 'The browser had no room to save that name. Nothing was changed.' };
        try { W.dispatchEvent(new CustomEvent('codemini:username-changed', { detail: { windowId: win.id, username: r.value } })); } catch (e) { /* nobody is listening */ }
        return r;
    }
    W.CodeMiniUsername = Object.freeze(Object.assign({}, api, { get, set, custom: (win) => { win = win || current(); return customFrom(stored(win.id), win); }, others: () => usedByOthers(windows(), current().id, stored) }));
})(typeof window !== 'undefined' ? window : globalThis);
