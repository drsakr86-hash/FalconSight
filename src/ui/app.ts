import '../styles.css';
import { copyPrompt, findingsText } from '../ai/prompt';
import { requestNarrative } from '../ai/client';
import { verifyNarrative } from '../ai/verify';
import { exportBackup, importBackup } from '../core/backup';
import { compareVisits, previousVisits } from '../core/compare';
import { type Raw, html } from '../core/html';
import { LEGACY_CLINICIANS, LEGACY_DOCTORS, LEGACY_DRAFT, LEGACY_REPORTS } from '../core/legacy';
import { patientHtml } from '../core/patient-ar';
import { plainText, reportHtml } from '../core/render';
import { type Report, amend, approve, clearStudy, findingsChanged, localDate, log, markRestNormal, newId, newReport, setLaterality } from '../core/report';
import { type Eye, type Laterality, study } from '../core/schema';
import { followUps, statistics } from '../core/stats';
import { type Settings, Store } from '../core/store';
import { TEMPLATES, applyTemplate, templateValues, templatesFor } from '../core/templates';
import { validate } from '../core/validate';
import { $, $$, confirmBox, dialog, download, set, toast } from './dom';
import { entryForm, handleOther } from './form';
import { readImage, readLogo } from './images';

declare const __APP_VERSION__: string;
type Tab = 'entry' | 'report' | 'patient' | 'compare';

let store: Store;
let settings: Settings;
let aiKey = '';
let all: Report[] = [];
let cur: Report | null = null;
let tab: Tab = 'entry';
let category = '';
let compareId = '';
let filter = { q: '', status: '' };
const app = $('#app')!;

// ---------------------------------------------------------------- saving
let timer = 0;
let dirty = false;
let queue: Promise<void> = Promise.resolve();
const isEmpty = (r: Report) => !r.patient.name && !r.patient.mrn && !Object.keys(r.values).length && !r.images.length;

function changed(findings = false) {
  if (!cur || cur.status === 'final') return;
  if (findings) { const n = !!cur.narrative; findingsChanged(cur); if (n) toast('Findings changed, so the narrative needs approval again.'); }
  dirty = true; note('Saving…');
  clearTimeout(timer); timer = window.setTimeout(() => void flush(), 500);
  statusBar();
}
function flush(): Promise<void> {
  clearTimeout(timer);
  if (cur && dirty && !isEmpty(cur)) {
    dirty = false;
    const r = cur;
    queue = queue.then(() => store.put(r)).then(
      () => { if (!dirty) note(`Saved ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`); },
      (e: Error) => { dirty = true; note('⚠ NOT SAVED'); toast(`Not saved: ${e.message || 'the browser storage is full or blocked'}`); });
  }
  return queue;
}
/** Saves before the screen moves to another report. The form is frozen meanwhile, so
 *  nothing typed can land in the wrong patient's report. Returns false to stay. */
async function leave(): Promise<boolean> {
  app.inert = true;
  try { await flush(); } finally { app.inert = false; }
  if (!cur || !dirty || isEmpty(cur)) return true;
  return confirmBox('Report not saved', 'The browser could not save the last changes. If you leave now they will be lost.', 'Leave without saving', true);
}
const note = (t: string) => { const n = $('#saveNote'); if (n) n.textContent = t; };
addEventListener('visibilitychange', () => { if (document.hidden) void flush(); });
addEventListener('pagehide', () => void flush());

// ---------------------------------------------------------------- home
const STATUS = { draft: 'Draft', reviewed: 'Reviewed', final: 'Final' };
const pill = (r: Report) => html`<span class="pill p-${r.status}">${STATUS[r.status]}</span>${r.unconfirmed && html` <span class="pill p-warn">Check values</span>`}`;

