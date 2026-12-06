// "Erase everything in this browser" (UI/UX specs, feature 31, Settings > Storage > Reset). Unlike "Reset this profile" it removes everything CodeMini
// keeps on this device: every window and profile, every IndexedDB database (files, Local History, extensions, Trash, and the Shield device key), every
// cache, the service worker, and all of localStorage and sessionStorage (so the My Keys vault and the sealed GitHub token go too). Sealed keys cannot
// be recovered afterwards; that is the point, and the page says so. It ends with a reload, like the existing reset.
//
// The steps run in a fixed order and are best effort: one failing step is reported and the rest still run, because stopping half way would leave a
// worse state than finishing. `eraseAll(env)` takes everything it touches as `env`, so Node can test the order with fakes; `run()` is the browser's.
(function (root) {
    'use strict';
    const W = typeof window !== 'undefined' ? window : null;
    const WORD = 'ERASE';
    const confirms = (typed) => typed === WORD;                                  // exact, case-sensitive, no spaces

    async function eraseAll(env) {
        const errors = [];
        const step = async (name, fn) => { try { return await fn(); } catch (e) { errors.push(name + ': ' + ((e && e.message) || e)); return undefined; } };
        const wait = env.wait || ((ms, fn) => setTimeout(fn, ms));
        // nothing may write back while this runs (the Extensions and Trash stores honour this flag), and the live previews and this page's own
        // connections are released first: an open connection makes deleteDatabase wait until the page goes
        step('flag', () => env.setResetting());
        await step('live', () => env.closeLive());
        const wins = (await step('windows', () => env.windows())) || [];
        // the previewed pages' own storage, native domain first, then each profile's private domain (the runner origin included)
        for (const d of ['', ...wins.filter((w) => w && w.profile && w.db).map((w) => w.db)]) await step('preview ' + (d || 'native'), () => env.wipePreview(d));

        const names = env.idb ? ((await step('list databases', () => env.idb.databases())) || []).map((d) => d.name).filter(Boolean) : [];
        // resolves when the delete finished, or when another tab holds the database open (it then completes as soon as that tab lets go) or after a cap
        const del = (name) => new Promise((resolve) => {
            let r; try { r = env.idb.deleteDatabase(name); } catch (e) { errors.push('database ' + name + ': ' + ((e && e.message) || e)); return resolve(); }
            r.onsuccess = () => resolve(); r.onerror = () => resolve(); r.onblocked = () => wait(1500, resolve);
            wait(4000, resolve);
        });
        await Promise.all(names.map(del));

        let cacheNames = []; let workers = 0;
        if (env.caches) {
            cacheNames = (await step('list caches', () => env.caches.keys())) || [];
            await Promise.all(cacheNames.map((k) => step('cache ' + k, () => env.caches.delete(k))));
        }
        if (env.serviceWorker && env.serviceWorker.getRegistrations) {
            const regs = (await step('service workers', () => env.serviceWorker.getRegistrations())) || [];
            await Promise.all(regs.map((g) => step('unregister', async () => { await g.unregister(); workers++; })));
        }
        // last, because the window registry above was read from here
        await step('localStorage', () => env.localStorage.clear());
        await step('sessionStorage', () => env.sessionStorage.clear());
        return { databases: names, caches: cacheNames, workers, errors };
    }

    const api = { WORD, confirms, eraseAll };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (!W) return;

    function browserEnv() {
        return {
            setResetting: () => { W.__cmResetting = true; },
            closeLive: async () => {
                const wins = (() => { try { return JSON.parse(localStorage.getItem('codemini_windows') || '[]'); } catch (e) { return []; } })();
                try { if (typeof W.forceClosePreview === 'function') [...wins.map((w) => w.id), localStorage.getItem('codemini_active_window') || 'win_default'].forEach((id) => { try { W.forceClosePreview(id); } catch (e) { /* none open */ } }); } catch (e) { /* ignore */ }
                try { if (typeof db !== 'undefined' && db && typeof db.close === 'function') db.close(); } catch (e) { /* ignore */ }
            },
            windows: () => { try { return JSON.parse(localStorage.getItem('codemini_windows') || '[]'); } catch (e) { return []; } },
            wipePreview: (domain) => (typeof W.wipePreviewStorage === 'function' ? W.wipePreviewStorage({ domain }) : Promise.resolve()),
            idb: typeof indexedDB !== 'undefined' && indexedDB.databases ? indexedDB : null,
            caches: typeof caches !== 'undefined' ? caches : null,
            serviceWorker: typeof navigator !== 'undefined' ? navigator.serviceWorker : null,
            localStorage, sessionStorage
        };
    }
    // Erases, and reloads when every step worked. When one failed it does NOT reload: it returns what failed so the page can say so.
    async function run() {
        const report = await eraseAll(browserEnv());
        if (report.errors.length) return Object.assign({ reloading: false }, report);
        // anything still alive must not write its old data straight back into the storage just cleared (the existing resets do the same)
        try { Storage.prototype.setItem = function () {}; } catch (e) { /* ignore */ }
        setTimeout(() => W.location.reload(), 50);
        return Object.assign({ reloading: true }, report);
    }
    W.CodeMiniErase = Object.freeze(Object.assign({}, api, { run }));
})(typeof window !== 'undefined' ? window : globalThis);
