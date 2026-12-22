// Layout, first release (spec 29): names and shortcuts on the activity bar, badges,
// automatic overflow, and a context menu with Move and Reset Layout.
(function () {
    'use strict';
    const KEYS = { folderIconItem: 'view.toggleSidebar', searchIconItem: 'view.searchFiles', terminalIconItem: 'view.toggleTerminal', extensionIconItem: 'view.extensions' };
    const FIXED = { agentIconItem: 'Agent Mini', profileIconItem: 'Profile', settingsIconItem: 'Settings' };
    const badges = new Map();
    const $ = s => document.querySelector(s);
    const meta = () => (typeof activityMeta !== 'undefined' ? activityMeta : {});
    const nameOf = id => FIXED[id] || meta()[id]?.name || '';

    function label(item) {
        const name = nameOf(item.id);
        if (!name) return;
        const key = window.CodeMiniKeybindings?.label?.(KEYS[item.id] || '') || '';
        const text = key ? `${name} (${key})` : name;
        item.querySelectorAll('[title]').forEach(el => el.removeAttribute('title'));
        item.setAttribute('role', 'button');
        item.setAttribute('tabindex', '0');
        item.title = text;
        item.setAttribute('aria-label', badges.has(item.id) ? `${text}, ${badges.get(item.id) === true ? 'needs attention' : badges.get(item.id)}` : text);
        item.setAttribute('aria-pressed', String(item.classList.contains('active')));
    }

    // One badge per item: true is a dot, a number is a count, 0 or false clears it.
    function paintBadge(item) {
        const value = item.id === 'mainMenuBtnItem'
            ? [...item.querySelectorAll('.dropdown-item[id]')].some(i => badges.has(i.id))
            : badges.get(item.id);
        let mark = item.querySelector(':scope > .activity-badge');
        if (!value) return mark?.remove();
        const text = value === true ? '' : value > 99 ? '99+' : String(value);
        if (!mark) {
            mark = document.createElement('span');
            mark.setAttribute('aria-hidden', 'true');
            item.appendChild(mark);
        }
        const name = 'activity-badge' + (value === true ? ' dot' : '');
        if (mark.className !== name) mark.className = name;
        if (mark.textContent !== text) mark.textContent = text;
    }

    // Items that do not fit are hidden and listed in the menu. The saved layout is not changed.
    function overflow() {
        const bar = $('.activity-bar'), top = $('.activity-top'), bottom = $('.activity-bottom'), menu = $('#mainMenuDropdown');
        if (!bar?.clientHeight || !top || !menu) return;
        const items = [...top.children].filter(i => i.id && i.id !== 'mainMenuBtnItem' && i.style.display !== 'none');
        const size = $('#mainMenuBtnItem')?.offsetHeight || 45;
        const room = Math.max(0, Math.floor((bar.clientHeight - (bottom?.offsetHeight || 0)) / size) - 1);
        let extra = items.length - room;
        const hidden = new Set();
        for (let i = items.length - 1; i >= 0 && extra > 0; i--) {
            if (items[i].classList.contains('active')) continue;
            hidden.add(items[i]);
            extra--;
        }
        [...top.children].forEach(i => i.classList.toggle('overflowed', hidden.has(i)));
        const wanted = items.filter(i => hidden.has(i));
        const have = [...menu.querySelectorAll('.overflow-proxy')];
        if (have.map(p => p.dataset.for).join() === wanted.map(i => i.id).join()) return;
        have.forEach(p => p.remove());
        wanted.forEach(item => {
            const proxy = document.createElement('div');
            proxy.className = 'dropdown-item overflow-proxy';
            proxy.dataset.for = item.id;
            const icon = document.createElement('i');
            icon.className = meta()[item.id]?.icon || 'ri-more-line';
            proxy.append(icon, ' ' + nameOf(item.id));
            proxy.addEventListener('click', () => item.click());
            // Not draggable: it only stands in for the real item.
            ['mousedown', 'touchstart', 'pointerdown'].forEach(t => proxy.addEventListener(t, e => e.stopPropagation()));
            menu.appendChild(proxy);
        });
    }

    function refresh() {
        document.querySelectorAll('.activity-item').forEach(item => { label(item); paintBadge(item); });
        overflow();
    }

    function move(item) {
        const top = $('.activity-top'), menu = $('#mainMenuDropdown');
        const toBar = menu.contains(item);
        item.querySelector(':scope > .activity-badge')?.remove();
        (toBar ? top : menu).appendChild(item);
        (toBar ? window.convertToActivityItem : window.convertToDropdownItem)(item);
        if (!toBar) ['role', 'tabindex', 'title', 'aria-label', 'aria-pressed'].forEach(a => item.removeAttribute(a));
        if (!toBar) item.setAttribute('role', 'menuitem');
        window.saveActivityState();
        refresh();
    }

    function reset() {
        const win = localStorage.getItem('codemini_active_window') || 'win_default';
        localStorage.removeItem(`codemini_activity_state_${win}`);
        window.restoreActivityState();
        refresh();
        window.showSuccessToast?.('Layout reset. Your files and settings are unchanged.');
    }

    function contextMenu(item, x, y) {
        let box = $('#layoutMenu');
        if (!box) {
            box = document.createElement('div');
            box.id = 'layoutMenu';
            box.className = 'context-menu';
            document.body.appendChild(box);
            document.addEventListener('click', () => box.classList.remove('show'));
        }
        box.textContent = '';
        const add = (text, run) => {
            const option = document.createElement('div');
            option.className = 'dropdown-item';
            option.textContent = text;
            option.addEventListener('click', e => { e.stopPropagation(); box.classList.remove('show'); run(); });
            box.appendChild(option);
        };
        if (meta()[item.id]) add($('#mainMenuDropdown').contains(item) ? 'Move to bar' : 'Move to menu', () => move(item));
        add('Hide Activity Bar', () => window.saveSetting?.('activityBar', false));
        add('Reset Layout', reset);
        box.classList.add('show');
        box.style.left = Math.min(x, innerWidth - box.offsetWidth - 4) + 'px';
        box.style.top = Math.min(y, innerHeight - box.offsetHeight - 4) + 'px';
    }

    window.CodeMiniLayout = {
        badge(id, value) {
            if (value) badges.set(id, value); else badges.delete(id);
            refresh();
        },
        reset
    };

    window.addEventListener('load', () => {
        const bar = $('.activity-bar');
        if (!bar) return;
        if (meta().stackIconItem) meta().stackIconItem.name = 'My Stacks';
        bar.setAttribute('aria-orientation', 'vertical');
        bar.addEventListener('contextmenu', e => {
            const item = e.target.closest('.dropdown-item[id], .activity-item:not(#mainMenuBtnItem)');
            if (!item) return;
            e.preventDefault();
            e.stopPropagation();
            contextMenu(item, e.clientX, e.clientY);
        });
        bar.addEventListener('keydown', e => {
            const item = e.target;
            if (!item.matches('.activity-item')) return;
            // Items the menu moved onto the bar have no key handler of their own.
            if ((e.key === 'Enter' || e.key === ' ') && /^menu/.test(item.id)) { e.preventDefault(); item.click(); return; }
            const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
            if (!step) return;
            const all = [...bar.querySelectorAll('.activity-item')].filter(i => i.getClientRects().length);
            e.preventDefault();
            all[(all.indexOf(item) + step + all.length) % all.length].focus();
        });
        document.addEventListener('click', e => { if (e.target.closest('[data-layout-reset]')) reset(); });
        let queued = false;
        const later = () => {
            if (queued) return;
            queued = true;
            requestAnimationFrame(() => { queued = false; refresh(); });
        };
        new MutationObserver(records => {
            if (records.some(r => r.type === 'childList' || r.target.matches('.activity-item'))) later();
        }).observe(bar, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style'] });
        new ResizeObserver(later).observe(bar);
        window.CodeMiniKeybindings?.subscribe?.(later);
        refresh();
    });
})();