function listRows(): Raw {
  const q = filter.q.trim().toLowerCase();
  const rows = all.filter(r => (!filter.status || r.status === filter.status) && (!q || [r.patient.name, r.patient.mrn, r.number, r.values.ffaDiagnosisSelect_OD, r.values.ffaDiagnosisSelect_OS, ...r.studies.map(s => study(s).label)].some(x => x?.toLowerCase().includes(q))));
  if (!rows.length) return html`<p class="muted">${all.length ? 'No report matches.' : 'No reports yet. Start with “New report”.'}</p>`;
  return html`<ul class="reports">${rows.slice(0, 200).map(r => html`<li><button class="open" data-act="open" data-v="${r.id}"><b dir="auto">${r.patient.name || 'Unnamed patient'}</b>
    <span class="muted">${r.exam.date} · ${r.exam.laterality} · ${r.studies.map(s => study(s).label).join(' + ') || 'No examination'}${r.version > 1 && ` · v${r.version}`}</span></button>${pill(r)}
    <button class="btn small" data-act="del" data-v="${r.id}" aria-label="Delete report of ${r.patient.name || 'unnamed patient'}">Delete</button></li>`)}</ul>${rows.length > 200 && html`<p class="muted">Showing 200 of ${rows.length}. Search to narrow the list.</p>`}`;
}

const bars = (title: string, data: [string, number][]) => {
  const max = Math.max(1, ...data.map(d => d[1]));
  return html`<div><h3>${title}</h3>${data.length ? html`<ul class="bars">${data.map(([k, n]) => html`<li><span>${k}</span><meter min="0" max="${max}" value="${n}" aria-label="${k}: ${n}"></meter><b>${n}</b></li>`)}</ul>` : html`<p class="muted">No data yet.</p>`}</div>`;
};

async function home() {
  if (!(await leave())) return;
  cur = null; all = await store.all();
  const s = statistics(all), f = followUps(all), late = f.filter(x => x.overdue).length;
  const days = settings.lastBackup ? Math.floor((Date.now() - Date.parse(settings.lastBackup)) / 864e5) : Infinity;
  set(app, html`<h1>Reports</h1>
    ${all.length > 0 && days >= 7 && html`<div class="banner warn">Reports are stored only in this browser. ${days === Infinity ? 'No backup has been made yet.' : `The last backup was ${days} days ago.`} <button class="btn small" data-act="export">Back up now</button></div>`}
    <section class="card"><div class="row"><input id="q" type="search" placeholder="Search name, file number, diagnosis…" aria-label="Search reports" value="${filter.q}">
      <select id="fs" aria-label="Status"><option value="">All statuses</option>${Object.entries(STATUS).map(([k, v]) => html`<option value="${k}" ${k === filter.status && 'selected'}>${v}</option>`)}</select></div><div id="list">${listRows()}</div></section>
    ${f.length > 0 && html`<section class="card"><h2>Follow-ups${late > 0 && html` <span class="pill p-warn">${late} overdue</span>`}</h2><ul class="reports">${f.slice(0, 30).map(x => html`<li><button class="open" data-act="open" data-v="${x.report.id}"><b dir="auto">${x.report.patient.name}</b><span class="muted">Due ${x.due} · last visit ${x.report.exam.date}</span></button>${x.overdue && html`<span class="pill p-warn">Overdue</span>`}</li>`)}</ul></section>`}
    ${all.length > 0 && html`<section class="card"><h2>Statistics</h2><p>${s.reports} reports · ${s.patients} patients · ${s.final} final</p><div class="stats">${bars('By month', s.byMonth)}${bars('By examination', s.byStudy.map(([k, n]) => [study(k).label, n]))}${bars('FFA diagnoses', s.byDiagnosis)}</div></section>`}`);
}

// ---------------------------------------------------------------- editor
const TABS: [Tab, string][] = [['entry', '✏️ Data entry'], ['report', '📋 Report'], ['patient', '🧑 Patient summary'], ['compare', '📈 Previous visits']];

function editor() {
  const r = cur!;
  set(app, html`<div class="bar no-print"><div class="tabs" role="tablist">${TABS.map(([t, l]) => html`<button role="tab" id="tab-${t}" aria-controls="pane" aria-selected="${String(t === tab)}" data-act="tab" data-v="${t}">${l}</button>`)}</div>
    <div class="bar-right"><span id="saveNote" class="muted" role="status">${r.status === 'final' ? 'Locked' : ''}</span><span id="statusBar"></span></div></div><div id="banner"></div><div id="pane" role="tabpanel" aria-labelledby="tab-${tab}"></div>`);
  statusBar(); pane();
}

const newerVersion = (r: Report) => all.find(x => x.amends === r.id);

