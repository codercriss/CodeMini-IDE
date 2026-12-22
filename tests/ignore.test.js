const assert = require('assert');
const { createMatcher, ignoredIds } = require('../js/core/ignore.js');

const is = createMatcher([
    { path: '.gitignore', content: '# c\nnode_modules/\n*.log\n!keep.log\n/build\ndocs/**/tmp' },
    { path: 'src/.gitignore', content: 'secret.js\n!debug.log' }
]);
assert(is('node_modules/a/b.js'));
assert(!is('node_modules'), 'a folder rule does not match a file');
assert(is('x/a.log') && !is('keep.log') && !is('src/debug.log'));
assert(is('build/x') && !is('src/build/x'), 'a leading slash anchors');
assert(is('docs/a/b/tmp') && is('docs/tmp'));
assert(is('src/secret.js') && !is('secret.js'), 'a nested file applies below its folder only');
assert.deepStrictEqual([...ignoredIds([
    { id: 'i', parentId: 'root', name: '.ignore', type: 'file', content: 'dist' },
    { id: 'd', parentId: 'root', name: 'dist', type: 'folder' },
    { id: 'f', parentId: 'd', name: 'a.js', type: 'file' }
])], ['d', 'f']);
console.log('ignore checks passed');
