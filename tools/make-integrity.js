// Run before publishing: node tools/make-integrity.js
// Writes integrity.json: a SHA-256 of every file the service worker caches. Guard compares against it.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
const list = /const STATIC_ASSETS = \[([\s\S]*?)\];/.exec(sw)[1];
const files = {};
for (const [, url] of list.matchAll(/'(\/[^']+)'/g)) {
    const file = path.join(root, url);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { console.warn('skipped, not found: ' + url); continue; }
    files[url] = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}
const version = /const CACHE_NAME = '([^']+)'/.exec(sw)[1];
fs.writeFileSync(path.join(root, 'integrity.json'), JSON.stringify({ version, files }, null, 1) + '\n');
console.log(`integrity.json: ${Object.keys(files).length} files, ${version}`);