function statusBar() {
  const r = cur!, el = $('#statusBar');
  if (!el) return;
  set(el, html`${pill(r)} ${r.status === 'draft' && html`<button class="btn small" data-act="review">Mark reviewed</button>`}
    ${r.status !== 'final' ? html`<button class="btn small primary" data-act="approve">Approve & lock</button>` : html`<button class="btn small" data-act="amend">Correct (new version)</button>`}`);
  set($('#banner')!, r.unconfirmed ? html`<div class="banner warn">Values were filled from ${r.unconfirmed.source}. Check every field against the images. <button class="btn small" data-act="confirmVals">I have checked these values</button></div>` : newerVersion(r) ? html`<div class="banner warn">This version was replaced. <button class="btn small" data-act="open" data-v="${newerVersion(r)!.id}">Open version ${r.version + 1}</button></div>` : '');
}

function pane() {
  const p = $('#pane')!, r = cur!;
  if (tab === 'entry') set(p, entryForm(r, settings, category));
  else if (tab === 'report') { set(p, html`<div class="row end no-print"><button class="btn" data-act="copy">Copy text</button><button class="btn primary" data-act="print">🖨️ Print / PDF</button></div><div id="issues"></div><div class="paper" id="paper"></div>${narrativePanel(r)}${auditPanel(r)}`); drawReport(); drawFlags(); }
  else if (tab === 'patient') { set(p, html`<section class="card no-print"><label for="pnote">شرح الطبيب للمريض (بالعربي) — Explain the result in your own words. Findings are not translated automatically.</label><textarea id="pnote" dir="rtl" rows="4" ${r.status === 'final' && 'disabled'}>${r.patientNote}</textarea>
    <div class="actions"><button class="btn primary" data-act="print">🖨️ Print / PDF</button></div></section><div class="paper" id="paper"></div>`); drawPatient(); }
  else drawCompare(p, r);
}
function drawReport() {
  set($('#paper')!, reportHtml(cur!, settings));
  const iss = cur!.status === 'final' ? [] : validate(cur!);
  set($('#issues')!, iss.length ? html`<details class="card issues" open><summary>${iss.filter(i => i.level === 'block').length} to fix, ${iss.filter(i => i.level === 'warn').length} to check</summary><ul>${iss.map(i => html`<li class="i-${i.level}">${i.text}</li>`)}</ul></details>` : '');
}
const drawPatient = () => set($('#paper')!, patientHtml(cur!, settings));

const auditPanel = (r: Report) => html`<details class="card no-print"><summary>History</summary><ul>${r.audit.map(a => html`<li>${new Date(a.at).toLocaleString('en-GB')} — ${a.action}${a.by && ` (${a.by})`}</li>`)}</ul></details>`;

function narrativePanel(r: Report): Raw | '' {
  if (r.status === 'final') return '';
  return html`<section class="card no-print"><h2>📝 Narrative (optional)</h2>
    ${r.narrative ? html`<p>Approved and printed in the report.</p><button class="btn" data-act="narrOff">Remove from the report</button>` : html`
    <p class="muted">“Write with AI” sends the recorded findings to Anthropic, without the patient’s name, file number, dates or doctors.${!aiKey && ' It needs your Anthropic API key, which you add once.'}</p>
    <details><summary>See exactly what is sent</summary><pre class="sent">${findingsText(r)}</pre></details>
    <div class="row"><button class="btn teal" data-act="ai">✨ Write with AI</button><button class="btn" data-act="copyPrompt">Copy prompt for another assistant</button></div>
    <label for="narr">Text</label><textarea id="narr" rows="10">${r.narrativeDraft ?? ''}</textarea><div id="flags"></div>
    <label class="ck"><input type="checkbox" id="narrOk"> I have read this text and it matches the findings.</label>
    <div class="actions"><button class="btn primary" data-act="narrOn">Add to the report</button></div>`}</section>`;
}
function drawFlags() {
  const t = $<HTMLTextAreaElement>('#narr'), el = $('#flags');
  if (!t || !el) return;
  const flags = t.value.trim() ? verifyNarrative(t.value, cur!) : [];
  set(el, flags.length ? html`<div class="banner warn"><b>Not supported by the recorded findings:</b><ul>${flags.map((f, i) => html`<li><label><input type="checkbox" class="flagOk" data-i="${i}"> ${f.text} <span class="muted">(tick only if you checked it is correct)</span></label></li>`)}</ul></div>` : t.value.trim() ? html`<p class="ok">No added findings were detected. Your own reading is still required.</p>` : '');
}

