const assert = require('assert');
const { run, verdict } = require('../js/core/guard.js');

(async () => {
    const ok = async () => ({ state: 'ok', text: '' });
    assert.strictEqual(verdict(await run([['a', ok]])), 'All checks passed');
    const broken = await run([['a', ok], ['b', async () => { throw new Error('x'); }]]);
    assert.strictEqual(broken[1].state, 'unchecked');
    assert.strictEqual(verdict(broken), 'Not fully checked', 'a check that cannot run is never green');
    assert.strictEqual(verdict([{ state: 'unchecked' }, { state: 'critical' }]), 'At risk');
    assert.strictEqual(verdict([]), 'Not fully checked');
    console.log('guard checks passed');
})().catch(e => { console.error(e); process.exit(1); });
