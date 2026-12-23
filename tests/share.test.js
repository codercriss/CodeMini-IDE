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
    const { readPack, planImport } = require('../js/core/share-receive.js');
    const hash = t => createHash('sha256').update(t).digest('hex');
    const fake = items => ({ loadAsync: async () => ({ file: p => p === 'manifest.json'
        ? { async: async () => JSON.stringify({ format: 'codemini-pack', version: 1, items }) }
        : { async: async () => new TextEncoder().encode('hi') } }) });
    const pack = await readPack(null, { JSZip: fake([{ path: 'a/b.txt', sha256: hash('hi') }, { path: '../x', sha256: hash('hi') }, { path: 'c', sha256: 'no' }, { path: '.git/config', sha256: hash('hi') }]), subtle: webcrypto.subtle });
    assert.deepStrictEqual(pack.rows.map(r => !!r.bytes), [true, false, false, false], 'bad paths and fingerprints are refused');
    let n = 0; const id = () => 'new' + n++;
    const have = [dir('a', 'root', 'a'), f('old', 'a', 'b.txt', 'mine')];
    const files = [pack.rows[0]];
    assert.strictEqual(planImport(have, files, 'root', 'keep', new Set(), id).puts[0].name, 'b (2).txt');
    assert.strictEqual(planImport(have, files, 'root', 'skip', new Set(), id).puts.length, 0);
    assert.strictEqual(planImport(have, files, 'root', 'replace', new Set(), id).puts[0].id, 'old');
    assert.strictEqual(planImport(have, files, 'root', 'replace', new Set(['old']), id).puts.length, 0, 'an open file is not replaced');
    assert.strictEqual(planImport([have[0], { ...have[1], isLocked: true }], files, 'root', 'replace', new Set(), id).puts.length, 0);
    const json = new TextEncoder().encode(JSON.stringify([dir('d', 'root', 'd'), f('a', 'd', 'a.txt', 'x'), f('b', 'root', '..', 'x'), f('c', 'root', 'l', 'x', { isLocked: true })]));
    const old = await readPack(json.buffer, { JSZip: null, subtle: webcrypto.subtle });
    assert.deepStrictEqual(old.rows.map(r => [r.path, !!r.bytes]), [['d/a.txt', true], ['..', false]]);
    assert(old.unchecked);
    const shield = require('../js/core/shield.js');
    const { lock } = require('../js/core/share.js');
    const store = {};
    const Zip = function () { this.file = (p, c) => { store[p] = c; }; };
    const inner = new TextEncoder().encode('inner package with secret-name.txt');
    await lock(inner, 'correct horse', { JSZip: Zip, shield });
    assert(!Buffer.from(store['payload.bin']).toString('latin1').includes('secret-name'), 'names are not readable');
    let opened;
    const load = { loadAsync: async data => data ? (opened = data, { file: () => null, files: {} }) : ({ file: p => store[p] === undefined ? null
        : { async: async () => store[p], _data: {} } }) };
    const read = password => readPack(null, { JSZip: load, subtle: webcrypto.subtle, shield, password });
    await assert.rejects(read(), e => e.needsPassword === true);
    await assert.rejects(read('wrong password'), /Wrong password/);
    await assert.rejects(read('correct horse'), /empty/);
    assert.strictEqual(Buffer.from(opened).toString(), Buffer.from(inner).toString(), 'the right password returns the package');
    const history = require('../js/core/share-history.js');
    const again = { ids: ['a'], skip: [] };
    assert.deepStrictEqual(history.clean({ direction: 'Sent', name: 'p', size: 1, again, files: ['secret.txt'] }).again, again);
    assert(!JSON.stringify(history.clean({ direction: 'Sent', name: 'p', size: 1, encrypted: true, again })).includes('again'), 'encrypted entries keep nothing about the contents');
    console.log('share checks passed');
})().catch(e => { console.error(e); process.exit(1); });