function drawCompare(p: Element, r: Report) {
  const prev = previousVisits(all, r);
  if (!prev.length) { set(p, html`<section class="card"><p class="muted">No earlier visit was found for this patient. Visits are matched by file number, or by exact name when there is no file number.</p></section>`); return; }
  const old = prev.find(x => x.id === compareId) ?? prev[0];
  const ch = compareVisits(old, r);
  set(p, html`<section class="card"><div class="row"><label for="cmp">Compare with</label><select id="cmp">${prev.map(x => html`<option value="${x.id}" ${x.id === old.id && 'selected'}>${x.exam.date} — ${x.studies.map(s => study(s).label).join(' + ')} (${STATUS[x.status]})</option>`)}</select><button class="btn small" data-act="open" data-v="${old.id}">Open it</button></div>
    ${!old.patient.mrn || !r.patient.mrn ? html`<p class="banner warn">Matched by name only. Make sure this is the same patient.</p>` : ''}
    ${ch.length ? html`<div class="scroll"><table class="cmp"><thead><tr><th>Finding</th><th>Eye</th><th>${old.exam.date}</th><th>${r.exam.date}</th><th>Change</th></tr></thead><tbody>${ch.map(c => html`<tr><td>${study(c.study).label}: ${c.label}</td><td>${c.eye}</td><td>${c.before}</td><td>${c.after}</td><td>${c.delta !== undefined ? `${c.delta > 0 ? '+' : ''}${c.delta} ${c.unit}` : 'Changed'}</td></tr>`)}</tbody></table></div>` : html`<p>No difference in the findings recorded at both visits.</p>`}</section>`);
}

// ---------------------------------------------------------------- settings
function settingsView() {
  const s = settings;
  const legacy = [LEGACY_REPORTS, LEGACY_DRAFT].some(k => localStorage.getItem(k) !== null);
  const pic = (k: 'logo' | 'signature', label: string) => html`<div class="field"><span class="lbl">${label}</span>${s[k] && html`<img class="thumb" src="${s[k]}" alt="${label}">`}<div class="row"><label class="btn small filebtn">Choose image<input type="file" accept="image/*" data-pic="${k}"></label>${s[k] && html`<button class="btn small" data-act="picOff" data-v="${k}">Remove</button>`}</div></div>`;
  set(app, html`<h1>Settings</h1>
    <section class="card"><h2>Report header</h2><div class="grid"><div class="field"><label for="s1">Clinic name</label><input id="s1" data-set="clinicName" value="${s.clinicName}"></div><div class="field wide2"><label for="s2">Address / phone</label><input id="s2" data-set="clinicInfo" value="${s.clinicInfo}"></div>${pic('logo', 'Logo')}${pic('signature', 'Signature and stamp (printed on final reports only)')}</div></section>
    <section class="card"><h2>Doctors</h2><div class="grid"><div class="field"><label for="s3">Reporting ophthalmologists (one per line)</label><textarea id="s3" rows="8" data-list="clinicians">${s.clinicians.join('\n')}</textarea></div><div class="field"><label for="s4">Referring physicians (one per line)</label><textarea id="s4" rows="8" data-list="referring">${s.referring.join('\n')}</textarea></div></div></section>
    <section class="card"><h2>Backup</h2><p>Reports are stored only in this browser. Anyone who can use this computer account can open them. A backup file is encrypted with your password; without the password it cannot be opened by anyone.</p><div class="row"><button class="btn primary" data-act="export">Export backup</button><label class="btn filebtn">Import backup<input type="file" accept=".json" id="impFile"></label></div></section>
    <section class="card"><h2>AI writing</h2><p>${aiKey ? html`An Anthropic API key ending in <b>${aiKey.slice(-4)}</b> is in use.` : 'No API key. AI writing is off until you add one.'}</p><div class="row"><button class="btn" data-act="aiKey">${aiKey ? 'Change key' : 'Add key'}</button>${aiKey && html`<button class="btn danger" data-act="aiKeyOff">Remove key</button>`}</div></section>
    ${legacy && html`<section class="card"><h2>Copy from the old version</h2><p>The old version’s reports are still kept, unencrypted, as a safety copy. Delete them once you have checked the imported reports and made a backup.</p><button class="btn danger" data-act="delLegacy">Delete the old copy</button></section>`}`);
}
async function doExport() {
  const v = await dialog('Export backup', html`<p>Choose a password of at least 8 characters. It cannot be recovered.</p><label>Password<input type="password" name="a" minlength="8" required autocomplete="new-password"></label><label>Repeat<input type="password" name="b" required autocomplete="new-password"></label>`, 'Export');
  if (!v) return;
  if (v.a !== v.b) return toast('The passwords are different. Nothing was exported.');
  await flush();
  download(`falconsight-backup-${localDate()}.json`, await exportBackup(await store.all(), v.a));
  settings.lastBackup = new Date().toISOString(); await store.saveSettings(settings);
  toast('Backup file created. Keep it somewhere other than this device.');
  if (!cur && $('#list')) await home();
}
async function doImport(file: File) {
  const v = await dialog('Import backup', html`<label>Backup password<input type="password" name="a" required autocomplete="off"></label>`, 'Import');
  if (!v) return;
  const { reports, invalid } = await importBackup(await file.text(), v.a);
  const m = await store.merge(reports);
  toast(`${m.added} added, ${m.updated} updated, ${m.kept} already up to date${invalid ? `, ${invalid} unreadable` : ''}.`);
}

