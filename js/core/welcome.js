// Welcome page, phase 1 (spec 27). The feature list comes from the App Map.
(function () {
    'use strict';
    const KEY = 'codemini_welcome'; // 'on': open at every start. 'off': do not.
    const read = () => { try { return localStorage.getItem(KEY); } catch (e) { return 'off'; } };
    const write = v => window.CodeMiniStorage?.safeSet(KEY, v);
    const START = [
        ['new-file', 'Create New File', 'Add a file to the current folder.'],
        ['new-folder', 'Create New Folder', 'Group your files.'],
        ['open-folder', 'Open Existing Folder', 'Bring in a folder from this device.'],
        ['open-repo', 'Open Repository', 'Get a Git repository.']
    ];

    function el(tag, cls, text) {
        const node = document.createElement(tag);
        if (cls) node.className = cls;
        if (text) node.textContent = text;
        return node;
    }
    function section(page, title) {
        const box = el('section', 'welcome-section');
        box.appendChild(el('h2', '', title));
        page.appendChild(box);
        return box;
    }
    function row(box, name, summary, chip, action, run) {
        const line = el('div', 'welcome-row');
        const text = el('div', 'welcome-text');
        text.append(el('strong', '', name), el('span', '', summary));
        line.appendChild(text);
        if (chip) line.appendChild(el('kbd', '', chip));
        if (run) {
            const button = el('button', 'st-btn', action);
            button.type = 'button';
            button.setAttribute('aria-label', `${action}: ${name}`);
            button.addEventListener('click', e => { e.stopPropagation(); run(); });
            line.appendChild(button);
        }
        box.appendChild(line);
    }

    // The Workspace tab already knows how to do these, so use its rows.
    function start(action) {
        const item = () => [...document.querySelectorAll(`.quick-start-item[data-action="${action}"]`)].find(i => !i.closest('.welcome-page'));
        if (!item()) document.querySelector('.editor-group.active-group .add-tab, .editor-group .add-tab')?.click();
        setTimeout(() => {
            const target = item();
            if (!target) return;
            const tab = document.querySelector(`.tab[data-target="${target.closest('.content-pane')?.id}"]`);
            tab?.click();
            target.click();
        }, 100);
    }

    function render(page) {
        page.textContent = '';
        page.appendChild(el('h1', '', 'Welcome to CodeMini'));

        const begin = section(page, 'Start');
        START.forEach(([action, name, summary]) => row(begin, name, summary, '', 'Go', () => start(action)));

        const map = window.CodeMiniAppMap;
        if (map) {
            const find = section(page, 'Find your way');
            map.list({ kind: 'sidebar' }).forEach(e => row(find, e.name, e.summary, e.keys, 'Show', e.open && (() => map.open(e.id))));
        }

        const keys = section(page, 'Shortcuts');
        [['quickOpen.files', 'Open a file'], ['quickOpen.commands', 'Run any command'], ['view.nextRegion', 'Move between areas']]
            .forEach(([id, name]) => row(keys, name, '', window.CodeMiniKeybindings?.label?.(id)));

        const setup = section(page, 'Your setup at a glance');
        const s = window.appSettings || {};
        row(setup, 'Theme', String(s.colorTheme || 'Default'), '', 'Change', () => window.openSettingsTab?.('theme'));
        row(setup, 'Auto Save', String(s.autoSave || 'Off'), '', 'Change', () => window.openSettingsTab?.('general'));
        row(setup, 'Trash Bin', s.enableTrashBin === false ? 'Off' : 'On', '', 'Change', () => window.openSettingsTab?.('application'));

        const help = section(page, 'Help');
        row(help, 'Keyboard shortcuts', 'See and change them.', '', 'Open', () => window.openSettingsTab?.('keybinds'));
        row(help, 'About CodeMini', 'Version and links.', '', 'Open', () => window.openSettingsTab?.('about'));

        const toggle = el('label', 'welcome-toggle');
        const box = el('input');
        box.type = 'checkbox';
        box.checked = read() === 'on';
        box.addEventListener('change', () => write(box.checked ? 'on' : 'off'));
        toggle.append(box, ' Show Welcome on startup');
        page.appendChild(toggle);
    }

    function open() {
        const tab = document.querySelector('.tab[data-type="welcome"]');
        if (tab) { tab.click(); return; }
        window.createNewTab?.('Welcome', 'ri-compass-3-line', false, '<div class="welcome-page"></div>', 'welcome');
        const page = document.querySelector('.welcome-page:empty');
        if (page) render(page);
    }
    window.CodeMiniWelcome = { open };

    window.addEventListener('load', () => {
        // A Welcome row in the Workspace tab's Quick Start.
        const add = () => document.querySelectorAll('.quick-start-list').forEach(list => {
            if (list.querySelector('[data-welcome]')) return;
            const item = el('div', 'quick-start-item');
            item.dataset.welcome = '';
            item.append(el('i', 'ri-compass-3-line'), ' Welcome');
            item.addEventListener('click', e => { e.stopPropagation(); open(); });
            list.appendChild(item);
        });
        add();
        new MutationObserver(add).observe(document.querySelector('.editor-area') || document.body, { childList: true, subtree: true });
        // First run shows it once; after that the switch on the page decides.
        const choice = read();
        if (choice !== 'off') setTimeout(() => { open(); if (choice === null) write('off'); }, 800);
    });
})();
