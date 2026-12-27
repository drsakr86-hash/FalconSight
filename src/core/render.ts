import { type Raw, html, raw } from './html';
import { NOT_RECORDED, type Report, type Row, studyRows } from './report';
import { type Eye, TREATMENT, eyesOf, lateralityText, study } from './schema';
import { severity } from './severity';
import type { Settings } from './store';

const EYE = { OD: 'OD — Right Eye', OS: 'OS — Left Eye' };
const longDate = (d: string) => {
  const m = d.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : 'Date not set';
};
const stamp = (d: string) => new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

function cell(row: Row, eye: Eye): Raw {
  const v = row[eye];
  if (!v) return html`<td class="rpt-val rpt-missing">${NOT_RECORDED}</td>`;
  const sev = severity(row.field, v);
  return html`<td class="rpt-val">${sev === 'none' ? v : html`<span class="rpt-status status-${sev}">${v}</span>`}</td>`;
}

export function reportHtml(r: Report, st: Pick<Settings, 'clinicName' | 'clinicInfo' | 'logo' | 'signature'>): string {
  const eyes = eyesOf(r.exam.laterality);
  let n = 0;
  const section = (title: string, body: unknown) => html`<section class="rpt-section">
    <h3 class="rpt-section-header"><span class="rpt-section-num">${++n}</span>${title}</h3>${body}</section>`;

  const studies = r.studies.map(id => {
    const s = study(id);
    const rows = studyRows(r, id);
    const shared = rows.filter(x => x.shared);
    const table = rows.filter(x => !x.shared && !x.field.role);
    const boxes = rows.filter(x => x.field.role);
    const images = r.images.filter(i => i.study === id && (i.eye === 'OU' || r.exam.laterality === 'OU' || i.eye === r.exam.laterality));
    return section(s.title, html`
      ${shared.length > 0 && html`<p class="rpt-shared">${shared.map((x, i) => html`${i > 0 && ' · '}<b>${x.label}:</b> ${x.shared}`)}</p>`}
      ${table.length > 0 && html`<table class="rpt-table"><thead><tr><th scope="col">Finding</th>${eyes.map(e => html`<th scope="col" class="th-${e}">${EYE[e]}</th>`)}</tr></thead>
        <tbody>${table.map(x => html`<tr><th scope="row" class="rpt-param">${x.label}</th>${eyes.map(e => cell(x, e))}</tr>`)}</tbody></table>`}
      ${rows.length === 0 && html`<p class="rpt-missing">${NOT_RECORDED}</p>`}
      ${boxes.length > 0 && html`<div class="rpt-boxes n${eyes.length}">${eyes.map(e => {
        const mine = boxes.filter(b => b[e]);
        return html`<div class="rpt-diagnosis-box box-${e}"><div class="rpt-diagnosis-header">${EYE[e]}</div><div class="rpt-diagnosis-body">
          ${mine.length ? mine.map(b => html`<p>${b.field.role === 'diagnosis' ? html`<strong>${b[e]}</strong>` : b[e]}</p>`) : html`<p class="rpt-missing">No impression recorded</p>`}</div></div>`;
      })}</div>`}
      ${images.length > 0 && html`<div class="rpt-images">${images.map(i => html`<figure><img src="${i.dataUrl}" alt="${i.caption || s.label}"><figcaption>${i.eye}${i.caption && ` — ${i.caption}`}</figcaption></figure>`)}</div>`}`);
  });

  const plan = [...TREATMENT.map(f => [f.label.replace(' (if applicable)', ''), r.values[f.id as string]]), ['Clinical Notes', r.values.clinicalNotes]].filter(x => x[1]);
  const treatment = () => r.include.treatment && plan.length > 0 && section('Treatment & Management Plan',
    html`<dl class="rpt-plan">${plan.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`);

  const narrative = r.narrative && section('Narrative Report', html`<div class="rpt-narrative">${r.narrative.text}</div>`);

  const impressions = r.studies.flatMap(id => studyRows(r, id).filter(x => x.field.role).flatMap(x => eyes.filter(e => x[e]).map(e => ({ s: study(id).label, e, t: x[e]!, d: x.field.role }))));
  const summary = r.include.summary && !r.narrative && impressions.length > 0 && section('Clinical Summary',
    html`<div class="rpt-summary">${eyes.map(e => {
      const m = impressions.filter(i => i.e === e);
      return m.length > 0 && html`<p><b>${e}:</b> ${m.map((i, k) => html`${k > 0 && ' '}${i.s !== m[k - 1]?.s && html`<b class="src">${i.s}</b> `}${i.t.replace(/[.\s]+$/, '')}.`)}</p>`;
    })}</div>`);

  const label = r.status === 'final' ? '' : r.status === 'reviewed' ? 'REVIEWED — NOT YET APPROVED' : 'DRAFT — NOT APPROVED';
  const approved = [...r.audit].reverse().find(a => a.action === 'approved');

  return html`<article class="rpt-doc" lang="en" dir="ltr">
  ${label && html`<div class="rpt-draft">${label}</div>`}
  <header class="rpt-letterhead">
    <div class="rpt-logo-area">${st.logo ? html`<img class="rpt-logo" src="${st.logo}" alt="">` : html`<div class="rpt-logo-circle" aria-hidden="true">🦅</div>`}
      <div><div class="rpt-clinic-name">${st.clinicName}</div><div class="rpt-clinic-sub">${st.clinicInfo || 'Ophthalmic Investigation Report'}</div></div></div>
    <div class="rpt-meta-right"><div class="rpt-report-no">${r.number}${r.version > 1 && ` · v${r.version}`}</div>
      <div class="rpt-date">${approved && r.status === 'final' ? `Approved ${stamp(approved.at)}` : `Last edited ${stamp(r.updatedAt)}`}</div><div class="rpt-conf">Confidential medical document</div></div>
  </header>
  ${r.version > 1 && html`<p class="rpt-amend">Amended report. It replaces version ${r.version - 1}.</p>`}
  <dl class="rpt-patient">
    <div class="wide"><dt>Patient</dt><dd dir="auto">${r.patient.name || '—'}</dd></div>
    ${r.patient.mrn && html`<div><dt>File No.</dt><dd>${r.patient.mrn}</dd></div>`}
    <div><dt>Age / Sex</dt><dd>${r.patient.age || '—'} / ${r.patient.gender || '—'}</dd></div>
    <div><dt>Exam date</dt><dd>${longDate(r.exam.date)}</dd></div>
    <div><dt>Eye</dt><dd>${lateralityText(r.exam.laterality)}</dd></div>
    <div><dt>Visual acuity (BCVA)</dt><dd>${r.exam.va || NOT_RECORDED}</dd></div>
    <div class="wide"><dt>Indication</dt><dd>${r.exam.indication || NOT_RECORDED}</dd></div>
  </dl>
  ${studies}${narrative}${summary}${treatment()}
  <p class="rpt-disclaimer">Findings should be correlated with direct clinical examination.</p>
  <footer class="rpt-signature">
    <div>${r.exam.referring && html`<span class="lbl">Referred by</span><br>Dr. ${r.exam.referring}`}</div>
    <div class="rpt-sig-right">${r.status === 'final' && st.signature && html`<img class="rpt-sig-img" src="${st.signature}" alt="Signature">`}
      <div class="rpt-sig-line"></div><strong>${r.exam.clinician || '—'}</strong><br><span class="lbl">Reporting ophthalmologist — signature & stamp</span></div>
  </footer>
</article>`.toString();
}

export const plainText = (el: HTMLElement) => el.innerText.replace(/\n{3,}/g, '\n\n').trim();
export { raw };