async function askKey(): Promise<boolean> {
  const v = await dialog('Anthropic API key', html`<p>Create a key at <b>platform.claude.com</b> and set a monthly spending limit there. Each text is charged to your Anthropic account.</p>
    <label>API key<input type="password" name="k" required autocomplete="off" pattern="\\s*sk-ant-\\S+\\s*" title="The key starts with sk-ant-"></label>
    <label class="ck"><input type="checkbox" name="keep" checked> Remember it on this device. Untick on a shared computer: anyone who opens this browser could use the key.</label>
    <p class="muted">The key is sent only to Anthropic. It is not included in backups.</p>`, 'Save');
  if (!v) return false;
  aiKey = v.k.trim();
  await store.saveAiKey(v.keep ? aiKey : '');
  return true;
}

// ---------------------------------------------------------------- actions
async function open(r: Report, t: Tab = 'entry') {
  if (!(await leave())) return;
  app.inert = true;
  try { all = await store.all(); } finally { app.inert = false; }
  cur = r; tab = t; category = ''; compareId = ''; dirty = false; editor(); scrollTo(0, 0); }

const actions: Record<string, (v: string, el: HTMLElement) => unknown> = {
  home, settings: async () => { if (!(await leave())) return; cur = null; settingsView(); },
  new: () => open(newReport({ clinician: settings.lastClinician })),
  dark: async () => { settings.dark = !settings.dark; document.body.classList.toggle('dark', settings.dark); await store.saveSettings(settings); },
  open: async v => { const r = await store.get(v); if (r) await open(r, r.status === 'final' ? 'report' : 'entry'); },
  del: async v => {
    const r = await store.get(v);
    if (!r || !(await confirmBox('Delete report', `Delete the ${STATUS[r.status].toLowerCase()} report of ${r.patient.name || 'an unnamed patient'} (${r.exam.date})? This cannot be undone.`, 'Delete', true))) return;
    await store.remove(v); await home();
  },
  tab: v => { tab = v as Tab; editor(); $(`#tab-${v}`)?.focus(); },
  lat: async v => {
    const r = cur!, lost = { OD: 'OS', OS: 'OD', OU: '' }[v];
    if (lost && Object.keys(r.values).some(k => new RegExp(`${lost}(_status)?$`).test(k)) && !(await confirmBox('Change eye', `The findings recorded for ${lost} will be deleted.`, 'Delete and change', true))) return;
    setLaterality(r, v as Laterality); changed(true); pane();
  },
  study: async v => {
    const r = cur!;
    if (r.studies.includes(v)) {
      const has = study(v).fields.some(f => (['OD', 'OS'] as Eye[]).some(e => r.values[typeof f.id === 'string' ? f.id : f.id[e]])) || r.images.some(i => i.study === v);
      if (has && !(await confirmBox('Remove examination', `Everything recorded for ${study(v).title} will be deleted.`, 'Delete', true))) return;
      clearStudy(r, v); r.studies = r.studies.filter(s => s !== v);
    } else r.studies.push(v);
    changed(true); pane(); $(`[data-act=study][data-v=${v}]`)?.focus();
  },
  normal: (v, el) => { const n = markRestNormal(cur!, v, el.dataset.eye as Eye); changed(true); pane(); toast(`${n} empty field(s) set to normal for ${el.dataset.eye}.`); },
  applyTpl: async () => {
    const name = $<HTMLSelectElement>('#tplSel')!.value, r = cur!;
    if (!name) return toast('Choose a template first.');
    const vals = templateValues(name, r), over = Object.keys(vals).filter(k => r.values[k] && r.values[k] !== vals[k]).length;
    if (over && !(await confirmBox('Apply template', `${over} field(s) you already filled will be replaced.`, 'Replace'))) return;
    applyTemplate(r, name); changed(true); pane(); toast('Template applied. Check every value before approving.');
  },
  confirmVals: () => { log(cur!, `confirmed values from ${cur!.unconfirmed!.source}`); delete cur!.unconfirmed; changed(); if (tab === 'report') drawReport(); },
  review: () => { const b = validate(cur!).filter(i => i.level === 'block'); if (b.length) { tab = 'report'; editor(); return toast(b[0].text); } cur!.status = 'reviewed'; log(cur!, 'reviewed'); changed(); if (tab === 'report') drawReport(); },
  approve: async () => {
    const r = cur!, iss = validate(r), blocks = iss.filter(i => i.level === 'block'), warns = iss.filter(i => i.level === 'warn');
    const list = (x: typeof iss) => html`<ul>${x.map(i => html`<li>${i.text}</li>`)}</ul>`;
    if (blocks.length) { await dialog('This report cannot be approved yet', list(blocks), ''); return; }
    if (!(await dialog('Approve and lock', html`<p>After approval the report cannot be edited. Corrections create a new version.</p>${warns.length > 0 && html`<p><b>Please check:</b></p>${list(warns)}`}<label class="ck"><input type="checkbox" required> I am ${r.exam.clinician} and I have checked this report.</label>`, 'Approve'))) return;
    if (warns.length) log(r, `approved with ${warns.length} acknowledged warning(s)`);
    approve(r); delete r.narrativeDraft; dirty = true; await flush();
    if (dirty) { r.status = 'draft'; r.audit.pop(); return editor(); } // the save failed, so it is not final
    tab = 'report'; editor(); toast('Approved and locked.');
  },
  amend: async () => {
    const next = newerVersion(cur!);
    if (next) { await open(next); return toast('This report already has a newer version.'); }
    if (await confirmBox('Correct this report', 'A new version will be created. This version stays unchanged.', 'Create new version')) { const n = amend(cur!); await open(n); changed(); }
  },
  delImg: v => { cur!.images = cur!.images.filter(i => i.id !== v); changed(); pane(); },
  copy: () => clip(plainText($('#paper .rpt-doc')!), 'Report copied.'),
  copyPrompt: () => clip(copyPrompt(cur!), 'Prompt copied, without the patient’s identity.'),
  print: () => window.print(),
  ai: async (_v, el) => {
    if (!aiKey && !(await askKey())) return;
    const r = cur!;
    (el as HTMLButtonElement).disabled = true; el.textContent = 'Writing…';
    try {
      const before = JSON.stringify(r.values), t = await requestNarrative(r, aiKey);
      if (JSON.stringify(r.values) !== before) return toast('The findings changed while the text was being written. Please try again.');
      r.narrativeDraft = t; log(r, 'narrative drafted by AI');
      if (cur === r) changed(); else await store.put(r); // the doctor may have moved to another patient
    } finally { if (cur === r && tab === 'report') pane(); }
  },
  narrOn: () => {
    const r = cur!, text = $<HTMLTextAreaElement>('#narr')!.value.trim();
    if (!text) return toast('There is no text.');
    if ($$<HTMLInputElement>('.flagOk').some(c => !c.checked)) return toast('Correct the text, or tick each marked item after checking it.');
    if (!$<HTMLInputElement>('#narrOk')!.checked) return toast('Confirm that you have read the text.');
    const n = $$('.flagOk').length;
    r.narrative = { text, source: 'ai', approvedBy: r.exam.clinician, approvedAt: new Date().toISOString() };
    delete r.narrativeDraft; log(r, `narrative approved${n ? ` with ${n} item(s) accepted by the doctor` : ''}`); changed(); pane();
  },
  narrOff: () => { cur!.narrativeDraft = cur!.narrative!.text; delete cur!.narrative; changed(); pane(); },
  aiKey: async () => { if (await askKey()) { settingsView(); toast('Key saved.'); } },
  aiKeyOff: async () => { aiKey = ''; await store.saveAiKey(''); settingsView(); toast('Key removed from this device.'); },
  export: doExport,
  picOff: async v => { settings[v as 'logo'] = ''; await store.saveSettings(settings); settingsView(); },
  delLegacy: async () => { if (await confirmBox('Delete the old copy', 'The old version’s copy will be deleted from this browser. The imported reports stay.', 'Delete', true)) { for (const k of [LEGACY_REPORTS, LEGACY_DRAFT, LEGACY_DOCTORS, LEGACY_CLINICIANS]) localStorage.removeItem(k); settingsView(); } },
};
async function clip(t: string, ok: string) {
  try { await navigator.clipboard.writeText(t); toast(ok); } catch { await dialog('Copy this text', html`<textarea rows="12" readonly>${t}</textarea>`, ''); }
}
const run = (p: unknown) => { Promise.resolve(p).catch((e: Error) => toast(e.message || 'Something went wrong.')); };

