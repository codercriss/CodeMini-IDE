// The Profile page (the Profile tab): who this window is, an activity grid of dots, and the workspace and system numbers.
// A flat layout that works from a phone to a wide desktop: one column on a phone, up to three cards across on a desktop; the activity grid shows as many
// weeks as fit. `html()` returns the markup (everything inserted is escaped); `mount(pane)` makes it work: the username editor, the activity grid, and the
// "Continue with Google" placeholder. The workspace statistics are filled in by settings-profile.js (updateProfileStats), which looks for the ids below.
//
// "Continue with Google" is a placeholder and NOTHING more: it replaces the old Sign Up and Log In buttons, shows the same "coming soon" notice they did,
// loads no Google script, holds no client id, and stores nothing. The username is a label on this device (see username.js), not an account.
(function (root) {
    'use strict';
    const W = typeof window !== 'undefined' ? window : null;
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const initials = (name) => { const w = String(name || '').trim().split(/[\s._-]+/).filter(Boolean); return ((w[0] || '?')[0] + ((w.length > 1 ? w[1][0] : '') || '')).toUpperCase(); };
    const GOOGLE_G = '<svg class="pf-gmark" viewBox="0 0 48 48" width="18" height="18" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4.1 7.1-10.1 7.1-17.5z"/><path fill="#FBBC05" d="M10.5 28.7c-.5-1.5-.8-3-.8-4.7s.3-3.2.8-4.7l-7.9-6.1C.9 16.4 0 20.1 0 24s.9 7.6 2.6 10.8l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.9 2.3-8.4 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z"/></svg>';

    function noteFor(isProfile) {
        return isProfile
            ? 'This name belongs to this profile window only. Your other windows keep their own.'
            : 'This name is used in this window. Profile windows each have their own.';
    }
    function html() {
        const win = typeof cellActiveWindow !== 'undefined' && cellActiveWindow ? cellActiveWindow : { id: 'win_default', name: 'User_Local', db: 'Unknown', profile: false };
        const isProfile = !!win.profile;
        const since = W && W.getMemberSince ? W.getMemberSince(win) : null;
        const sinceDate = since && W.formatMemberSince ? W.formatMemberSince(since) : '', sinceTitle = since && W.formatMemberSince ? W.formatMemberSince(since, true) : '';
        const user = W && W.CodeMiniUsername ? W.CodeMiniUsername.get(win) : (isProfile ? 'profile_user_000' : 'user_local');
        const version = (W && W.APP_INFO && W.APP_INFO.version) || '1.0.0';
        return `
<div class="pf" data-pf>
  <div class="pf-topbar"><i class="ri-user-4-line"></i><span>Profile</span></div>
  <div class="pf-scroll">
    <div class="pf-wrap">
      <header class="pf-head">
        <div class="pf-avatar" id="pfAvatar" aria-hidden="true">${esc(initials(user))}</div>
        <div class="pf-id">
          <h2 class="pf-name profile-name">${esc(win.name)}</h2>
          <div class="pf-handle-row">
            <span class="pf-handle">@<span id="pfUsername">${esc(user)}</span></span>
            <button type="button" class="pf-link" id="pfEditName">Edit username</button>
          </div>
          <div class="pf-editor" id="pfNameEditor" hidden>
            <input class="pf-input" id="pfNameInput" type="text" maxlength="40" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Username" aria-describedby="pfNameError">
            <button type="button" class="pf-btn primary" id="pfNameSave">Save</button>
            <button type="button" class="pf-btn" id="pfNameCancel">Cancel</button>
            <div class="pf-error" id="pfNameError" role="alert"></div>
          </div>
          <span class="pf-badge"><i class="${isProfile ? 'ri-shield-user-line' : 'ri-map-pin-2-line'}"></i> ${isProfile ? 'Isolated Profile' : 'Native Window'}</span>
          <p class="pf-note" id="pfNameNote">${esc(noteFor(isProfile))}</p>
        </div>
        <div class="pf-auth">
          <button type="button" class="pf-google" id="pfGoogle" data-placeholder="true">${GOOGLE_G}<span>Continue with Google</span></button>
        </div>
      </header>

      <section class="pf-card pf-activity" aria-labelledby="pfActTitle">
        <div class="pf-activity-head">
          <h3 id="pfActTitle">Activity</h3>
          <div class="pf-chips" id="pfChips"></div>
        </div>
        <div class="pf-graph" id="pfGraph">
          <div class="pf-days" id="pfDays" aria-hidden="true"><span style="grid-row:1">Mon</span><span style="grid-row:3">Wed</span><span style="grid-row:5">Fri</span></div>
          <div class="pf-scroller" id="pfScroller" tabindex="0" role="group" aria-label="Your activity, one dot per day. Scroll sideways for earlier weeks.">
            <div class="pf-months" id="pfMonths" aria-hidden="true"></div>
            <div class="pf-grid" id="pfGrid"></div>
          </div>
        </div>
        <div class="pf-foot">
          <div class="pf-info" id="pfDotInfo" aria-live="polite"></div>
          <div class="pf-legend" aria-hidden="true"><span>Less</span><i class="pf-dot l0"></i><i class="pf-dot l1"></i><i class="pf-dot l2"></i><i class="pf-dot l3"></i><i class="pf-dot l4"></i><span>More</span></div>
        </div>
        <p class="pf-note" id="pfActNote"></p>
      </section>

      <div class="pf-cols">
        <section class="pf-card">
          <h3>Identity</h3>
          <div class="pf-row"><span>Active profile</span><strong>${esc(win.name)}</strong></div>
          <div class="pf-row"><span>Database</span><strong>${esc(win.db)}</strong></div>
          <div class="pf-row"><span>Member since</span><strong title="${esc(sinceTitle)}">${esc(sinceDate)}</strong></div>
          <div class="pf-row"><span>Data</span><strong>Stored in this browser only</strong></div>
        </section>
        <section class="pf-card">
          <h3>Workspace statistics</h3>
          <div class="pf-row"><span>Workspace</span> <select id="statScope" class="pf-select profile-stat-select" aria-label="Choose a workspace to see its statistics"></select></div>
          <div class="pf-row"><span>Files</span><strong id="statFiles">0</strong></div>
          <div class="pf-row"><span>Folders</span><strong id="statFolders">0</strong></div>
          <div class="pf-row" id="statWorkspacesRow"><span>Workspaces</span><strong id="statWorkspaces">0</strong></div>
          <div class="pf-row"><span>Storage used</span><strong id="statStorage">0 KB</strong></div>
          <div class="pf-row"><span>Health</span><strong id="statHealth">Good</strong></div>
          <div class="pf-row"><span>Max terminals</span><strong id="statTerms">2</strong></div>
        </section>
        <section class="pf-card">
          <h3>System</h3>
          <div class="pf-row"><span>App version</span><strong>CodeMini v${esc(version)}</strong></div>
          <div class="pf-row"><span>Environment</span><strong>Browser / IndexedDB</strong></div>
          <div class="pf-row"><span>Languages</span><strong>JavaScript / Python</strong></div>
          <div class="pf-row"><span>Built on</span><strong>Monaco, Pyodide, Markdown…</strong></div>
          <div class="pf-row"><span>Platform</span><strong>${esc(typeof navigator !== 'undefined' ? navigator.platform : '')}</strong></div>
        </section>
      </div>
    </div>
  </div>
</div>`;
    }

    const api = { initials, noteFor, html };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (!W || typeof document === 'undefined') return;

    // ---- behaviour ----
    const $ = (pane, id) => pane.querySelector('#' + id);
    function mountName(pane) {
        const U = W.CodeMiniUsername; if (!U) return;
        const view = $(pane, 'pfUsername'), editBtn = $(pane, 'pfEditName'), editor = $(pane, 'pfNameEditor'), input = $(pane, 'pfNameInput'), save = $(pane, 'pfNameSave'), cancel = $(pane, 'pfNameCancel'), err = $(pane, 'pfNameError');
        const check = () => { const r = U.validate(input.value, U.others()); err.textContent = r.ok || !input.value.trim() && !input.dataset.touched ? '' : r.error; input.setAttribute('aria-invalid', r.ok ? 'false' : 'true'); save.disabled = !r.ok || input.value.trim() === U.get(); return r; };
        const open = () => { editor.hidden = false; editBtn.hidden = true; input.value = U.get(); input.dataset.touched = ''; err.textContent = ''; input.setAttribute('aria-invalid', 'false'); save.disabled = true; input.focus(); input.select(); };
        const close = () => { editor.hidden = true; editBtn.hidden = false; editBtn.focus(); };
        const commit = () => { const r = U.set(input.value); if (!r.ok) { err.textContent = r.error; input.setAttribute('aria-invalid', 'true'); return; } view.textContent = r.value; const av = $(pane, 'pfAvatar'); if (av) av.textContent = initials(r.value); close(); };
        editBtn.addEventListener('click', open);
        input.addEventListener('input', () => { input.dataset.touched = '1'; check(); });
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (!save.disabled) commit(); else check(); } else if (e.key === 'Escape') { e.preventDefault(); close(); } });
        save.addEventListener('click', commit); cancel.addEventListener('click', close);
    }
    function mountGoogle(pane) {
        const b = $(pane, 'pfGoogle'); if (!b) return;
        // A placeholder: the same notice the old Sign Up and Log In buttons gave. No script, no client id, no network, nothing stored.
        b.addEventListener('click', () => {
            if (W.showCustomModal) W.showCustomModal({ title: 'Continue with Google', text: 'Signing in with Google, cloud accounts and sync are coming in a future update.', submitText: 'Got it' }, () => { if (typeof closeGenModal === 'function') closeGenModal(); });
        });
    }
    function mountActivity(pane) {
        const A = W.CodeMiniActivity; if (!A) return;
        const WEEKS = 53;
        const grid = $(pane, 'pfGrid'), months = $(pane, 'pfMonths'), chips = $(pane, 'pfChips'), info = $(pane, 'pfDotInfo'), note = $(pane, 'pfActNote'), scroller = $(pane, 'pfScroller'), graph = $(pane, 'pfGraph');
        // Always the whole year. When the screen is narrower than that the strip scrolls sideways inside its own box (the page itself never does) and starts
        // at the latest weeks, so today is in view and earlier weeks are a swipe or an arrow key away.
        function draw() {
            const g = A.grid({ weeks: WEEKS });
            graph.style.setProperty('--pf-weeks', WEEKS);
            grid.textContent = ''; months.textContent = '';
            g.columns.forEach((col) => col.forEach((c) => {
                const d = document.createElement('div'); d.className = 'pf-dot l' + c.level + (c.today ? ' today' : '') + (c.future ? ' future' : '');
                d.dataset.date = c.date; d.dataset.count = String(c.count);
                if (!c.future) { const t = A.describeCell(c); d.dataset.tip = t; d.title = t; d.setAttribute('role', 'img'); d.setAttribute('aria-label', t); }
                grid.appendChild(d);
            }));
            g.months.forEach((m) => { const s = document.createElement('span'); s.textContent = m.label; s.style.gridColumnStart = String(m.col + 1); months.appendChild(s); });
            const st = A.streaksNow();
            chips.textContent = '';
            [g.total + ' contribution' + (g.total === 1 ? '' : 's') + ' in the last year', g.activeDays + ' active day' + (g.activeDays === 1 ? '' : 's'), 'Streak ' + st.current + ' \u00b7 best ' + st.longest].forEach((t) => { const s = document.createElement('span'); s.textContent = t; chips.appendChild(s); });
            const s = A.state(); note.textContent = s.seeded ? 'Counting started when this page first opened; earlier days come from your files\' last-changed dates. Saves count once per file every ten minutes.' : 'Saves, new files, commits and runs. Saves count once per file every ten minutes.';
            scroller.scrollLeft = scroller.scrollWidth;              // show the latest weeks
        }
        const show = (e) => { const d = e.target.closest && e.target.closest('.pf-dot[data-tip]'); if (d) info.textContent = d.dataset.tip; };
        grid.addEventListener('pointerover', show); grid.addEventListener('click', show);
        grid.addEventListener('pointerleave', () => { info.textContent = ''; });
        A.seedIfNew().then((seeded) => { if (seeded === true) draw(); }, () => {}); draw();
        // the first layout can happen after this runs (the pane may not be visible yet): keep the latest weeks in view until the person scrolls
        let touched = false; scroller.addEventListener('scroll', () => { if (scroller.__auto) { scroller.__auto = false; return; } touched = true; }, { passive: true });
        const settle = () => { if (!touched && scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 1) { scroller.__auto = true; scroller.scrollLeft = scroller.scrollWidth; } };
        [60, 300, 900].forEach((ms) => setTimeout(settle, ms));
        if (typeof ResizeObserver !== 'undefined') { const ro = new ResizeObserver(settle); ro.observe(scroller); pane.__pfObserver = ro; }
    }
    function mount(pane) {
        if (!pane) return; const page = pane.matches && pane.matches('[data-pf]') ? pane : pane.querySelector('[data-pf]'); if (!page) return;
        mountName(page); mountGoogle(page); mountActivity(page);
    }
    W.CodeMiniProfilePage = Object.freeze(Object.assign({}, api, { mount }));
})(typeof window !== 'undefined' ? window : globalThis);
