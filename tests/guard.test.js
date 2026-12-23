const assert = require('assert');
const { run, verdict, inspect, screen } = require('../js/core/guard.js');

(async () => {
    const ok = async () => ({ state: 'ok', text: '' });
    assert.strictEqual(verdict(await run([['a', ok]])), 'All checks passed');
    const broken = await run([['a', ok], ['b', async () => { throw new Error('x'); }]]);
    assert.strictEqual(broken[1].state, 'unchecked');
    assert.strictEqual(verdict(broken), 'Not fully checked', 'a check that cannot run is never green');
    assert.strictEqual(verdict([{ state: 'unchecked' }, { state: 'critical' }]), 'At risk');
    assert.strictEqual(verdict([]), 'Not fully checked');
    const file = (id, parentId, name, content, extra) => Object.assign({ id, parentId, name, type: 'file', content }, extra);
    const states = records => Object.fromEntries(inspect(records).map(r => [r.name, r.state]));
    const healthy = states([file('a', 'root', 'tsconfig.json', '{ // note\n "u": "http://x", "a": [1,], }'), file('b', undefined, 'n.ipynb', '{"cells":[]}')]);
    assert(Object.values(healthy).every(s => s === 'ok'), 'comments and URLs are not damage: ' + JSON.stringify(healthy));
    const sick = states([file('a', 'gone', 'a.json', '{'), file('b', 'root', 'x', ''), file('c', 'root', 'X', ''),
        { id: 'd', parentId: 'e', name: 'd', type: 'folder' }, { id: 'e', parentId: 'd', name: 'e', type: 'folder' }]);
    assert(Object.values(sick).every(s => s === 'warning'), JSON.stringify(sick));
    assert.strictEqual(states([file('a', 'root', 's.json', 'x', { isLocked: true })])['Notebooks and JSON'], 'unchecked');
    const rules = list => screen(list).found.map(f => f.rule);
    assert.deepStrictEqual(rules([file('a', 'root', 'x.js', "fetch(u, { body: localStorage.token })")]), ['P3']);
    assert.deepStrictEqual(rules([file('a', 'root', 'x.js', 'fetch(u)'), file('b', 'root', 'y.md', 'coinhive')]), []);
    assert.deepStrictEqual(rules([file('a', 'root', 'pic.png', 'TVqQAAAA', { encoding: 'base64' })]), ['P6']);
    assert.deepStrictEqual(rules([file('a', 'root', 'photo.jpg.exe', '')]), ['P4']);
    assert.strictEqual(screen([file('a', 'root', 'x.js', '', { isLocked: true })]).skipped, 1);
    const { changedSince } = require('../js/core/guard.js');
    assert.deepStrictEqual(changedSince([file('a', 'root', 'a', '1'), file('b', 'root', 'b', '2')], [file('a', 'root', 'a', '1'), file('b', 'root', 'b', '3'), file('c', 'root', 'c', '')]).map(r => r.id), ['b', 'c']);
    const { integrity } = require('../js/core/guard.js');
    const { webcrypto, createHash } = require('crypto');
    const env = (body, list) => ({
        subtle: webcrypto.subtle,
        fetch: async () => ({ ok: !!list, json: async () => list }),
        caches: { has: async () => true, open: async () => ({ match: async () => ({ arrayBuffer: async () => new TextEncoder().encode(body) }) }) }
    });
    const list = { version: 'v', files: { '/a.js': createHash('sha256').update('good').digest('hex') } };
    assert.strictEqual((await integrity(env('good', list))).state, 'ok');
    assert.strictEqual((await integrity(env('evil', list))).state, 'critical');
    assert.strictEqual((await integrity(env('good', null))).state, 'unchecked', 'no list is never OK');
    console.log('guard checks passed');
})().catch(e => { console.error(e); process.exit(1); });
