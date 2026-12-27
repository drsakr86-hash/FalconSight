// Drives the built page the way a doctor would. Needs Playwright with Chromium.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const out = 'test-output'; mkdirSync(out, { recursive: true });
const server = createServer((q, r) => {
  const f = q.url === '/sw.js' ? 'sw.js' : 'index.html';
  r.setHeader('content-type', f.endsWith('js') ? 'text/javascript' : 'text/html; charset=utf-8'); r.end(readFileSync(f));
}).listen(0);
const URL_ = `http://localhost:${server.address().port}/`;

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const problems = [];
async function page(opts = {}, before) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true, ...opts });
  const p = await ctx.newPage();
  p.on('pageerror', e => problems.push(e.message));
  p.on('console', m => { if (m.type() === 'error' && !p.offline && !(p.ai && /status of 401/.test(m.text()))) problems.push(m.text()); });
  p.on('request', r => { if (!r.url().startsWith(URL_) && !(p.ai && r.url().startsWith('https://api.anthropic.com/')) && !/^(data|blob):/.test(r.url())) problems.push(`outside request: ${r.url()}`); });
  if (before) await p.addInitScript(before);
  await p.goto(URL_); await p.waitForSelector('h1');
  return p;
}
const saved = p => p.waitForFunction(() => /^Saved/.test(document.querySelector('#saveNote')?.textContent ?? ''));
const act = async (p, a, v) => {
  await p.click(`[data-act="${a}"]${v ? `[data-v="${v}"]` : ''}`);
  await p.waitForFunction(() => !document.querySelector('#app').inert);
};
const okDialog = async p => { await p.click('#dlg button[value=ok]'); };
// Every test has its own browser profile, so they can run side by side.
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('fill, reload, confirm template, approve, lock, amend', async () => {
  const p = await page();
  await act(p, 'new');
  await p.fill('[data-meta="patient.name"]', 'Test Person'); await p.fill('[data-meta="patient.mrn"]', '100');
  await p.selectOption('[data-meta="exam.clinician"]', { index: 1 });
  await act(p, 'study', 'ffa'); await act(p, 'study', 'oct');
  await p.selectOption('#tplSel', 'Active CNV — Wet AMD'); await act(p, 'applyTpl');
  assert.equal(await p.inputValue('[data-id=hyperfluorescence_OD]'), 'Present — active leakage');
  await saved(p); await p.reload(); await p.click('.reports .open');
  assert.equal(await p.inputValue('[data-id=hyperfluorescence_OD]'), 'Present — active leakage');
  await act(p, 'approve'); assert.match(await p.innerText('#dlg'), /cannot be approved/); await p.click('#dlg button[value=cancel]');
  await act(p, 'confirmVals');
  await act(p, 'tab', 'report');
  assert.match(await p.innerText('#paper'), /DRAFT — NOT APPROVED/);
  await p.screenshot({ path: `${out}/report.png`, fullPage: true });
  await act(p, 'approve'); await p.check('#dlg input[type=checkbox]'); await okDialog(p);
  await p.waitForSelector('[data-act=amend]');
  assert.doesNotMatch(await p.innerText('#paper'), /DRAFT/);
  await act(p, 'tab', 'entry');
  assert.ok(await p.isDisabled('[data-id=octCMT_OD]'));
  await p.reload(); await p.click('.reports .open'); await p.waitForSelector('[data-act=amend]');
  await act(p, 'amend'); await okDialog(p); await p.waitForSelector('[data-id=octCMT_OD]');
  await p.fill('[data-id=octCMT_OD]', '333'); await saved(p);
  await act(p, 'tab', 'report'); assert.match(await p.innerText('#paper'), /Amended report/); assert.match(await p.innerText('#paper'), /333 µm/);
  await saved(p).catch(() => 0); await act(p, 'home'); await p.locator('.reports li', { hasText: 'Final' }).locator('.open').click();
  await p.waitForSelector('[data-act=amend]'); assert.match(await p.innerText('#banner'), /was replaced/);
  await act(p, 'amend'); await p.waitForFunction(() => /newer version/.test(document.querySelector('#toast').textContent));
  await p.context().close();
});