document.addEventListener('click', e => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
  if (!el) return;
  try { run(actions[el.dataset.act!](el.dataset.v ?? '', el)); } catch (x) { toast((x as Error).message); }
});

document.addEventListener('input', e => {
  const el = e.target as HTMLInputElement, d = el.dataset, r = cur;
  if (el.id === 'q') { filter.q = el.value; set($('#list')!, listRows()); return; }
  if (!r || r.status === 'final') return;
  if (el instanceof HTMLSelectElement && d.id && handleOther(el as unknown as HTMLSelectElement)) { delete r.values[d.id]; return changed(true); }
  if (d.id) { if (el.value.trim()) r.values[d.id] = el.value; else delete r.values[d.id]; changed(true); }
  else if (d.check) { const on = $$<HTMLInputElement>(`[data-check="${d.check}"]`).filter(c => c.checked).map(c => c.value).join(', '); if (on) r.values[d.check] = on; else delete r.values[d.check]; changed(true); }
  else if (d.meta) {
    const [g, k] = d.meta.split('.') as ['patient' | 'exam', string];
    (r[g] as Record<string, string>)[k] = el.value; changed(k === 'age' || k === 'gender' || k === 'va' || k === 'indication');
    if (d.meta === 'exam.clinician') { settings.lastClinician = el.value; run(store.saveSettings(settings)); }
  }
  else if (d.inc) { r.include[d.inc as 'summary'] = el.checked; changed(d.inc === 'treatment'); }
  else if (d.cap) { r.images.find(i => i.id === d.cap)!.caption = el.value; changed(); }
  else if (d.img) { r.images.find(i => i.id === d.img)!.eye = el.value as Laterality; changed(); }
  else if (el.id === 'pnote') { r.patientNote = el.value; changed(); drawPatient(); }
  else if (el.id === 'narr') { r.narrativeDraft = el.value; $<HTMLInputElement>('#narrOk')!.checked = false; changed(); drawFlags(); }
});

