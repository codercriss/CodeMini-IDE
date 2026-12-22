const assert = require('assert');
const { languageFor, kindOf } = require('../js/core/file-kinds.js');
const { matches, resolve } = require('../js/core/editorconfig.js');

assert.strictEqual(languageFor('app.JS'), 'javascript');
assert.strictEqual(languageFor('.gitignore'), 'shell');
assert.strictEqual(languageFor('.env.local'), 'ini');
assert.strictEqual(languageFor('x.constructor'), 'plaintext');
assert.strictEqual(kindOf('main.py'), null);

assert(matches('*.{js,py}', 'src/a.py'));
assert(!matches('src/*.js', 'src/deep/a.js'));
assert(matches('src/**.js', 'src/deep/a.js'));

const rec = (id, parentId, name, content) => ({ id, parentId, name, content });
const files = [
    rec('c1', 'root', '.editorconfig', 'root = true\n[*]\nindent_style = tab\ntab_width = 8'),
    rec('src', 'root', 'src'),
    rec('c2', 'src', '.editorconfig', '[*.js]\nindent_style = space\nindent_size = 2'),
    rec('a', 'src', 'a.js'),
    rec('b', 'src', 'b.py')
];
assert.deepStrictEqual(resolve(files, 'a'), { insertSpaces: true, tabSize: 2 }, 'the closer file wins');
assert.deepStrictEqual(resolve(files, 'b'), { insertSpaces: false, tabSize: 8 });
assert.strictEqual(resolve([rec('a', 'root', 'a.js')], 'a'), null);
console.log('file kinds checks passed');
