// Accessibility quick wins (spec feature 33): names, hidden icons, keyboard activity bar.
(function () {
    'use strict';
    const NAMES = {
        mainMenuBtnItem: 'Main menu', folderIconItem: 'Explorer', searchIconItem: 'Search',
        stackIconItem: 'Source Control', playIconItem: 'Run', extensionIconItem: 'Extensions',
        terminalIconItem: 'Terminal', agentIconItem: 'Agent Mini', profileIconItem: 'Profile',
        settingsIconItem: 'Settings'
    };
    const ICON = 'i[class^="ri-"], i[class*=" ri-"]';

    function each(root, selector, fn) {
        if (root.matches && root.matches(selector)) fn(root);
        root.querySelectorAll(selector).forEach(fn);
    }

    function apply(root) {
        each(root, ICON, el => el.setAttribute('aria-hidden', 'true'));
        each(root, 'button[title], [role="button"][title]', el => {
            if (!el.hasAttribute('aria-label') && !el.textContent.trim()) {
                el.setAttribute('aria-label', el.getAttribute('title'));
            }
        });
    }

    function start() {
        Object.keys(NAMES).forEach(id => {
            const el = document.getElementById(id);
            if (!el) return;
            el.setAttribute('role', 'button');
            el.setAttribute('tabindex', '0');
            el.setAttribute('aria-label', NAMES[id]);
            if (id !== 'mainMenuBtnItem' && !el.title) el.title = NAMES[id];
            el.addEventListener('keydown', e => {
                if (e.target !== el || (e.key !== 'Enter' && e.key !== ' ')) return;
                e.preventDefault();
                el.click();
            });
        });
        apply(document.body);
        new MutationObserver(records => records.forEach(r => r.addedNodes.forEach(n => {
            if (n.nodeType === 1) apply(n);
        }))).observe(document.body, { childList: true, subtree: true });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
})();
