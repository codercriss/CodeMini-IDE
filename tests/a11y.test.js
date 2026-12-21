const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const html = read('index.html');
assert(/user-scalable=no/.test(html), 'pinch zoom must stay blocked (owner decision)');
assert(html.includes('js/core/a11y.js') && read('sw.js').includes('/js/core/a11y.js'), 'a11y.js is loaded and precached');
const ids = [...html.matchAll(/class="activity-item[^"]*" id="(\w+)"/g)].map(m => m[1]);
assert(ids.length > 0, 'no activity items found');
ids.forEach(id => assert(read('js/core/a11y.js').includes(id + ':'), id + ' has no accessible name'));
assert(read('css/style.css').includes(':focus-visible:not(.monaco-editor *)'), 'focus ring rule is missing');
['reduced-motion: reduce', 'prefers-contrast: more', 'forced-colors: active'].forEach(q =>
    assert(read('css/style.css').includes(q), q + ' rules are missing'));
console.log('a11y checks passed');
