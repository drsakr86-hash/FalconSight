import { type Report, studyRows } from './report';
import { num } from './validate';

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/** Same patient: by file number when both have one, otherwise by exact name. */
export function samePatient(a: Report, b: Report): boolean {
  if (a.patient.mrn.trim() && b.patient.mrn.trim()) return norm(a.patient.mrn) === norm(b.patient.mrn);
  return !!a.patient.name.trim() && norm(a.patient.name) === norm(b.patient.name);
}

/** Earlier visits, newest first, showing only the latest version of each report. */
export function previousVisits(all: Report[], r: Report): Report[] {
  const replaced = new Set(all.map(x => x.amends).filter(Boolean));
  return all.filter(x => x.id !== r.id && x.number !== r.number && !replaced.has(x.id) && samePatient(x, r) && x.exam.date <= r.exam.date)
    .sort((a, b) => b.exam.date.localeCompare(a.exam.date));
}

export interface Change { study: string; label: string; eye: string; before: string; after: string; delta?: number; unit?: string }

export function compareVisits(before: Report, after: Report): Change[] {
  const out: Change[] = [];
  for (const s of after.studies.filter(x => before.studies.includes(x))) {
    const old = new Map(studyRows(before, s).map(r => [r.field.key, r]));
    for (const row of studyRows(after, s)) {
      if (row.field.role === 'impression') continue;
      const o = old.get(row.field.key);
      for (const eye of ['OD', 'OS'] as const) {
        const a = row[eye], b = o?.[eye];
        if (!a || !b || a === b) continue;
        const c: Change = { study: s, label: row.label, eye, before: b, after: a };
        const x = num(b), y = num(a);
        if (row.field.unit && x !== null && y !== null) { c.delta = Math.round((y - x) * 100) / 100; c.unit = row.field.unit; }
        out.push(c);
      }
    }
  }
  return out;
}
