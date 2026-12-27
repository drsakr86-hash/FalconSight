import { type Report, studyRows } from './report';
import { type Eye, eyesOf, fieldId, isShared, study } from './schema';
import { isNormal } from './severity';

export interface Issue { level: 'block' | 'warn'; text: string }

export const num = (s: string | undefined): number | null => {
  const m = (s ?? '').replace(/−/g, '-').match(/[-+]?\d+(\.\d+)?/);
  return m ? Number(m[0]) : null;
};

/** "Normal reflex, vessels and disc" is a normal finding in the doctor's own words. */
const allNormal = (t: string) => t.split(/\.\s+/).filter(Boolean).every(x => /^normal\b/i.test(x));

/** Plausibility limits. They catch typing errors; they are not diagnostic thresholds. */
const RANGE: [key: string, label: string, min: number, max: number][] = [
  ['octCMT', 'CMT', 80, 1200], ['pentaK1', 'K1', 25, 80], ['pentaK2', 'K2', 25, 80], ['pentaKmax', 'Kmax', 25, 100],
  ['pentaPachy', 'Thinnest pachymetry', 200, 800], ['pentaACD', 'ACD', 1, 6], ['vfMD', 'MD', -36, 5], ['vfPSD', 'PSD', 0, 20],
  ['vfVFI', 'VFI', 0, 100], ['octdiscRNFL', 'Average RNFL', 20, 200], ['octdiscCDR', 'Cup/disc ratio', 0, 1],
  ['usbAxialLength', 'Axial length', 14, 40], ['octaFAZ', 'FAZ area', 0, 5],
];

export function validate(r: Report): Issue[] {
  const out: Issue[] = [];
  const block = (text: string) => out.push({ level: 'block', text });
  const warn = (text: string) => out.push({ level: 'warn', text });
  const v = (key: string, eye: Eye) => (r.values[`${key}_${eye}`] ?? '').trim();
  const eyes = eyesOf(r.exam.laterality);

  if (!r.patient.name.trim()) block('Patient name is empty.');
  if (!r.exam.date) block('Examination date is empty.');
  if (!r.exam.clinician) block('Reporting ophthalmologist is not selected.');
  if (!r.studies.length) block('No examination is selected.');
  if (r.unconfirmed) block(`Values filled from ${r.unconfirmed.source} have not been confirmed.`);
  const age = num(r.patient.age);
  if (r.patient.age && (age === null || age < 0 || age > 120)) warn(`Age "${r.patient.age}" looks wrong.`);

  for (const s of r.studies) {
    const st = study(s);
    const rows = studyRows(r, s);
    for (const eye of eyes) {
      if (!rows.some(x => x[eye])) { block(`${st.label}: nothing recorded for ${eye}.`); continue; }
      const missing = st.fields.filter(f => !isShared(f) && f.normal && !f.manualNormal && !r.values[fieldId(f, eye)]);
      if (missing.length) warn(`${st.label} ${eye}: ${missing.length} finding(s) not recorded (${missing.slice(0, 3).map(f => f.label).join(', ')}${missing.length > 3 ? '…' : ''}).`);
    }
  }

  for (const eye of eyes) {
    for (const [key, label, min, max] of RANGE) {
      const raw = v(key, eye);
      if (!raw) continue;
      const n = num(raw);
      if (n === null || n < min || n > max) warn(`${label} ${eye} is "${raw}" — expected ${min} to ${max}. Please check.`);
    }
    const k1 = num(v('pentaK1', eye)), k2 = num(v('pentaK2', eye)), km = num(v('pentaKmax', eye));
    if (k1 !== null && k2 !== null && k1 > k2) warn(`K1 ${eye} is higher than K2 — are they swapped?`);
    if (k2 !== null && km !== null && km < k2) warn(`Kmax ${eye} is lower than K2.`);

    const diag = v('ffaDiagnosisSelect', eye);
    const normalOf = (sid: string, key: string) => {
      const f = study(sid).fields.find(x => x.key === key)!;
      return isNormal(f, v(key, eye));
    };
    if (r.studies.includes('ffa')) {
      const abnormal = study('ffa').fields.filter(f => f.normal && !f.role && v(f.key, eye) && !isNormal(f, v(f.key, eye)) && !allNormal(v(f.key, eye)));
      if (/^normal/i.test(diag) && abnormal.length) warn(`FFA ${eye}: diagnosis is normal but ${abnormal[0].label} is "${v(abnormal[0].key, eye)}".`);
      if (/^normal/i.test(diag) && v('ffaSeverity', eye)) warn(`FFA ${eye}: a severity is set on a normal study.`);
      if (!diag) warn(`FFA ${eye}: no diagnosis selected.`);
      if (/\b(DME|macular edema|macular oedema)\b/i.test(diag) && r.studies.includes('oct') && normalOf('oct', 'octLayers')) warn(`${eye}: FFA diagnosis is macular oedema but OCT layers are normal.`);
      if (/\bPDR\b|proliferative/i.test(diag) && !/non-?proliferative|NPDR/i.test(diag) && normalOf('ffa', 'ffaNVE') && normalOf('ffa', 'ffaDisc')) warn(`${eye}: diagnosis is PDR but no neovascularisation is recorded.`);
    }
    if (r.studies.includes('wfocta') && normalOf('wfocta', 'octaOuter') && /^active/i.test(v('octaCNV_activity', eye))) warn(`WF-OCTA ${eye}: CNV is marked active but the outer retina slab is normal.`);
    const md = num(v('vfMD', eye)), sev = v('vfSeverity', eye);
    if (md !== null && sev) {
      const expected = md > -6 ? /^mild/i : md >= -12 ? /^moderate/i : /^(severe|end)/i;
      if (!expected.test(sev)) warn(`Visual field ${eye}: MD ${md} dB does not match severity "${sev}".`);
    }
    const bad = num(v('pentaBADvalue', eye)), belin = v('pentaBelin', eye);
    if (bad !== null && belin) {
      const expected = bad < 1.6 ? /^normal/i : bad <= 2.6 ? /^suspicious/i : /^abnormal/i;
      if (!expected.test(belin)) warn(`Pentacam ${eye}: BAD-D ${bad} does not match "${belin}".`);
    }
  }
  const anti = /anti-?vegf/i.test(r.values.tttPrimary ?? '');
  if (r.include.treatment && r.values.tttAntiVEGF && !anti) warn('An anti-VEGF agent is selected but the primary treatment is not anti-VEGF.');
  return out;
}
