import { type Eye, type Field, type Laterality, STUDIES, eyesOf, fieldId, isShared, study } from './schema';

export type Status = 'draft' | 'reviewed' | 'final';
export interface AuditEntry { at: string; action: string; by: string }
export interface Attachment { id: string; eye: Laterality; study: string; caption: string; dataUrl: string }
export interface Narrative { text: string; source: 'ai' | 'manual'; approvedBy: string; approvedAt: string }

export interface Report {
  id: string;
  number: string;
  version: number;
  /** Id of the final report this one corrects. */
  amends?: string;
  status: Status;
  createdAt: string;
  updatedAt: string;
  patient: { name: string; mrn: string; age: string; gender: string };
  exam: { date: string; laterality: Laterality; referring: string; clinician: string; indication: string; va: string };
  studies: string[];
  values: Record<string, string>;
  narrative?: Narrative;
  /** Narrative text that is not approved. Editing a finding moves the approved text back here. */
  narrativeDraft?: string;
  /** Text the doctor writes for the Arabic patient summary. */
  patientNote: string;
  images: Attachment[];
  include: { treatment: boolean; summary: boolean };
  /** Values were filled automatically and the doctor has not confirmed them yet. */
  unconfirmed?: { source: string };
  audit: AuditEntry[];
}

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export function randomCode(n: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(n)), b => ALPHABET[b % 32]).join('');
}
export const newId = () => randomCode(16);

/** Local calendar date. toISOString() would give yesterday after midnight in Egypt. */
export function localDate(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function newReport(defaults: { clinician?: string; laterality?: Laterality } = {}): Report {
  const now = new Date();
  return {
    id: newId(),
    number: `FS-${localDate(now).replace(/-/g, '')}-${randomCode(5)}`,
    version: 1,
    status: 'draft',
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    patient: { name: '', mrn: '', age: '', gender: '' },
    exam: { date: localDate(now), laterality: defaults.laterality ?? 'OU', referring: '', clinician: defaults.clinician ?? '', indication: '', va: '' },
    studies: [],
    values: {},
    patientNote: '',
    images: [],
    include: { treatment: true, summary: true },
    audit: [{ at: now.toISOString(), action: 'created', by: defaults.clinician ?? '' }],
  };
}

export function log(r: Report, action: string, by = r.exam.clinician) {
  r.audit.push({ at: new Date().toISOString(), action, by });
}

/** A correction to a final report is a new version; the original is never changed. */
export function amend(r: Report): Report {
  if (r.status !== 'final') throw new Error('Only a final report can be amended');
  const c: Report = structuredClone(r);
  const now = new Date().toISOString();
  Object.assign(c, { id: newId(), version: r.version + 1, amends: r.id, status: 'draft', createdAt: now, updatedAt: now, audit: [] });
  log(c, `amendment of version ${r.version}`);
  return c;
}

/** Drop values of the eye that is not being examined, so it cannot reach the report. */
export function setLaterality(r: Report, lat: Laterality) {
  r.exam.laterality = lat;
  const keep = new Set(eyesOf(lat));
  for (const s of STUDIES) for (const f of s.fields) {
    if (isShared(f)) continue;
    for (const eye of ['OD', 'OS'] as Eye[]) if (!keep.has(eye)) delete r.values[fieldId(f, eye)];
  }
}

export const NOT_RECORDED = 'Not recorded';

/** Text as printed, with its unit when only a number was typed. */
export function display(f: Field, raw: string | undefined): string {
  const v = (raw ?? '').trim();
  return f.unit && /^[-+]?\d+(\.\d+)?$/.test(v) ? `${v} ${f.unit}` : v;
}

export interface Row { field: Field; label: string; shared?: string; OD?: string; OS?: string }

/** Everything recorded for one study and only for the examined eyes. */
export function studyRows(r: Report, studyId: string): Row[] {
  const eyes = eyesOf(r.exam.laterality);
  const rows: Row[] = [];
  for (const f of study(studyId).fields) {
    if (isShared(f)) {
      const v = display(f, r.values[f.id as string]);
      if (v) rows.push({ field: f, label: f.label, shared: v });
      continue;
    }
    const row: Row = { field: f, label: f.label };
    let any = false;
    for (const e of eyes) {
      const v = display(f, r.values[fieldId(f, e)]);
      if (v) { row[e] = v; any = true; }
    }
    if (any) rows.push(row);
  }
  return rows;
}

/** Fill only the empty fields of one eye with the normal finding. */
export function markRestNormal(r: Report, studyId: string, eye: Eye): number {
  let n = 0;
  for (const f of study(studyId).fields) {
    if (isShared(f) || !f.normal || f.manualNormal) continue;
    const id = fieldId(f, eye);
    if (!r.values[id]) { r.values[id] = f.normal; n++; }
  }
  return n;
}

/** Remove studies' leftovers when a study is unticked. */
export function clearStudy(r: Report, studyId: string) {
  for (const f of study(studyId).fields) for (const e of ['OD', 'OS'] as Eye[]) delete r.values[fieldId(f, e)];
  r.images = r.images.filter(i => i.study !== studyId);
}

/** Call after any change to the findings: approvals given before it no longer hold. */
export function findingsChanged(r: Report) {
  if (r.narrative) { r.narrativeDraft = r.narrative.text; delete r.narrative; log(r, 'narrative approval withdrawn: findings changed'); }
  if (r.status === 'reviewed') { r.status = 'draft'; log(r, 'returned to draft: findings changed'); }
}

export function approve(r: Report) {
  if (r.status === 'final') throw new Error('Already final');
  r.status = 'final';
  log(r, 'approved');
}