test('a new report has nothing from the previous patient', async () => {
  const p = await page();
  await act(p, 'new'); await p.fill('[data-meta="patient.name"]', 'First Patient'); await act(p, 'study', 'oct');
  await p.fill('[data-id=octCMT_OD]', '777'); await act(p, 'tab', 'report'); await p.fill('#narr', 'FIRST narrative');
  await act(p, 'new'); await act(p, 'study', 'oct'); await act(p, 'tab', 'report');
  const t = await p.innerText('main') + await p.inputValue('#narr');
  assert.doesNotMatch(t, /First Patient|777|FIRST/);
  await act(p, 'home'); await p.waitForSelector('.reports'); assert.equal(await p.locator('.reports .open').count(), 1, 'empty reports are not stored');
  await p.context().close();
});

test('changing the eye deletes the other eye only after asking', async () => {
  const p = await page();
  await act(p, 'new'); await act(p, 'study', 'oct'); await p.fill('[data-id=octCMT_OS]', '250');
  await act(p, 'lat', 'OD'); await p.click('#dlg button[value=cancel]'); assert.equal(await p.inputValue('[data-id=octCMT_OS]'), '250');
  await act(p, 'lat', 'OD'); await okDialog(p); await p.waitForSelector('[data-id=octCMT_OS]', { state: 'detached' });
  await p.context().close();
});

test('code typed in a name does not run', async () => {
  const p = await page();
  await act(p, 'new'); await p.fill('[data-meta="patient.name"]', '<img src=x onerror="window.hacked=1">'); await act(p, 'study', 'oct'); await p.fill('[data-id=octCMT_OD]', '"><script>window.hacked=1</script>');
  await act(p, 'tab', 'report'); await act(p, 'tab', 'patient'); await act(p, 'home'); await p.waitForSelector('.reports');
  assert.equal(await p.evaluate(() => window.hacked), undefined);
  await p.context().close();
});

test('free text through "Other"', async () => {
  const p = await page();
  await act(p, 'new'); await act(p, 'study', 'oct'); await p.selectOption('[data-id=octLayers_OD]', '__other__');
  await p.keyboard.type('Unusual finding'); await act(p, 'tab', 'report'); assert.match(await p.innerText('#paper'), /Unusual finding/);
  await p.context().close();
});

test('narrative needs clean text and confirmation, and falls back when findings change', async () => {
  const p = await page();
  await act(p, 'new'); await p.fill('[data-meta="patient.name"]', 'Narr Test'); await act(p, 'lat', 'OD'); await act(p, 'study', 'oct'); await p.fill('[data-id=octCMT_OD]', '412');
  await act(p, 'tab', 'report');
  await p.fill('#narr', 'OD CMT is 512 µm with subretinal fluid.'); await p.check('#narrOk'); await act(p, 'narrOn');
  assert.equal(await p.locator('.flagOk').count(), 2); assert.doesNotMatch(await p.innerText('#paper'), /512/);
  await p.fill('#narr', 'OD CMT is 412 µm.'); await act(p, 'narrOn'); assert.doesNotMatch(await p.innerText('#paper'), /Narrative Report/);
  await p.check('#narrOk'); await act(p, 'narrOn'); assert.match(await p.innerText('#paper'), /Narrative Report/);
  await act(p, 'tab', 'entry'); await p.fill('[data-id=octCMT_OD]', '300'); await act(p, 'tab', 'report');
  assert.doesNotMatch(await p.innerText('#paper'), /Narrative Report/); assert.equal(await p.inputValue('#narr'), 'OD CMT is 412 µm.');
  await p.context().close();
});

