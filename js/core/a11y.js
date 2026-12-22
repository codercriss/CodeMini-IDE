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
        each(root, '.sidebar .sb-title', el => {
            el.setAttribute('role', 'heading');
            el.setAttribute('aria-level', '2');
            el.closest('.sidebar').setAttribute('aria-label', el.textContent.trim());
        });
        each(root, '.explorer-dropdown, .context-menu', el => el.setAttribute('role', 'menu'));
        each(root, '.explorer-dropdown .dropdown-item, .context-menu .dropdown-item', el => {
            el.setAttribute('role', 'menuitem');
            el.setAttribute('tabindex', '-1');
        });
        each(root, 'button[title], [role="button"][title]', el => {
            if (!el.hasAttribute('aria-label') && !el.textContent.trim()) {
                el.setAttribute('aria-label', el.getAttribute('title'));
            }
        });
    }

    // Menus: arrows, Home, End, Enter, Space, Escape and Tab (WAI-ARIA menu pattern).
    let byKeyboard = false;
    let opener = null;

    function menus() {
        const items = m => [...m.querySelectorAll('.dropdown-item')].filter(i => i.offsetParent !== null && getComputedStyle(i).visibility !== 'hidden');
        document.addEventListener('pointerdown', () => { byKeyboard = false; }, true);
        document.addEventListener('keydown', e => {
            byKeyboard = true;
            const menu = document.querySelector('.explorer-dropdown.show, .context-menu.show');
            if (!menu) {
                opener = document.activeElement;
                return;
            }
            const inside = menu.contains(document.activeElement);
            if (!inside && document.activeElement !== opener) return;
            const list = items(menu);
            const at = list.indexOf(document.activeElement);
            const to = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 }[e.key];
            if (to !== undefined && list.length) {
                list[(to + list.length) % list.length].focus();
            } else if ((e.key === 'Enter' || e.key === ' ') && at >= 0) {
                list[at].click();
                if (menu.contains(document.activeElement) && !menu.classList.contains('show')) opener?.focus();
            } else if (e.key === 'Escape' || e.key === 'Tab') {
                menu.classList.remove('show');
                opener?.focus();
                if (e.key === 'Tab') return;
            } else {
                return;
            }
            e.preventDefault();
            e.stopPropagation();
        }, true);
        new MutationObserver(records => {
            const opened = records.find(r => r.target.matches('.explorer-dropdown.show, .context-menu.show') && !String(r.oldValue).split(' ').includes('show'));
            if (opened && byKeyboard) setTimeout(() => items(opened.target)[0]?.focus(), 50);
        }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'], attributeOldValue: true });
    }

    // Landmarks and region navigation.
    const REGIONS = [
        { name: 'Activity bar', role: 'navigation', selector: '.activity-bar', focus: '.activity-item' },
        { name: 'Sidebar', role: 'complementary', selector: '.sidebar' },
        { name: 'Editor', role: 'main', selector: '.content-area', focus: '.content-pane.active textarea.inputarea' },
        { name: 'Panel', role: 'region', selector: '.bottom-panel', focus: '.bottom-panel-tab.active' },
        { name: 'Status bar', role: 'region', selector: '.status-bar' }
    ];
    const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
    const shown = el => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    const find = region => [...document.querySelectorAll(region.selector)].find(shown);

    function focusRegion(region) {
        const root = find(region);
        if (!root) return false;
        let target = region.focus && [...root.querySelectorAll(region.focus)].find(shown);
        target = target || [...root.querySelectorAll(FOCUSABLE)].find(shown);
        if (!target) {
            root.setAttribute('tabindex', '-1');
            target = root;
        }
        target.focus();
        return true;
    }

    function step(direction) {
        const open = REGIONS.filter(find);
        if (!open.length) return;
        const at = open.findIndex(r => find(r).contains(document.activeElement));
        const next = at < 0 ? (direction > 0 ? 0 : open.length - 1) : (at + direction + open.length) % open.length;
        focusRegion(open[next]);
    }

    function landmarks() {
        REGIONS.forEach(r => document.querySelectorAll(r.selector).forEach(el => {
            el.setAttribute('role', r.role);
            if (el.classList.contains('sidebar')) {
                const title = el.querySelector('.sb-title');
                el.setAttribute('aria-label', title ? title.textContent.trim() : 'Sidebar');
            } else {
                el.setAttribute('aria-label', r.name);
            }
        }));

        const skip = document.createElement('button');
        skip.type = 'button';
        skip.className = 'skip-link';
        skip.textContent = 'Skip to editor';
        skip.addEventListener('click', () => focusRegion(REGIONS[2]));
        document.body.prepend(skip);
        window.CodeMiniRegions = { step };

        window.addEventListener('load', () => window.CodeMiniQuickOpen?.registerCommands(() => [
            { name: 'Focus Next Region', run: () => step(1), keys: window.CodeMiniKeybindings?.label?.('view.nextRegion') || 'F6' },
            { name: 'Focus Previous Region', run: () => step(-1), keys: 'Shift+F6' },
            ...REGIONS.map(r => ({ name: 'Focus ' + r.name, run: () => setTimeout(() => focusRegion(r), 50) }))
        ]));
    }

    // Modal dialogs: name, focus inside, Tab stays in, Escape cancels, focus returns.
    function dialogs() {
        const SELECTOR = '.island-modal, [role="dialog"][aria-modal="true"]';
        const isOpen = d => d.matches('.island-modal') ? d.classList.contains('show') : shown(d);
        const controls = d => [...d.querySelectorAll(FOCUSABLE)].filter(el => shown(el) && !el.disabled);
        let current = null, outside = null, back = null, queued = false;

        document.querySelectorAll('.island-modal').forEach(d => {
            d.setAttribute('role', 'dialog');
            d.setAttribute('aria-modal', 'true');
            const title = d.querySelector('h3');
            if (title?.id) d.setAttribute('aria-labelledby', title.id);
        });
        document.addEventListener('focusin', e => {
            if (!e.target.closest(SELECTOR + ', .context-menu, .explorer-dropdown')) outside = e.target;
        });

        function check() {
            queued = false;
            const next = [...document.querySelectorAll(SELECTOR)].find(isOpen) || null;
            if (next === current) return;
            if (!current) back = outside;
            current = next;
            if (!next) {
                if (back?.isConnected) back.focus();
                return;
            }
            setTimeout(() => {
                if (current === next && !next.contains(document.activeElement)) controls(next)[0]?.focus();
            }, 60);
        }
        new MutationObserver(() => {
            if (!queued) {
                queued = true;
                requestAnimationFrame(check);
            }
        }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style', 'hidden'] });

        document.addEventListener('keydown', e => {
            if (!current || !isOpen(current)) return;
            if (e.key === 'Tab') {
                const list = controls(current);
                if (!list.length) return;
                const at = list.indexOf(document.activeElement);
                const to = e.shiftKey ? (at <= 0 ? list.length - 1 : at - 1) : (at + 1) % list.length;
                e.preventDefault();
                list[to].focus();
            } else if (e.key === 'Escape' && current.matches('.island-modal')) {
                const cancel = current.querySelector('.btn-cancel');
                if (!cancel) return;
                e.preventDefault();
                e.stopPropagation();
                cancel.click();
            }
        }, true);
    }

    // Explorer tree and editor tabs: one Tab stop each, arrows inside.
    const nameOf = el => el.querySelector('.file-name-wrap')?.title || el.textContent.trim();
    const levelOf = row => parseFloat(row.style.getPropertyValue('--tree-indent')) || 0;

    function treeAndTabs() {
        const list = document.getElementById('fileList');
        let had = null, typed = '', typedAt = 0;
        const rows = () => list ? [...list.children].filter(r => r.querySelector('.file-name-wrap') && shown(r)) : [];

        function sync() {
            const all = rows();
            if (all.length) {
                list.setAttribute('role', 'tree');
                list.setAttribute('aria-label', 'Files');
                const unit = Math.min(...all.map(levelOf).filter(v => v > 0));
                const stop = all.find(r => r === document.activeElement) || all[0];
                all.forEach(r => {
                    r.setAttribute('role', 'treeitem');
                    r.setAttribute('tabindex', r === stop ? '0' : '-1');
                    r.setAttribute('aria-level', String(1 + Math.round(levelOf(r) / unit || 0)));
                    r.setAttribute('aria-selected', String(r.classList.contains('active')));
                    const toggle = r.querySelector('.tree-toggle-icon');
                    if (toggle) r.setAttribute('aria-expanded', String(toggle.classList.contains('open')));
                });
                // The list is redrawn after expand, rename and delete: put focus back.
                if (had && document.activeElement === document.body) {
                    (all.find(r => nameOf(r) === had.name) || all[Math.min(had.at, all.length - 1)]).focus();
                }
            }
            document.querySelectorAll('.tabs-bar').forEach(bar => {
                bar.setAttribute('role', 'tablist');
                bar.querySelectorAll('.tab').forEach(tab => {
                    const active = tab.classList.contains('active');
                    tab.setAttribute('role', 'tab');
                    tab.setAttribute('tabindex', active ? '0' : '-1');
                    tab.setAttribute('aria-selected', String(active));
                    tab.setAttribute('aria-label', tab.textContent.trim() + (tab.classList.contains('unsaved-blink') ? ', unsaved' : ''));
                });
            });
        }

        document.addEventListener('focusin', e => {
            const at = rows().indexOf(e.target);
            if (at >= 0) had = { at, name: nameOf(e.target) };
            else if (!e.target.closest('.context-menu, .island-modal')) had = null;
        });
        document.addEventListener('pointerdown', () => { had = null; }, true);

        function choose(row, label) {
            const box = row.getBoundingClientRect();
            row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left + 20, clientY: box.bottom }));
            const option = [...document.querySelectorAll('#contextMenu .dropdown-item')].find(i => i.textContent.trim() === label);
            option?.click();
        }

        document.addEventListener('keydown', e => {
            const el = e.target;
            if (e.ctrlKey || e.metaKey || e.altKey || !el.matches) return;
            if (el.matches('.tab')) {
                const tabs = [...el.parentElement.querySelectorAll('.tab')];
                const at = tabs.indexOf(el);
                const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: -1 }[e.key];
                if (to !== undefined) {
                    const next = tabs[(to + tabs.length) % tabs.length];
                    next.click();
                    next.focus();
                } else if (e.key === 'Delete') {
                    el.querySelector('.tab-close')?.click();
                    setTimeout(() => document.querySelector('.tab.active')?.focus(), 60);
                } else if (e.key === 'Enter' || e.key === ' ') {
                    el.click();
                } else {
                    return;
                }
                e.preventDefault();
                return;
            }
            const all = rows();
            const at = all.indexOf(el);
            if (at < 0) return;
            const toggle = el.querySelector('.tree-toggle-icon');
            const open = toggle?.classList.contains('open');
            const move = row => {
                if (!row) return;
                all.forEach(r => r.setAttribute('tabindex', r === row ? '0' : '-1'));
                row.focus();
            };
            if (e.key === 'ArrowDown') move(all[at + 1]);
            else if (e.key === 'ArrowUp') move(all[at - 1]);
            else if (e.key === 'Home') move(all[0]);
            else if (e.key === 'End') move(all[all.length - 1]);
            else if (e.key === 'ArrowRight') {
                if (toggle && !open) toggle.click();
                else if (open && all[at + 1] && levelOf(all[at + 1]) > levelOf(el)) move(all[at + 1]);
            } else if (e.key === 'ArrowLeft') {
                if (open) toggle.click();
                else move(all.slice(0, at).reverse().find(r => levelOf(r) < levelOf(el)));
            } else if (e.key === 'Enter') el.click();
            else if (e.key === 'F2') choose(el, 'Rename');
            else if (e.key === 'Delete') choose(el, 'Delete');
            else if (e.key.length === 1 && e.key !== ' ') {
                typed = (Date.now() - typedAt < 600 ? typed : '') + e.key.toLowerCase();
                typedAt = Date.now();
                const order = all.slice(at + (typed.length > 1 ? 0 : 1)).concat(all);
                move(order.find(r => nameOf(r).toLowerCase().startsWith(typed)));
            } else return;
            e.preventDefault();
            e.stopPropagation();
        });

        let queued = false;
        new MutationObserver(() => {
            if (queued) return;
            queued = true;
            requestAnimationFrame(() => { queued = false; sync(); });
        }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
        sync();
    }

    // Test Explorer (a tree) and Problems (a list): same arrow keys as the Explorer.
    function otherTrees() {
        const SETS = [
            { rows: '.te-row', role: 'treeitem', owner: 'tree', label: 'Tests', key: r => r.dataset.name },
            { rows: '.problem-file, .problem-row', role: 'listitem', owner: 'list', label: 'Problems', key: r => r.textContent.trim() }
        ];
        const all = set => [...document.querySelectorAll(set.rows)].filter(shown);
        const depth = r => parseFloat(r.style.paddingLeft) || 0;
        const isOpen = r => !!r.querySelector('.te-chev.ri-arrow-down-s-line');
        const isClosed = r => !!r.querySelector('.te-chev.ri-arrow-right-s-line');
        let had = null, queued = false;

        function sync() {
            SETS.forEach(set => {
                const list = all(set);
                if (!list.length) return;
                const stop = list.find(r => r === document.activeElement) || list[0];
                const unit = Math.min(...list.map(depth));
                list.forEach(r => {
                    r.parentElement.setAttribute('role', set.owner);
                    r.parentElement.setAttribute('aria-label', set.label);
                    r.setAttribute('role', set.role);
                    r.setAttribute('tabindex', r === stop ? '0' : '-1');
                    if (set.role !== 'treeitem') return;
                    r.setAttribute('aria-level', String(1 + Math.round((depth(r) - unit) / 14)));
                    if (isOpen(r) || isClosed(r)) r.setAttribute('aria-expanded', String(isOpen(r)));
                });
                if (had?.set === set && document.activeElement === document.body) {
                    (list.find(r => set.key(r) === had.key) || list[Math.min(had.at, list.length - 1)]).focus();
                }
            });
        }

        document.addEventListener('focusin', e => {
            const set = SETS.find(x => e.target.matches?.(x.rows));
            had = set ? { set, key: set.key(e.target), at: all(set).indexOf(e.target) } : null;
        });
        document.addEventListener('pointerdown', () => { had = null; }, true);

        document.addEventListener('keydown', e => {
            const el = e.target;
            const set = SETS.find(x => el.matches?.(x.rows));
            if (!set || e.ctrlKey || e.metaKey || e.altKey) return;
            const list = all(set);
            const at = list.indexOf(el);
            const move = row => {
                if (!row) return;
                list.forEach(r => r.setAttribute('tabindex', r === row ? '0' : '-1'));
                row.focus();
            };
            if (e.key === 'ArrowDown') move(list[at + 1]);
            else if (e.key === 'ArrowUp') move(list[at - 1]);
            else if (e.key === 'Home') move(list[0]);
            else if (e.key === 'End') move(list[list.length - 1]);
            else if (e.key === 'ArrowRight') {
                if (isClosed(el)) el.querySelector('.te-chev').click();
                else if (isOpen(el) && list[at + 1] && depth(list[at + 1]) > depth(el)) move(list[at + 1]);
            } else if (e.key === 'ArrowLeft') {
                if (isOpen(el)) el.querySelector('.te-chev').click();
                else move(list.slice(0, at).reverse().find(r => depth(r) < depth(el)));
            } else if (e.key === 'Enter' || e.key === ' ') el.click();
            else return;
            e.preventDefault();
            e.stopPropagation();
        });

        new MutationObserver(() => {
            if (queued) return;
            queued = true;
            requestAnimationFrame(() => { queued = false; sync(); });
        }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style'] });
        sync();
    }

    // Polite announcements without moving focus. Toasts are already a live region.
    function announcements() {
        const region = document.createElement('div');
        region.id = 'a11yAnnouncer';
        region.className = 'sr-only';
        region.setAttribute('role', 'status');
        region.setAttribute('aria-live', 'polite');
        document.body.appendChild(region);

        let queue = [], timer = null;
        function say(text) {
            queue.push(text);
            region.textContent = '';
            clearTimeout(timer);
            // A short wait joins messages that arrive together into one.
            timer = setTimeout(() => {
                region.textContent = queue.join('. ');
                queue = [];
            }, 300);
        }

        window.addEventListener('load', () => {
            const tasks = window.CodeMiniBackground;
            if (tasks) {
                const keyOf = t => t.id + ':' + t.endedAt;
                const seen = new Set(tasks.finished().map(keyOf));
                const WORD = { success: 'finished', error: 'failed', stopped: 'stopped' };
                tasks.subscribe(() => tasks.finished().forEach(t => {
                    if (seen.has(keyOf(t))) return;
                    seen.add(keyOf(t));
                    const level = window.appSettings?.announcements;
                    if (level === 'Errors only' && t.state !== 'error') return;
                    const more = level === 'Verbose' && t.text ? `: ${t.text}` : '';
                    say(`${t.title} ${WORD[t.state] || 'finished'}${more}`);
                }));
            }

            const toggle = document.getElementById('statusProblemsToggle');
            if (!toggle) return;
            const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
            const read = () => {
                const [errors = 0, warnings = 0] = (toggle.textContent.match(/\d+/g) || []).map(Number);
                return `Problems: ${count(errors, 'error')}, ${count(warnings, 'warning')}`;
            };
            let last = read(), wait = null;
            toggle.setAttribute('aria-label', last);
            new MutationObserver(() => {
                clearTimeout(wait);
                // Typing changes the counts often, so wait until they settle.
                wait = setTimeout(() => {
                    const next = read();
                    if (next === last) return;
                    last = next;
                    toggle.setAttribute('aria-label', next);
                    if (window.appSettings?.announcements === 'Errors only' && !/ [1-9]\d* error/.test(next)) return;
                    say(next);
                }, 1500);
            }).observe(toggle, { childList: true, subtree: true, characterData: true });
        });
    }

    // Settings > Accessibility.
    function preferences() {
        const settings = () => window.appSettings || {};
        const editorOptions = () => ({ accessibilitySupport: String(settings().screenReaderMode || 'Auto').toLowerCase() });
        function applyPreferences() {
            const root = document.documentElement;
            root.dataset.a11yMotion = String(settings().reduceMotion || 'System').toLowerCase();
            root.dataset.a11yContrast = String(settings().contrastMode || 'System').toLowerCase();
            root.dataset.a11yRing = String(settings().focusRing || 'Standard').toLowerCase();
            window.monaco?.editor.getEditors?.().forEach(ed => {
                const cell = !!ed.getDomNode?.()?.closest('[class*="nb-"]');
                const smooth = !!settings()[cell ? 'nbCellSmoothScrolling' : 'smoothScrolling'];
                ed.updateOptions({ ...editorOptions(), smoothScrolling: smooth && !reduced() });
            });
        }
        const reduced = () => {
            const choice = settings().reduceMotion;
            return choice === 'On' || (choice !== 'Off' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
        };
        window.CodeMiniMotionReduced = reduced;
        window.addEventListener('load', () => {
            ['saveSetting', 'reloadSettings'].forEach(name => {
                const original = window[name];
                if (typeof original !== 'function') return;
                window[name] = function (...args) {
                    const result = original.apply(this, args);
                    applyPreferences();
                    return result;
                };
            });
            applyPreferences();
            // Monaco loads later, so hook new editors once it is there.
            const wait = setInterval(() => {
                if (!window.monaco?.editor) return;
                clearInterval(wait);
                window.monaco.editor.onDidCreateEditor(() => setTimeout(applyPreferences, 0));
                applyPreferences();
            }, 500);
        });
    }

    function start() {
        preferences();
        announcements();
        otherTrees();
        treeAndTabs();
        dialogs();
        landmarks();
        menus();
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
