const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { LIST, idFor } = require('../js/core/commands.js');
const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'core', 'quick-open.js'), 'utf8');

assert.strictEqual(new Set(LIST.map(c => c[0])).size, LIST.length, 'ids are unique');
LIST.forEach(([id, name]) => assert(source.includes(`name: '${name}'`), id + ' has no palette action'));
const list = source.slice(source.indexOf('const base = ['), source.indexOf('contributedCommands());'));
for (const m of list.matchAll(/\{ name: '([^']+)'/g)) assert(idFor(m[1]), m[1] + ' has no id');
console.log('commands checks passed');