test('AI writing: own key, no identity sent, errors explained, answer still checked', async () => {
  const p = await page(); p.ai = true;
  const sent = []; let reply;
  await p.route('https://api.anthropic.com/**', async route => {
    const q = route.request();
    const h = await q.allHeaders();
    if (q.method() === 'POST') sent.push({ key: h['x-api-key'], body: q.postData() });
    await route.fulfill({ status: reply[0], headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': q.headers()['access-control-request-headers'] ?? '*' }, contentType: 'application/json', body: JSON.stringify(reply[1]) });
  });
  const answer = text => [200, { id: 'm', type: 'message', role: 'assistant', model: 'x', stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: JSON.stringify({ sections: [{ study: 'oct', text }], impression: '', recommendations: '' }) }] }];
  await act(p, 'new'); await p.fill('[data-meta="patient.name"]', 'Secret Person'); await p.fill('[data-meta="patient.mrn"]', '98765'); await act(p, 'lat', 'OD'); await act(p, 'study', 'oct');
  await p.fill('[data-id=octCMT_OD]', '412'); await p.fill('[data-id=octFinalDiagnosis_OD]', 'Secret has oedema');
  await act(p, 'tab', 'report');
  const toast = re => p.waitForFunction(s => new RegExp(s).test(document.querySelector('#toast').textContent), re);
  reply = [401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }];
  await act(p, 'ai'); await p.fill('#dlg [name=k]', ' sk-ant-e2e-key1 '); await okDialog(p); await toast('did not accept');
  reply = answer('OD CMT is 412 µm with drusen.');
  await act(p, 'ai'); await p.waitForFunction(() => /412/.test(document.querySelector('#narr')?.value ?? ''));
  assert.equal(await p.locator('.flagOk').count(), 1, 'the added finding is flagged');
  assert.equal(sent.at(-1).key, 'sk-ant-e2e-key1'); assert.doesNotMatch(sent.map(x => x.body).join(), /Secret|Person|98765/); assert.match(sent.at(-1).body, /412/);
  await saved(p); await p.reload(); await p.waitForSelector('.reports'); await act(p, 'settings'); assert.match(await p.innerText('main'), /ending in key1/);
  await act(p, 'aiKeyOff'); await p.waitForFunction(() => /No API key/.test(document.querySelector('main').innerText));
  await p.context().close();
});

test('old reports are imported and the API key is removed', async () => {
  const p = await page({}, () => {
    if (localStorage.seeded) return; localStorage.seeded = 1;
    localStorage.falconsight_anthropic_key = 'sk-ant-test';
    localStorage.ophthoSuite_savedReports_v2 = JSON.stringify([{ id: 'RPT-9', date: '2026-05-02', saved: '2026-05-02T09:00:00Z', formData: { studies: ['oct'], fields: { patientName: 'Old Patient', eyeLateralityHidden: 'OD', octCMT_OD: '301' } } }]);
  });
  await p.waitForSelector('#dlg[open]'); assert.match(await p.innerText('#dlg'), /1 report\(s\) were imported/); await p.click('#dlg button[value=cancel]');
  await p.waitForFunction(() => /API key/.test(document.querySelector('#dlg').innerText)); await p.click('#dlg button[value=cancel]');
  assert.equal(await p.evaluate(() => localStorage.falconsight_anthropic_key), undefined);
  await p.click('.reports .open'); assert.equal(await p.inputValue('[data-id=octCMT_OD]'), '301'); assert.match(await p.innerText('#banner'), /older FalconSight/);
  await p.context().close();
});

test('backup moves reports to another browser', async () => {
  const a = await page(); await act(a, 'new'); await a.fill('[data-meta="patient.name"]', 'Backup Person'); await saved(a);
  await act(a, 'home'); await a.waitForSelector('.reports'); await a.click('.banner [data-act=export]'); await a.fill('#dlg [name=a]', 'password-1'); await a.fill('#dlg [name=b]', 'password-1');
  const [d] = await Promise.all([a.waitForEvent('download'), okDialog(a)]); const file = `${out}/backup.json`; await d.saveAs(file);
  assert.doesNotMatch(readFileSync(file, 'utf8'), /Backup Person/);
  const b = await page(); await act(b, 'settings'); await b.setInputFiles('#impFile', file); await b.fill('#dlg [name=a]', 'password-1'); await okDialog(b);
  await b.waitForFunction(() => /1 added/.test(document.querySelector('#toast').textContent)); await act(b, 'home'); await b.waitForSelector('.reports'); assert.match(await b.innerText('.reports'), /Backup Person/);
  await a.context().close(); await b.context().close();
});

