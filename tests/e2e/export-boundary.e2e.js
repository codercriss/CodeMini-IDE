// The export boundary in a real browser (UI/UX specs, feature 31: "Export boundaries"). A sealed GitHub token, a vault record, trust decisions and the device
// key are put in storage, then every export the app has is run for real (Raw, JSON, ZIP, a workspace ZIP from Settings > Storage, the Source Control log),
// and not one byte of any downloaded file may carry them. Each export must still contain what it should (the public file), so an empty file cannot pass.
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openApp, sleep } = require('./lib/app-page');
let pass = 0, fail = 0;
const ok = (c, n, x) => { c ? (pass++, console.log('  PASS', n)) : (fail++, console.log('  FAIL', n, x !== undefined ? '-> ' + JSON.stringify(x) : '')); };
const JSZIP_URL = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
const JSZIP_LOCAL = ['/opt/npm-tools/node_modules/jszip/dist/jszip.min.js', path.join(process.env.NODE_PATH || '', 'jszip/dist/jszip.min.js')].find((f) => { try { return fs.existsSync(f); } catch (e) { return false; } });

const TOKEN = 'ghp_SECRETTOKEN0123456789ABCDEFGH';
const LEAKY = 'ghp_LEAKYTOKEN0123456789ABCDEFGHIJ';
const MARKS = [TOKEN, LEAKY, 'VAULT-CIPHERTEXT-MARKER', 'TRUST-DECISION-MARKER', 'tokenenc', 'codemini_vault_', 'codemini_trust_', 'codemini_shield', 'device-v1'];
const PUBLIC = 'PUBLIC-HELLO-WORLD';

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const { ctx, page, errors } = await openApp(browser, { normal: true, });
  if (JSZIP_LOCAL) await page.route(JSZIP_URL, (route) => route.fulfill({ status: 200, contentType: 'application/javascript', body: fs.readFileSync(JSZIP_LOCAL, 'utf8') }));
  await sleep(2500);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmexp-'));

  console.log('\n[the secrets are really there]');
  const seeded = await page.evaluate(async ([TOKEN, LEAKY, PUBLIC]) => {
    const rec = await CodeMiniShield.device.seal('github-token:win_default', TOKEN);
    localStorage.setItem('codemini_git_gh_tokenenc_win_default', JSON.stringify(rec));
    localStorage.setItem('codemini_vault_win_default', JSON.stringify({ type: 'codemini-vault', blob: 'VAULT-CIPHERTEXT-MARKER' }));
    localStorage.setItem('codemini_trust_records_main', JSON.stringify({ 'CodeMiniDB': { decision: 'TRUST-DECISION-MARKER' } }));
    const V = window.CODEMINI_DB_VERSION || 4;
    const open = (name) => new Promise((res) => { const r = indexedDB.open(name, V); r.onupgradeneeded = (e) => window.ensureCodeMiniSchema(e.target.result); r.onsuccess = () => res(r.result); });
    const put = (d, recs) => new Promise((res) => { const tx = d.transaction('filesystem', 'readwrite'); recs.forEach((x) => tx.objectStore('filesystem').put(x)); tx.oncomplete = () => { d.close(); res(); }; });
    await put(await open(cellActiveWindow.db), [{ id: 'pub1', parentId: 'root', name: 'public.txt', type: 'file', content: PUBLIC, timestamp: Date.now() }]);
    loadFilesFromDB();
    gitLog('push', 'Pushed using ' + LEAKY + ' as the token', 'info', { header: 'Authorization: token ' + LEAKY });
    return { sealed: !!rec, keyDb: (await indexedDB.databases()).some((d) => d.name === 'codemini_shield') };
  }, [TOKEN, LEAKY, PUBLIC]);
  ok(seeded.sealed && seeded.keyDb, 'a sealed token, a vault record, a trust decision and the device key are in storage', seeded);
  await sleep(800);

  const grab = async (label, trigger, opts) => {
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.evaluate(trigger)]);
    const file = path.join(dir, label + '-' + dl.suggestedFilename()); await dl.saveAs(file);
    let text;
    if (/\.zip$/i.test(file)) { const names = execSync('unzip -Z1 ' + JSON.stringify(file)).toString().trim().split('\n'); text = names.join('\n') + '\n' + names.filter((n) => !n.endsWith('/')).map((n) => execSync('unzip -p ' + JSON.stringify(file) + ' ' + JSON.stringify(n)).toString('latin1')).join('\n'); }
    else text = fs.readFileSync(file).toString('latin1');
    return { file, name: dl.suggestedFilename(), text };
  };
  const clean = (label, d) => { const hits = MARKS.filter((m) => d.text.includes(m)); ok(hits.length === 0, label + ': no token, vault, trust record or key name anywhere in the file', hits); };

  console.log('\n[Raw, JSON and ZIP from the Explorer]');
  // the Explorer's selection is a Set of file records; the record is read from the database the way the Explorer got it
  const sel = () => page.evaluate(async () => {
    downloadSelectedFiles.clear();
    const f = await new Promise((res) => { const r = db.transaction('filesystem', 'readonly').objectStore('filesystem').get('pub1'); r.onsuccess = () => res(r.result); r.onerror = () => res(null); });
    if (f) downloadSelectedFiles.add(f); return !!f;
  });
  ok(await sel(), 'the public file is selected');
  const raw = await grab('raw', () => handleDownloadRaw()); clean('Raw', raw); ok(raw.text.includes(PUBLIC), 'Raw still contains the file');
  await sel();
  const json = await grab('json', () => handleDownloadJson()); clean('JSON', json); ok(json.text.includes(PUBLIC), 'JSON still contains the file');
  if (JSZIP_LOCAL) { await sel(); const zip = await grab('zip', () => handleDownloadZip()); clean('ZIP', zip); ok(zip.text.includes(PUBLIC), 'ZIP still contains the file'); } else console.log('  (skipped: no local copy of JSZip for the ZIP checks)');

  console.log('\n[a workspace ZIP from Settings > Storage]');
  if (JSZIP_LOCAL) {
    const wz = await grab('work', () => CodeMiniWork.exportZip('root')); clean('Your work ZIP', wz); ok(wz.text.includes(PUBLIC), 'Your work ZIP still contains the file');
  }

  console.log('\n[the Source Control log]');
  const log = await grab('log', () => gitExportLog());
  clean('Source Control log', log);
  ok(log.text.includes('[redacted-token]') || !log.text.includes('Pushed using'), 'a token written into a log message is redacted, not exported', log.text.slice(0, 300));
  ok(/"type":\s*"source-control-log"/.test(log.text), 'and it is still a real log export');

  console.log('\n[the boundary itself, in this page]');
  ok(await page.evaluate(() => CodeMiniStorage.exportBoundaryViolations().length === 0 && CodeMiniStorage.exportBoundary().allowed.join() === 'filesystem'), 'the registry in the running app says only the filesystem is exportable');
  ok(errors.length === 0 || errors.every((e) => /^cb is not a function$/.test(String(e && e.message || e))), 'no page errors (apart from the known JSZip load message)', errors);
  await ctx.close(); await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('Crashed:', e); process.exit(2); });