document.addEventListener('change', e => {
  const el = e.target as HTMLInputElement, d = el.dataset;
  if (el.id === 'fs') { filter.status = el.value; set($('#list')!, listRows()); }
  else if (el.id === 'cmp') { compareId = el.value; pane(); }
  else if (el.id === 'tplCat') { category = el.value; set($('#tplSel')!, html`<option value="">— Select —</option>${templatesFor(cur!.studies, category).map(t => html`<option>${t}</option>`)}`); set($('#tplPreview')!, ''); }
  else if (el.id === 'tplSel') { const t = TEMPLATES[el.value]; set($('#tplPreview')!, t ? html`<dl class="preview">${Object.entries(templateValues(el.value, cur!)).filter(([k]) => /Diagnosis|Impression|CMT|Layers|ttt/.test(k)).map(([k, v]) => html`<div><dt>${k.replace(/^ttt/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ')}</dt><dd>${v}</dd></div>`)}</dl>` : ''); }
  else if (d.set) { settings[d.set as 'clinicName'] = el.value; run(store.saveSettings(settings)); }
  else if (d.list) { settings[d.list as 'referring'] = [...new Set(el.value.split('\n').map(s => s.trim()).filter(Boolean))]; run(store.saveSettings(settings)); }
  else if (d.pic && el.files?.[0]) run(readLogo(el.files[0]).then(async u => { settings[d.pic as 'logo'] = u; await store.saveSettings(settings); settingsView(); }));
  else if (el.id === 'impFile' && el.files?.[0]) { const f = el.files[0]; el.value = ''; run(doImport(f)); }
  else if (d.file && el.files?.length) run(addImages([...el.files], d.file));
});

async function addImages(files: File[], studyId: string) {
  const r = cur!;
  for (const f of files) {
    const { dataUrl, dicom } = await readImage(f);
    if (dicom) {
      const words = (s: string) => new Set(s.toLowerCase().split(/\s+/).filter(Boolean));
      const a = words(dicom.patientName), b = words(r.patient.name);
      const nameOk = !a.size || !b.size || [...a].some(w => b.has(w)), idOk = !dicom.patientId || !r.patient.mrn || dicom.patientId.trim() === r.patient.mrn.trim();
      if ((!nameOk || !idOk) && !(await confirmBox('Different patient?', `The file belongs to “${dicom.patientName || '?'}” (${dicom.patientId || 'no number'}), but this report is for “${r.patient.name || '?'}” (${r.patient.mrn || 'no number'}).`, 'Add anyway', true))) continue;
      if (dicom.date && r.exam.date && dicom.date !== r.exam.date) toast(`Note: the file is dated ${dicom.date}.`);
      if (dicom.eye && r.exam.laterality !== 'OU' && dicom.eye !== r.exam.laterality && !(await confirmBox('Different eye?', `The file is for ${dicom.eye}, but this report is for ${r.exam.laterality}.`, 'Add anyway', true))) continue;
    }
    r.images.push({ id: newId(), study: studyId, dataUrl, caption: '', eye: dicom?.eye || r.exam.laterality });
  }
  if (cur === r) { changed(); pane(); } else await store.put(r);
}

document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void flush(); }
  const t = (e.target as HTMLElement).closest('[role=tab]');
  if (t && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { const i = TABS.findIndex(x => x[0] === tab); actions.tab(TABS[(i + (e.key === 'ArrowRight' ? 1 : 3)) % 4][0], t as HTMLElement); }
});

// Printing always uses the report itself, whatever is on the screen.
const title = document.title;
addEventListener('beforeprint', () => { if (cur) { set($('#printArea')!, tab === 'patient' ? patientHtml(cur, settings) : reportHtml(cur, settings)); document.title = cur.number; } });
addEventListener('afterprint', () => { set($('#printArea')!, ''); document.title = title; });

async function start() {
  $('#version')!.textContent = `v${__APP_VERSION__}`;
  try { store = await Store.open(); } catch {
    set(app, html`<div class="banner warn">This browser does not allow the app to store data, so reports would be lost. Open the app in Chrome, Edge, Firefox or Safari, outside private mode.</div>`); return;
  }
  const m = await store.migrate(localStorage);
  settings = await store.settings();
  aiKey = await store.aiKey();
  document.body.classList.toggle('dark', settings.dark);
  await home();
  if (m?.imported) await dialog('Reports from the old version', html`<p>${m.imported} report(s) were imported${m.skipped > 0 && ` and ${m.skipped} could not be read`}. The old version saved untouched fields as “normal” and did not save some fields, so check each one before you approve it.</p>`, '');
  if (m?.hadKey) await dialog('API key removed', html`<p>The old version kept your Anthropic API key in this browser and could send it through a third-party proxy. It was removed from here. If you used “AI Report”, delete that key in your Anthropic account, create a new one and add it in Settings.</p>`, '');
  void navigator.storage?.persist?.();
  if (location.protocol === 'https:') navigator.serviceWorker?.register('./sw.js').catch(() => undefined);
}
void start();
