// CDM Guard's screens (UI/UX specs, feature 25): the Settings tab, the status bar item, arrival warnings and Quarantine.
// Names and reasons are shown as text only. Changing a policy, releasing or deleting needs a real tap or click.
(function (root) {
    'use strict';
    const Guard = root.CodeMiniGuard, Store = root.CodeMiniGuardStore, Scan = root.CodeMiniGuardScan;
    if (!Guard || !Store) return;
    const LOOK = { ok: ['ri-checkbox-circle-line', 'OK'], warning: ['ri-error-warning-line', 'Warning'], critical: ['ri-close-circle-line', 'Critical'], unchecked: ['ri-question-line', 'Not checked'] };
    const STATE = { Protected: 'ok', Attention: 'warning', 'At risk': 'critical', Paused: 'unchecked', Checking: 'unchecked' };
    let filter = 'all', timer = 0;

    function node(tag, cls, text) {
        const el = document.createElement(tag);
        if (cls) el.className = cls;
        if (text) el.textContent = text;
        return el;
    }
    const icon = name => { const i = node('i', name); i.setAttribute('aria-hidden', 'true'); return i; };
    function button(parent, label, run, cls) {
        const b = node('button', cls || 'st-btn', label);
        b.type = 'button';
        b.addEventListener('click', e => { if (e.isTrusted) run(b, e); });
        parent.appendChild(b);
        return b;
    }
    // A second button before anything that cannot be undone.
    function twoStep(parent, label, sure, run) {
        const b = button(parent, label, () => {
            if (b.dataset.armed) { run(); return; }
            b.dataset.armed = '1';
            b.textContent = sure;
        });
    }
    const time = at => at ? new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'never';
    function row(parent, title, text, extra) {
        const item = node('div', 'settings-item guard-row'), info = node('div', 'settings-item-info'), control = node('div', 'settings-control guard-controls'), strong = node('strong', '', title);
        info.append(strong, node('span', '', text));
        if (extra) info.appendChild(node('small', 'guard-meta', extra));
        item.append(info, control);
        parent.appendChild(item);
        return { strong, control };
    }
    const heading = (parent, text) => parent.appendChild(node('h3', 'settings-category-title', text));
    function mark(control, state) {
        const [cls, word] = LOOK[state], span = node('span', 'guard-state ' + state, ' ' + word);
        span.prepend(icon(cls));
        control.appendChild(span);
    }

    function drawStatus(host) {
        const status = Guard.status(), box = node('div', 'guard-status ' + STATE[status]), words = node('div', '');
        box.setAttribute('role', 'status');
        const next = status === 'Paused' ? 'Scheduled checks are paused until ' + time(Store.settings().pausedUntil) : `Last check ${time(Guard.lastRun())}, next full check ${time(Guard.nextRun())}`;
        words.append(node('strong', '', status), node('span', '', next));
        box.append(icon(status === 'Protected' ? 'ri-shield-check-line' : 'ri-shield-line'), words);
        host.appendChild(box);
        const actions = node('div', 'guard-actions');
        button(actions, 'Run all checks', () => Guard.runFull());
        button(actions, status === 'Paused' ? 'Resume' : 'Pause for 1 hour', () => (status === 'Paused' ? Guard.resume() : Guard.pause()));
        host.appendChild(actions);
    }

    function drawChecks(host) {
        const all = Guard.results(), wrong = all.filter(r => r.state === 'warning' || r.state === 'critical' || r.failed || (r.essential && r.at && r.state !== 'ok'));
        if (wrong.length) {
            heading(host, 'NEEDS ATTENTION');
            wrong.forEach(r => {
                const { control } = row(host, r.check, r.text);
                mark(control, r.state);
                const where = { trust: 'security', surfaces: 'security', space: 'storage' }[r.id];
                if (where) button(control, 'Open settings', () => root.openSettingsTab?.(where));
            });
        }
        let group = '';
        all.forEach(r => {
            if (r.group !== group) { group = r.group; heading(host, group); }
            const { strong, control } = row(host, r.check, r.text, r.at ? `Ran ${time(r.at)}, ${r.ms} ms` : '');
            if (r.essential) { const lock = icon('ri-lock-line guard-lock'); lock.title = 'Essential: cannot be turned off'; strong.appendChild(lock); }
            mark(control, r.state);
            button(control, 'Run now', () => Guard.runOne(r.id), 'st-link');
        });
    }

    function drawPolicy(host) {
        heading(host, 'POLICY RULES');
        const levels = Store.settings().levels;
        Object.entries(Scan.RULES).forEach(([rule, info]) => {
            const fixed = !['P3', 'P5', 'P6'].includes(rule);
            const { control } = row(host, `${rule}  ${info.title}`, fixed ? 'Fixed. It cannot be changed or turned off.' : 'What happens when a received file matches.');
            if (fixed) { control.append(icon('ri-lock-line'), node('span', 'guard-state unchecked', 'Held by policy')); return; }
            const list = node('select', 'st-btn');
            list.setAttribute('aria-label', 'Action for rule ' + rule);
            [['held', 'Hold'], ['suspicious', 'Suspicious'], ['notice', 'Notice'], ['off', 'Off']].forEach(([value, text]) => { const o = node('option', '', text); o.value = value; list.appendChild(o); });
            list.value = levels[rule] || info.level;
            list.addEventListener('change', e => {
                if (!e.isTrusted) return;
                Store.save({ levels: Object.assign({}, Store.settings().levels, { [rule]: list.value }) });
                Store.log('info', 'policy', `Rule ${rule} set to ${list.value}`);
                draw();
            });
            control.appendChild(list);
        });
    }

    async function release(item) {
        const bytes = item.encoding === 'base64' ? Uint8Array.from(atob(item.content), c => c.charCodeAt(0)) : new TextEncoder().encode(item.content);
        const said = await root.CodeMiniShare.release([{ path: item.path, bytes }]);
        // The held copy goes only after the file was written somewhere else.
        if (/^Imported 1/.test(said)) { await Store.remove(item.id); Store.log('warning', 'quarantine', `${item.path} released into a restricted workspace`); }
        root.showSuccessToast?.(said);
        draw();
    }
    async function drawQuarantine(host) {
        heading(host, 'QUARANTINE');
        const box = node('div', '');
        host.appendChild(box);
        let items;
        try { items = await Store.held(); } catch (e) { box.appendChild(node('p', 'guard-empty', 'Quarantine could not be read.')); return; }
        if (!items.length) { box.appendChild(node('p', 'guard-empty', 'Nothing is held.')); return; }
        items.forEach(item => {
            const { control } = row(box, item.path, item.reason, `${item.verdict}. From ${item.source}, ${new Date(item.at).toLocaleString()}, ${item.size} B`);
            twoStep(control, 'Release', 'Release into a restricted workspace?', () => release(item));
            twoStep(control, 'Delete', 'Delete for good?', async () => { await Store.remove(item.id); Store.log('info', 'quarantine', `${item.path} deleted`); draw(); });
        });
    }

    function drawLog(host) {
        heading(host, 'ACTIVITY LOG');
        const tools = node('div', 'guard-actions');
        [['all', 'All'], ['warning', 'Warnings'], ['critical', 'Critical']].forEach(([value, text]) => {
            const b = button(tools, text, () => { filter = value; draw(); }, 'st-btn' + (filter === value ? ' active' : ''));
            b.setAttribute('aria-pressed', String(filter === value));
        });
        twoStep(tools, 'Clear log', 'Clear the log?', () => { Store.clearLog(); draw(); });
        host.appendChild(tools);
        const list = Store.entries().filter(x => filter === 'all' || x.severity === filter).slice(0, 50);
        if (!list.length) host.appendChild(node('p', 'guard-empty', 'No entries.'));
        list.forEach(x => host.appendChild(node('p', 'guard-log ' + x.severity, `${new Date(x.at).toLocaleString()}  ${x.detail}${x.action ? ' (' + x.action + ')' : ''}`)));
        heading(host, 'SETTINGS');
        const { control } = row(host, 'Full check every', 'Quick checks run every minute while the app is open.');
        const every = node('select', 'st-btn');
        every.setAttribute('aria-label', 'Minutes between full checks');
        [10, 15, 30, 60].forEach(n => { const o = node('option', '', n + ' minutes'); o.value = n; every.appendChild(o); });
        every.value = Store.settings().every;
        every.addEventListener('change', e => { if (e.isTrusted) { Store.save({ every: Number(every.value) }); draw(); } });
        control.appendChild(every);
        heading(host, 'ABOUT');
        host.appendChild(node('p', 'guard-empty', 'CDM Guard checks this app and screens files that arrive. It is not an antivirus: a clever file can pass, and it cannot protect a compromised device or browser. Checks run only while CodeMini is open.'));
    }

    async function draw() {
        const host = document.getElementById('guardHost');
        if (!host || !host.offsetParent) return;
        const next = node('div', '');
        drawStatus(next);
        drawChecks(next);
        drawPolicy(next);
        await drawQuarantine(next);
        drawLog(next);
        host.replaceChildren(...next.childNodes);
    }

    // ---- status bar ----
    function statusItem() {
        const anchor = document.getElementById('nowIsland');
        if (!anchor) return;
        const item = node('button', 'status-item guard-chip');
        item.type = 'button';
        item.id = 'guardStatus';
        const menu = node('div', 'guard-menu');
        menu.hidden = true;
        anchor.before(item);
        document.body.appendChild(menu);
        const paint = () => {
            const status = Guard.status();
            item.replaceChildren(icon(status === 'Protected' ? 'ri-shield-check-line' : 'ri-shield-line'), node('span', 'hide-on-mobile', status));
            item.className = 'status-item guard-chip ' + STATE[status];
            item.title = 'CDM Guard: ' + status;
            item.setAttribute('aria-label', item.title);
        };
        const fill = () => {
            const status = Guard.status();
            menu.replaceChildren(node('strong', '', 'CDM Guard: ' + status), node('small', 'guard-meta', 'Last check ' + time(Guard.lastRun())));
            const entry = (label, run) => button(menu, label, () => { menu.hidden = true; run(); }, 'guard-menu-item');
            entry('Run all checks', () => Guard.runFull());
            entry('Open CDM Guard', () => root.openSettingsTab?.('guard'));
            entry(status === 'Paused' ? 'Resume checks' : 'Pause for 1 hour', () => (status === 'Paused' ? Guard.resume() : Guard.pause()));
        };
        item.addEventListener('click', e => { e.stopPropagation(); menu.hidden = !menu.hidden; if (!menu.hidden) fill(); });
        document.addEventListener('click', e => { if (!menu.contains(e.target)) menu.hidden = true; });
        document.addEventListener('keydown', e => { if (e.key === 'Escape') menu.hidden = true; });
        Guard.onChange(paint);
        paint();
    }

    // ---- files that arrive by upload, drop, import, clone or pull: only what is new or changed is screened ----
    async function arrived(database, before) {
        const was = await before, now = was && await Guard.readAll(database);
        if (!now) return;
        const fresh = Guard.changedSince(was, now).filter(r => r.type === 'file');
        const seen = await Guard.scan(fresh);
        const byId = new Map(now.map(r => [r.id, r]));
        const pathOf = r => { const parts = [r.name]; for (let p = byId.get(r.parentId), n = 0; p && n < 64; p = byId.get(p.parentId), n++) parts.unshift(p.name); return parts.join('/'); };
        const flagged = seen.files.map((f, i) => Object.assign({ record: fresh[i] }, f)).filter(f => f.findings.length);
        if (!flagged.length) return;
        flagged.forEach(f => Store.log('warning', 'arrival', `${f.name}: ${f.verdict}, rule ${f.findings.map(x => x.rule).join(', ')}`));
        warn(database, flagged, pathOf);
    }
    async function quarantine(database, files, pathOf) {
        for (const f of files) {
            const r = f.record;
            await Store.hold({ db: database.name, path: pathOf(r), source: 'this workspace', verdict: f.verdict, reason: f.findings.map(x => `${x.why} (rule ${x.rule})`).join('; '), size: String(r.content || '').length, content: String(r.content || ''), encoding: r.encoding || '' });
        }
        root.closeTabsForMovedFiles?.(files.map(f => f.record.id), database.name);
        // Removed from the workspace only after every copy is safely held.
        await new Promise((resolve, reject) => {
            const tx = database.transaction('filesystem', 'readwrite');
            files.forEach(f => tx.objectStore('filesystem').delete(f.record.id));
            tx.oncomplete = resolve;
            tx.onerror = tx.onabort = () => reject(tx.error);
        });
        Store.log('warning', 'quarantine', `${files.length} file(s) moved to Quarantine`);
        if (typeof db !== 'undefined' && database === db) root.loadFilesFromDB?.();
    }
    function warn(database, flagged, pathOf) {
        document.getElementById('guardWarning')?.remove();
        const box = node('div', 'guard-warning');
        box.id = 'guardWarning';
        box.setAttribute('role', 'alert');
        box.appendChild(node('strong', '', 'CDM Guard: take a look before running these'));
        flagged.slice(0, 4).forEach(f => box.appendChild(node('div', '', `${f.name}: ${f.findings[0].why} (rule ${f.findings[0].rule})`)));
        if (flagged.length > 4) box.appendChild(node('div', '', `and ${flagged.length - 4} more`));
        const risky = flagged.filter(f => f.verdict === 'held' || f.verdict === 'suspicious');
        if (risky.length) button(box, `Move ${risky.length} to Quarantine`, () => { box.remove(); quarantine(database, risky, pathOf).catch(e => root.showSuccessToast?.('Nothing was removed: ' + (e?.message || e))); });
        button(box, 'Open CDM Guard', () => { box.remove(); root.openSettingsTab?.('guard'); });
        button(box, 'Keep and dismiss', () => box.remove());
        document.body.appendChild(box);
    }

    // The phone tab strip scrolls with a hidden scrollbar, so bring the chosen tab into view.
    const reveal = () => document.querySelector('.settings-tab.active')?.scrollIntoView({ block: 'nearest', inline: 'center' });
    Guard.onChange(() => { clearTimeout(timer); timer = setTimeout(draw, 200); });
    document.addEventListener('click', e => {
        if (e.target.closest('[data-guard-open]')) root.openSettingsTab?.('guard');
        if (e.target.closest('.settings-tab')) setTimeout(reveal, 50);
        if (e.target.closest('[data-tab="guard"]')) setTimeout(draw, 0);
    });
    root.addEventListener('load', () => {
        statusItem();
        // The work starts at once (a drop's items can only be read inside the event); the read of the old records is queued first.
        [['processFileList', () => db], ['handleDropItems', () => db], ['gitApplyTree', args => args[0]]].forEach(([name, target]) => {
            const original = root[name];
            if (typeof original !== 'function') return;
            root[name] = function (...args) {
                let database = null;
                try { database = target(args); } catch (e) { /* no workspace yet */ }
                const before = database ? Guard.readAll(database) : Promise.resolve(null);
                const done = original.apply(this, args);
                Promise.resolve(done).catch(() => {}).then(() => new Promise(r => setTimeout(r, 500))).then(() => arrived(database, before));
                return done;
            };
        });
        const open = root.openSettingsTab;
        if (typeof open === 'function') root.openSettingsTab = function (tab, ...rest) {
            // On a phone the sidebar covers the editor, so it has to make way.
            if (tab === 'guard' && root.innerWidth < 768) root.closeAllSidebars?.();
            const out = open.call(this, tab, ...rest);
            setTimeout(reveal, 150);
            if (tab === 'guard') setTimeout(draw, 100);
            return out;
        };
    });
}(window));