test('previous visit comparison and follow-ups', async () => {
  const p = await page();
  for (const [date, cmt] of [['2026-01-10', '420'], ['2026-02-10', '310']]) {
    await act(p, 'new'); await p.fill('[data-meta="patient.name"]', 'Visit Person'); await p.fill('[data-meta="patient.mrn"]', '55'); await p.fill('[data-meta="exam.date"]', date);
    await act(p, 'study', 'oct'); await p.fill('[data-id=octCMT_OD]', cmt); await p.selectOption('[data-id=tttFollowUp]', '1 month'); await saved(p);
  }
  await act(p, 'home'); await p.waitForSelector('.reports'); await p.locator('.reports .open').first().click(); await act(p, 'tab', 'compare'); assert.match(await p.innerText('.cmp'), /-110 µm/);
  await act(p, 'home'); await p.waitForSelector('.stats'); assert.match(await p.innerText('main'), /Due 2026-03-10/); assert.equal((await p.locator('.reports').first().innerText()).match(/Visit Person/g).length, 2, 'both visits keep the name');
  await p.screenshot({ path: `${out}/home.png`, fullPage: true });
  await p.context().close();
});

test('images: picture and DICOM, with a wrong-patient warning', async () => {
  const p = await page();
  await act(p, 'new'); await p.fill('[data-meta="patient.name"]', 'Somebody Else'); await act(p, 'study', 'oct');
  await p.setInputFiles('[data-file=oct]', 'tests/fixtures/oct.dcm');
  await p.waitForSelector('#dlg[open]'); assert.match(await p.innerText('#dlg'), /Phantom Eye/); await okDialog(p);
  await p.waitForSelector('.imgs figure'); assert.equal(await p.inputValue('[data-img]'), 'OS');
  await act(p, 'tab', 'report'); const w = await p.evaluate(() => document.querySelector('.rpt-images img').naturalWidth); assert.equal(w, 64);
  await p.context().close();
});

test('phone: no sideways scrolling on any screen', async () => {
  const p = await page({ viewport: { width: 360, height: 780 } });
  const fits = async w => assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${w} is wider than the screen`);
  await fits('home'); await act(p, 'new'); await p.fill('[data-meta="patient.name"]', 'Phone');
  for (const s of ['ffa', 'oct', 'cfp', 'fundus', 'optos', 'wfocta', 'pentacam', 'vf', 'octdisc', 'usbscan', 'ubm']) await act(p, 'study', s);
  await fits('entry'); await p.screenshot({ path: `${out}/phone.png` });
  for (const b of await p.locator('[data-act=normal]').all()) await b.click();
  for (const t of ['report', 'patient', 'compare']) { await act(p, 'tab', t); await fits(t); if (t === 'report') await p.screenshot({ path: `${out}/phone-report.png` }); }
  await act(p, 'settings'); await fits('settings');
  await p.context().close();
});

test('works offline after the first visit', async () => {
  const p = await page(); await p.evaluate(() => navigator.serviceWorker?.ready.catch(() => 0) && 0);
  await p.evaluate(() => navigator.serviceWorker.register('./sw.js').then(() => navigator.serviceWorker.ready)); await p.waitForTimeout(500);
  p.offline = true; await p.context().setOffline(true); await p.reload(); await p.waitForSelector('h1');
  await p.context().close();
});

test('print shows only the report', async () => {
  const p = await page(); await act(p, 'new'); await p.fill('[data-meta="patient.name"]', 'Print Person'); await act(p, 'study', 'oct'); await p.click('[data-act=normal][data-eye=OD]'); await p.click('[data-act=normal][data-eye=OS]');
  await p.evaluate(() => dispatchEvent(new Event('beforeprint'))); await p.emulateMedia({ media: 'print' });
  assert.ok(await p.isVisible('#printArea .rpt-doc')); assert.ok(!(await p.isVisible('main')));
  await p.pdf({ path: `${out}/print.pdf`, format: 'A4', printBackground: true });
  await p.context().close();
});

let failed = 0;
const chosen = tests.filter(t => !process.argv[2] || t[0].includes(process.argv[2]));
const queue = [...chosen];
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let t; (t = queue.shift());) {
    try { await t[1](); console.log(`✓ ${t[0]}`); } catch (e) { failed++; console.log(`✗ ${t[0]}\n${e.stack}`); }
  }
}));
await browser.close(); server.close();
assert.equal(failed, 0, `${failed} failed`);
assert.deepEqual(problems, [], 'errors or outside requests');
console.log(`${chosen.length} passed`);
