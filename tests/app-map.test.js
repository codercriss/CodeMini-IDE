const assert = require('assert');
const fs = require('fs');
const path = require('path');
const data = require('../js/core/app-map-data.js');
const map = require('../js/core/app-map.js');
const { CATALOG } = require('../js/core/keybindings.js');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const html = read('index.html');
const settings = read('js/core/settings-profile.js');

assert.strictEqual(new Set(data.map(e => e.id)).size, data.length, 'ids are unique');
const keys = new Set(CATALOG.map(c => c.id));
data.forEach(e => {
    assert(e.name && e.summary && e.where && e.summary.length <= 100, e.id + ' is incomplete or too long');
    assert(!/(Ctrl|Alt|Shift)\+/.test(JSON.stringify(e)), e.id + ' has key text typed in');
    [e.keybinding, ...(e.steps || []).map(s => s.keybinding)].filter(Boolean).forEach(k => assert(keys.has(k), e.id + ': unknown keybinding ' + k));
    const id = /^#(\w+)$/.exec(e.selector || '');
    if (id) assert(new RegExp(`id=["']${id[1]}["']`).test(html + read('js/core/script.js')) || read('js/core/script.js').includes(`'${id[1]}'`), e.id + ': no element ' + e.selector);
    const tab = /data-target="(\w+)"/.exec(e.selector || '');
    if (tab) assert(html.includes(`data-target="${tab[1]}"`), e.id + ': no panel tab');
});
// Coverage: a new Settings or bottom panel tab has to be described.
for (const m of settings.matchAll(/\{ id: '(\w+)', +label: '[^']+', icon:/g)) {
    if (m[1] !== 'storage') assert(map.get('setting.' + m[1]), 'no App Map entry for the ' + m[1] + ' settings tab');
}
const targets = [...html.matchAll(/class="bottom-panel-tab[^"]*" data-target="(\w+)"/g)].map(m => m[1]);
targets.forEach(t => assert(data.some(e => e.selector?.includes(`"${t}"`)), 'no App Map entry for panel ' + t));

assert.strictEqual(map.lookup('git')[0].id, 'menu.source');
assert.strictEqual(map.lookup('shortcts')[0].id, 'setting.keybinds', 'one typo is tolerated');
assert.deepStrictEqual(map.lookup('zzzz'), []);
assert.strictEqual(map.open('menu.deploy').ok, false, 'Deploy is never opened by the map');
console.log('app map checks passed');
