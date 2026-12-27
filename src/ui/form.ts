import { type Raw, html } from '../core/html';
import type { Report } from '../core/report';
import { type Eye, type Field, LISTS, STUDIES, TREATMENT, eyesOf, fieldId, isShared, study } from '../core/schema';
import type { Settings } from '../core/store';
import { TEMPLATES, templatesFor } from '../core/templates';

const OTHER = '__other__';

export function control(f: Field, id: string, value: string, label: string): Raw {
  const dom = `f-${id}`;
  // The examples are written for the right eye.
  const hint = (f.placeholder ?? '').replace(/\bOD\b/g, /_OS(_|$)/.test(id) ? 'OS' : 'OD');
  if (f.type === 'checks') {
    const on = value.split(', ').filter(Boolean);
    return html`<fieldset class="field checks"><legend>${label}</legend>${f.options!.map(o => html`<label><input type="checkbox" data-check="${id}" value="${o}" ${on.includes(o) && 'checked'}> ${o}</label>`)}</fieldset>`;
  }
  const body = f.type === 'select'
    ? html`<select id="${dom}" data-id="${id}"><option value="">— Not recorded —</option>${value && !f.options!.includes(value) && html`<option selected>${value}</option>`}
        ${f.options!.map(o => html`<option ${o === value && 'selected'}>${o}</option>`)}<option value="${OTHER}">Other — type it…</option></select>`
    : f.type === 'area'
      ? html`<textarea id="${dom}" data-id="${id}" rows="3" placeholder="${hint}">${value}</textarea>`
      : html`<input id="${dom}" data-id="${id}" type="text" autocomplete="off" value="${value}" placeholder="${hint}">`;
  return html`<div class="field ${f.type === 'area' && 'wide'}"><label for="${dom}">${label}${f.unit && ` (${f.unit})`}</label>${body}</div>`;
}

/** "Other" turns the list into a text box with the same id. */
export function handleOther(el: HTMLSelectElement): boolean {
  if (el.value !== OTHER) return false;
  const i = document.createElement('input');
  i.type = 'text'; i.id = el.id; i.dataset.id = el.dataset.id; i.placeholder = 'Type the finding';
  el.replaceWith(i); i.focus();
  return true;
}

const options = (list: readonly string[], value: string, empty: string) => html`<option value="">${empty}</option>${value && !list.includes(value) && html`<option selected>${value}</option>`}${list.map(o => html`<option ${o === value && 'selected'}>${o}</option>`)}`;

function patientCard(r: Report, st: Settings): Raw {
  const p = r.patient, e = r.exam;
  const inp = (path: string, label: string, value: string, extra: Raw | '' = '') => html`<div class="field"><label for="m-${path}">${label}</label><input id="m-${path}" data-meta="${path}" autocomplete="off" value="${value}" ${extra}></div>`;
  const sel = (path: string, label: string, list: readonly string[], value: string) => html`<div class="field"><label for="m-${path}">${label}</label><select id="m-${path}" data-meta="${path}">${options(list, value, '— Select —')}</select></div>`;
  return html`<section class="card"><h2>👤 Patient</h2><div class="grid">
    <div class="field wide2"><label for="m-patient.name">Full name</label><input id="m-patient.name" data-meta="patient.name" dir="auto" autocomplete="off" value="${p.name}"></div>
    ${inp('patient.mrn', 'File number', p.mrn)}
    ${inp('patient.age', 'Age (years)', p.age, html`inputmode="numeric"`)}
    ${sel('patient.gender', 'Sex', ['Male', 'Female'], p.gender)}
    ${inp('exam.date', 'Examination date', e.date, html`type="date"`)}
    ${sel('exam.referring', 'Referring physician', st.referring, e.referring)}
    ${sel('exam.clinician', 'Reporting ophthalmologist', st.clinicians, e.clinician)}
    ${sel('exam.indication', 'Clinical indication', LISTS.indications as string[], e.indication)}
    ${inp('exam.va', 'Visual acuity (BCVA)', e.va, html`placeholder="e.g. 20/80 OD, 20/40 OS"`)}
  </div>
  <div class="field"><span class="lbl" id="latLbl">Eye examined</span><div class="seg" role="group" aria-labelledby="latLbl">
    ${([['OD', 'Right (OD)'], ['OS', 'Left (OS)'], ['OU', 'Both (OU)']] as const).map(([v, t]) => html`<button type="button" data-act="lat" data-v="${v}" aria-pressed="${String(e.laterality === v)}">${t}</button>`)}</div></div></section>`;
}

