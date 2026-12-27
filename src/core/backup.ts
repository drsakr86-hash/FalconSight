import type { Report } from './report';
import { isStudy } from './schema';

const FORMAT = 'falconsight-backup';
const ITER = 600_000;
const b64 = (u: Uint8Array) => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

async function derive(password: string, salt: Uint8Array, iterations: number) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function exportBackup(reports: Report[], password: string): Promise<string> {
  if (password.length < 8) throw new Error('Use a password of at least 8 characters.');
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await derive(password, salt, ITER);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(reports)));
  return JSON.stringify({ format: FORMAT, version: 1, created: new Date().toISOString(), iterations: ITER, salt: b64(salt), iv: b64(iv), data: b64(new Uint8Array(data)) });
}

/** A backup file can come from anywhere, so its shape is checked before it is stored. */
export function isReport(x: unknown): x is Report {
  const r = x as Report;
  const str = (...a: unknown[]) => a.every(v => typeof v === 'string');
  return !!r && typeof r === 'object' && str(r.id, r.number, r.createdAt, r.updatedAt, r.patientNote) && typeof r.version === 'number'
    && ['draft', 'reviewed', 'final'].includes(r.status)
    && !!r.patient && str(r.patient.name, r.patient.mrn, r.patient.age, r.patient.gender)
    && !!r.exam && str(r.exam.date, r.exam.referring, r.exam.clinician, r.exam.indication, r.exam.va) && ['OD', 'OS', 'OU'].includes(r.exam.laterality)
    && Array.isArray(r.studies) && r.studies.every(s => typeof s === 'string' && isStudy(s))
    && !!r.values && typeof r.values === 'object' && str(...Object.values(r.values))
    && Array.isArray(r.images) && r.images.every(i => str(i.id, i.study, i.caption, i.dataUrl) && ['OD', 'OS', 'OU'].includes(i.eye) && /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(i.dataUrl))
    && !!r.include && Array.isArray(r.audit) && r.audit.every(a => str(a.at, a.action, a.by))
    && (!r.narrative || str(r.narrative.text, r.narrative.approvedBy, r.narrative.approvedAt))
    && (r.narrativeDraft === undefined || str(r.narrativeDraft))
    && (!r.unconfirmed || str(r.unconfirmed.source));
}

export async function importBackup(text: string, password: string): Promise<{ reports: Report[]; invalid: number }> {
  let f: { format?: string; iterations?: number; salt?: string; iv?: string; data?: string };
  try { f = JSON.parse(text); } catch { throw new Error('This file is not a FalconSight backup.'); }
  if (f?.format !== FORMAT || !f.salt || !f.iv || !f.data || !f.iterations || f.iterations > 5_000_000) throw new Error('This file is not a FalconSight backup.');
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(f.iv) }, await derive(password, unb64(f.salt), f.iterations), unb64(f.data));
  } catch { throw new Error('Wrong password, or the file is damaged.'); }
  const all: unknown = JSON.parse(new TextDecoder().decode(plain));
  if (!Array.isArray(all)) throw new Error('This file is not a FalconSight backup.');
  const reports = all.filter(isReport);
  return { reports, invalid: all.length - reports.length };
}
