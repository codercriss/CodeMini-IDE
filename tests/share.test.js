const assert = require('assert');
const { webcrypto, createHash } = require('crypto');
const { plan, build } = require('../js/core/share.js');

const f = (id, parentId, name, content, extra) => Object.assign({ id, parentId, name, type: 'file', content }, extra);
const dir = (id, parentId, name) => ({ id, parentId, name, type: 'folder' });
const records = [
    dir('s', 'root', 'src'), f('a', 's', 'a.js', 'ok'), f('k', 's', 'k.js', 'const t = "ghp_' + 'a'.repeat(36) + '"'),
    f('e', 's', '.env', 'X=1'), f('x', 's', '.env.example', 'X='), f('l', 's', 'l.txt', 'x', { isLocked: true }),
    dir('g', 's', '.git'), f('h', 'g', 'config', 'x'), dir('c', 's', '.codemini'), f('t', 'c', 'tasks.json', '{}'),
    f('bad', 's', '../up', 'x'), f('r1', 'root', 'n.txt', '1'), dir('o', 'root', 'other'), f('r2', 'o', 'n.txt', '2'),
    f('b', 'root', 'bin', Buffer.from([0, 1, 2]).toString('base64'), { encoding: 'base64' })
];

(async () => {
    const all = plan(records, ['s', 'a']);
    assert.deepStrictEqual(all.items.map(i => i.path), ['src/a.js', 'src/k.js', 'src/.env', 'src/.env.example']);
    assert.deepStrictEqual(all.items.filter(i => i.secret).map(i => i.path), ['src/k.js', 'src/.env']);
    assert.deepStrictEqual(all.locked, ['src/l.txt']);
    assert.deepStrictEqual(all.unsafe, ['src/../up']);
    assert(plan(records, ['s'], { includeConfig: true }).items.some(i => i.path === 'src/.codemini/tasks.json'));
    assert.deepStrictEqual(plan(records, ['r1', 'r2']).items.map(i => i.path), ['n.txt', 'n (2).txt']);

    const written = {};
    const JSZip = function () { this.file = (p, c) => { written[p] = c; }; };
    const { manifest } = await build(plan(records, ['b']).items, { JSZip, subtle: webcrypto.subtle, app: '1' });
    assert.strictEqual(manifest.format, 'codemini-pack');
    assert.deepStrictEqual([...written['files/bin']], [0, 1, 2], 'binary files keep their bytes');
    assert.strictEqual(manifest.items[0].sha256, createHash('sha256').update(Buffer.from([0, 1, 2])).digest('hex'));
    assert(written['manifest.json'].includes('"encrypted": false'));
    const book = [f('n', 'root', 'n.ipynb', JSON.stringify({ cells: [{ source: 'print(t)', outputs: ['private'], execution_count: 1 }] }))];
    await build(plan(book, ['n']).items, { JSZip, subtle: webcrypto.subtle, app: '1' });
    assert(!Buffer.from(written['files/n.ipynb']).toString().includes('private'), 'outputs are left out by default');
    await build(plan(book, ['n']).items, { JSZip, subtle: webcrypto.subtle, app: '1', includeOutputs: true });
    assert(Buffer.from(written['files/n.ipynb']).toString().includes('private'));
    console.log('share checks passed');
})().catch(e => { console.error(e); process.exit(1); });