const studyCards = (r: Report) => html`<section class="card"><h2>🔎 Examinations</h2><div class="studies">${STUDIES.map(s => html`<button type="button" class="study" data-act="study" data-v="${s.id}" aria-pressed="${String(r.studies.includes(s.id))}" title="${s.desc}"><span aria-hidden="true">${s.icon}</span> ${s.label}</button>`)}</div></section>`;

export function templateCard(r: Report, category = ''): Raw | '' {
  if (!r.studies.some(s => ['ffa', 'oct', 'wfocta'].includes(s))) return '';
  const cats = [...new Set(Object.values(TEMPLATES).map(t => t.category))].sort();
  return html`<section class="card" id="tplCard"><h2>🗂️ Disease template</h2><div class="grid">
    <div class="field"><label for="tplCat">Category</label><select id="tplCat">${options(cats, category, 'All categories')}</select></div>
    <div class="field wide2"><label for="tplSel">Template</label><select id="tplSel">${options(templatesFor(r.studies, category), '', '— Select —')}</select></div>
    <div class="field end"><button type="button" class="btn teal" data-act="applyTpl">Apply template</button></div></div><div id="tplPreview"></div></section>`;
}

function studySection(r: Report, id: string): Raw {
  const s = study(id);
  const shared = s.fields.filter(isShared), per = s.fields.filter(f => !isShared(f));
  const val = (f: Field, e: Eye) => r.values[fieldId(f, e)] ?? '';
  return html`<section class="card" id="section-${id}"><h2>${s.icon} ${s.title}</h2>
    ${shared.length > 0 && html`<div class="grid shared">${shared.map(f => control(f, f.id as string, val(f, 'OD'), f.label))}</div>`}
    <div class="eyes n${eyesOf(r.exam.laterality).length}">${eyesOf(r.exam.laterality).map(e => html`<div class="eye eye-${e}" role="group" aria-label="${s.label} ${e}">
      <div class="eye-head"><h3>${e === 'OD' ? 'OD — Right eye' : 'OS — Left eye'}</h3><button type="button" class="btn small" data-act="normal" data-v="${id}" data-eye="${e}">Rest is normal</button></div>
      <div class="grid">${per.map(f => control(f, fieldId(f, e), val(f, e), f.label))}</div></div>`)}</div>
    <div class="imgs">${r.images.filter(i => i.study === id).map(i => html`<figure><img src="${i.dataUrl}" alt="${i.caption || s.label}">
      <select data-img="${i.id}" aria-label="Eye">${['OD', 'OS', 'OU'].map(x => html`<option ${x === i.eye && 'selected'}>${x}</option>`)}</select>
      <input data-cap="${i.id}" value="${i.caption}" placeholder="Caption" aria-label="Caption"><button type="button" class="btn small" data-act="delImg" data-v="${i.id}">Remove</button></figure>`)}
      <label class="btn small filebtn">📎 Add image / DICOM<input type="file" multiple accept="image/*,.dcm,application/dicom" data-file="${id}"></label></div></section>`;
}

const treatmentCard = (r: Report) => html`<section class="card"><h2>💊 Plan</h2><div class="grid">${TREATMENT.map(f => control(f, f.id as string, r.values[f.id as string] ?? '', f.label))}
  ${control({ key: 'clinicalNotes', id: 'clinicalNotes', label: '', type: 'area' }, 'clinicalNotes', r.values.clinicalNotes ?? '', 'Additional clinical notes')}</div>
  <div class="checks"><label><input type="checkbox" data-inc="treatment" ${r.include.treatment && 'checked'}> Print the plan</label><label><input type="checkbox" data-inc="summary" ${r.include.summary && 'checked'}> Print the clinical summary</label></div></section>`;

export const entryForm = (r: Report, st: Settings, category: string): Raw => html`<fieldset class="plain" ${r.status === 'final' && 'disabled'}>
  ${patientCard(r, st)}${studyCards(r)}${templateCard(r, category)}${STUDIES.filter(s => r.studies.includes(s.id)).map(s => studySection(r, s.id))}${r.studies.length > 0 && treatmentCard(r)}</fieldset>`;
