import { type Report, log, newReport } from './report';
import { type Laterality, isStudy } from './schema';

export const LEGACY_REPORTS = 'ophthoSuite_savedReports_v2';
export const LEGACY_DRAFT = 'ophthoSuite_draft_v2';
export const LEGACY_DOCTORS = 'ophtho_doctors_v2';
export const LEGACY_CLINICIANS = 'ophtho_clinicians_v1';
export const LEGACY_KEY = 'falconsight_anthropic_key';

interface LegacyData { studies?: string[]; fields?: Record<string, string | boolean> }
interface LegacyReport { id: string; label?: string; date?: string; saved?: string; formData?: LegacyData; html?: string }

const COLOR: Record<string, string> = {
  normal: 'Normal — optic disc, macula and vasculature unremarkable', opticNeuritis: 'Optic neuritis — disc edema / inflammatory signs',
  diabetic: 'Diabetic retinopathy changes', hypertensive: 'Hypertensive retinopathy', arvo: 'Arterial / venous occlusion',
};
const SIGNS: Record<string, string> = {
  diabMicroaneurysms: 'Microaneurysms', diabHemorrhages: 'Intraretinal hemorrhages', diabExudates: 'Hard exudates',
  diabNVD: 'NVD', diabNVE: 'NVE', diabCotton: 'Cotton-wool spots',
};
const META = new Set(['patientName', 'patientAge', 'patientGender', 'examDate', 'eyeLateralityHidden', 'referringDoctorSelect',
  'reportingClinician', 'clinicalIndication', 'visualAcuity', 'colorFundusSelect', 'otherFundusText', 'toggleTreatment', 'toggleSummary']);

/** Convert a report saved by v13 or earlier. That version wrote a normal value into every
 *  field nobody touched and skipped 69 fields, so the result must be checked by a doctor. */
export function fromLegacy(l: LegacyReport): Report | null {
  const fields = l.formData?.fields;
  if (!fields) return null;
  const s = (k: string) => (typeof fields[k] === 'string' ? (fields[k] as string) : '');
  const lat = (['OD', 'OS', 'OU'].includes(s('eyeLateralityHidden')) ? s('eyeLateralityHidden') : 'OD') as Laterality;
  const r = newReport({ clinician: s('reportingClinician'), laterality: lat });
  r.id = `legacy-${l.id}`;
  r.number = l.id;
  if (l.saved) r.createdAt = r.updatedAt = l.saved;
  Object.assign(r.patient, { name: s('patientName'), age: s('patientAge'), gender: s('patientGender') });
  Object.assign(r.exam, { date: s('examDate') || l.date || r.exam.date, referring: s('referringDoctorSelect'), indication: s('clinicalIndication'), va: s('visualAcuity') });
  r.studies = (l.formData?.studies ?? []).filter(isStudy);
  r.include = { treatment: fields.toggleTreatment !== false, summary: fields.toggleSummary !== false };
  const hidden = lat === 'OD' ? /OS(_status)?$/ : lat === 'OS' ? /OD(_status)?$/ : null;
  for (const [k, v] of Object.entries(fields)) {
    if (META.has(k) || k in SIGNS || k.startsWith('ffaCustomDiagnosis') || typeof v !== 'string' || !v || hidden?.test(k)) continue;
    r.values[k] = v;
  }
  for (const eye of lat === 'OU' ? ['OD', 'OS'] : [lat]) {
    if (r.values[`ffaDiagnosisSelect_${eye}`] === 'Custom') r.values[`ffaDiagnosisSelect_${eye}`] = s(`ffaCustomDiagnosis_${eye}`);
    if (!r.studies.includes('ffa')) continue;
    const c = s('colorFundusSelect');
    const text = c === 'other' ? s('otherFundusText') : COLOR[c];
    if (text) r.values[`ffaColor_${eye}`] = text;
    if (c === 'diabetic') {
      const signs = Object.keys(SIGNS).filter(k => fields[k] === true).map(k => SIGNS[k]).join(', ');
      if (signs) r.values[`ffaDiabSigns_${eye}`] = signs;
    }
  }
  r.unconfirmed = { source: 'an older FalconSight version (untouched fields were saved as normal, and some fields were not saved)' };
  log(r, 'imported from an older version');
  return r;
}

export function readLegacy(ls: Pick<Storage, 'getItem'>): { reports: Report[]; skipped: number } {
  const reports: Report[] = [];
  let skipped = 0;
  const parse = (k: string): unknown => { try { return JSON.parse(ls.getItem(k) ?? 'null'); } catch { skipped++; return null; } };
  const saved = parse(LEGACY_REPORTS);
  if (Array.isArray(saved)) for (const l of saved as LegacyReport[]) {
    const r = l && fromLegacy(l);
    if (r) reports.push(r); else skipped++;
  }
  const draft = parse(LEGACY_DRAFT) as LegacyData | null;
  if (draft?.fields) { const r = fromLegacy({ id: 'DRAFT', formData: draft }); if (r) reports.push(r); }
  return { reports, skipped };
}
