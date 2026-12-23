// The export boundary (UI/UX specs, feature 31: "Export boundaries"): exports include only `filesystem` content, never the vault, tokens, the Shield device
// key or trust records. Three guards: the registry says so and cannot be edited into a leak; the functions that build exports do not read secret storage; and
// every place the code starts a file download is on a reviewed list, so a new export cannot appear without someone deciding what it may contain.
// The real exports run with real secrets in tests/e2e/export-boundary.e2e.js.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const R = require('../js/core/storage-registry.js');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let n = 0; const t = (name, fn) => { fn(); n++; console.log('  ok', name); };
function walk(d) { return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : [])); }
// the source of the function that starts at `sig`, by brace matching (strings and comments in these functions contain no stray braces)
function body(src, sig) {
  const i = src.indexOf(sig); assert.ok(i > -1, 'cannot find ' + sig);
  const open = src.indexOf('{', src.indexOf(')', i)); let depth = 0, j = open;
  for (; j < src.length; j++) { const c = src[j]; if (c === '{') depth++; else if (c === '}') { depth--; if (depth === 0) break; } }
  return src.slice(i, j + 1);
}

t('only files and folders (the filesystem area) are marked as part of an export', () => {
  assert.deepStrictEqual(R.AREAS.filter((a) => a.inExport).map((a) => a.id), ['filesystem']);
  assert.deepStrictEqual(R.exportBoundary().allowed, ['filesystem']);
});
t('secrets, trust decisions and the device key are never marked exportable, whatever else changes', () => {
  const never = R.exportBoundary().never;
  ['github-token', 'vault', 'device-key', 'trust'].forEach((id) => { assert.ok(never.includes(id), id + ' is on the never list'); assert.ok(!R.find(id).inExport, id + ' is not in an export'); });
  R.AREAS.filter((a) => a.sensitivity === 'secret').forEach((a) => assert.ok(never.includes(a.id) && !a.inExport, a.id));
  assert.deepStrictEqual(R.exportBoundaryViolations(), []);
});
t('the check catches a leak: marking a secret area or the trust records exportable is reported', () => {
  const leaky = R.AREAS.map((a) => (a.id === 'vault' || a.id === 'trust' || a.id === 'settings' ? Object.assign({}, a, { inExport: true }) : a));
  const v = R.exportBoundaryViolations(leaky);
  assert.ok(v.some((x) => /vault/.test(x)) && v.some((x) => /trust/.test(x)) && v.some((x) => /settings/.test(x)), v.join('; '));
});
t('the functions that build exports read the filesystem store and nothing secret', () => {
  const ud = read('js/core/up-down.js');
  ['async function handleDownloadRaw(', 'async function handleDownloadJson(', 'async function _downloadZipCore('].forEach((sig) => {
    const b = body(ud, sig);
    assert.ok(!/localStorage|sessionStorage|\.getItem\(|Shield|vault|[Tt]oken|trust/i.test(b.replace(/\/\/.*$/gm, '')), sig + ' must not touch storage, tokens, the vault or trust records');
  });
  const ws = body(read('js/core/work-storage.js'), 'async function exportZip(');
  assert.ok(!/localStorage|sessionStorage|\.getItem\(|Shield|vault|[Tt]oken|trust/i.test(ws.replace(/\/\/.*$/gm, '')), 'the workspace ZIP reads databases only');
  assert.ok(/readAll\(it\.db\)/.test(ws) && /'filesystem'/.test(read('js/core/work-storage.js')), 'and only their filesystem stores');
});
t('the Git log export redacts tokens, reads only the log, and the vault backup writes only the encrypted record', () => {
  const g = read('js/git/git.js');
  const build = body(g, 'function gitBuildLogExport(');
  // redaction happens when an entry is written to the log (message and details both), so the stored log, and therefore the file, never holds a token
  const writer = g.slice(g.indexOf('function gitRedact('), g.indexOf('function gitBuildLogExport('));
  assert.ok(/message: gitRedact\(message\)/.test(writer) && /gitRedact\(JSON\.stringify\(details\)\)/.test(writer), 'the log writer redacts messages and details');
  assert.ok(!/tokenenc|GIT_TOKEN|vault|Shield/i.test(build), 'and does not read the token or the vault');
  assert.ok(/\[redacted-token\]/.test(g) && /gh\[pousr\]_/.test(g) && /github_pat_/.test(g), 'GitHub token shapes are redacted');
  const mk = read('js/core/my-keys.js'); const bk = mk.slice(mk.indexOf('new Blob([JS(st.record'));
  assert.ok(/new Blob\(\[JS\(st\.record, null, 2\)\]/.test(mk), 'the vault backup is the stored (encrypted) record and nothing else');
});

// every place that starts a file download, reviewed: file -> [how many `.download =` assignments, what it exports]
const DOWNLOADS = {
  'core/up-down.js': [3, 'files and folders from the filesystem store: raw file, JSON export, ZIP (their own helper functions, checked above)'],
  'core/work-storage.js': [1, 'a workspace\'s files as a ZIP (the fallback when triggerBlobDownload is not there; checked above)'],
  'core/my-keys.js': [1, 'the vault\'s own backup file: the encrypted record only, asked for by the person, and not part of a files export'],
  'git/git.js': [1, 'the Source Control log, with tokens redacted, no file contents'],
  'notebook/environments.js': [2, 'a notebook environment\'s package list'],
  'notebook/notebook-ui.js': [3, 'the open notebook (ipynb, html or py) and its outputs'],
  'terminal/console.js': [1, 'the console\'s output, as text'],
  'viewers/preview.js': [1, 'a previewed page\'s own file or data'],
};
t('every place that downloads a file is on the reviewed list, and the counts match (a new export must be reviewed first)', () => {
  const found = {};
  walk(path.join(root, 'js')).forEach((f) => {
    const rel = path.relative(path.join(root, 'js'), f).replace(/\\/g, '/');
    const src = read('js/' + rel).split('\n').filter((l) => !/^\s*(\/\/|\/\*|\*)/.test(l)).join('\n');
    const c = (src.match(/\.download\s*=/g) || []).length;
    if (c) found[rel] = c;
  });
  assert.deepStrictEqual(found, Object.fromEntries(Object.entries(DOWNLOADS).map(([k, v]) => [k, v[0]])), 'a download appeared or went away: review what it may contain, then update this list');
});
t('the storage-area exports in the spec\'s list (Agent Mini, Share) do not exist yet, so nothing of theirs can be exported', () => {
  ['agent-mini'].forEach((x) => assert.ok(!fs.existsSync(path.join(root, 'js/core', x + '.js')), x + ' arrived: add it to the registry and to the never-exported list'));
});
t('Share stores only its registered History, and locked items never enter a package', () => {
  assert.ok(read('js/core/storage-registry.js').includes('codemini_share_history_{win}'), 'History must be registered');
  assert.ok(!/codemini_share_history/.test(read('js/core/share.js')), 'packages are built without reading History');
  const made = require(path.join(root, 'js/core/share.js')).plan([
    { id: 'd', parentId: 'root', name: 'vault', type: 'folder', isLocked: true },
    { id: 'f', parentId: 'd', name: 'key.txt', type: 'file', content: 'x' }], ['f']);
  assert.strictEqual(made.items.length, 0, 'a file inside a locked folder is not sent even when chosen itself');
});
t('Guard keeps no data yet, so it has nothing to export. Once it stores something (keyring, trusted sources), register it', () => {
  assert.ok(!/(localStorage|sessionStorage)\.(get|set|remove)Item|indexedDB\.open|safeSet|readwrite/.test(read('js/core/guard.js')), 'Guard now stores data: add it to the registry and to the never-exported list');
});
console.log(n + ' export-boundary checks passed');
