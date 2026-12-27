import { type Report, localDate } from './report';

/** "6 weeks", "4–6 weeks" (earliest limit), "3 months" → the date the visit is due. */
export function dueDate(examDate: string, interval: string): string | null {
  const m = interval.match(/^(\d+)(?:\s*[–-]\s*\d+)?\s*(day|week|month|year)s?\b/i);
  const d = examDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m || !d) return null;
  const n = Number(m[1]), [y, mo, day] = [Number(d[1]), Number(d[2]) - 1, Number(d[3])];
  const unit = m[2].toLowerCase();
  if (unit === 'day' || unit === 'week') return localDate(new Date(y, mo, day + n * (unit === 'week' ? 7 : 1)));
  const months = mo + n * (unit === 'year' ? 12 : 1);
  const last = new Date(y, months + 1, 0).getDate(); // 31 Jan + 1 month = end of Feb
  return localDate(new Date(y, months, Math.min(day, last)));
}

export const current = (all: Report[]) => {
  const replaced = new Set(all.filter(r => r.status === 'final').map(r => r.amends).filter(Boolean));
  return all.filter(r => !replaced.has(r.id));
};
const patientKey = (r: Report) => (r.patient.mrn.trim() || r.patient.name.trim()).toLowerCase();

export interface FollowUp { report: Report; due: string; overdue: boolean }

/** Patients whose latest visit asked for a follow-up. A later visit clears the earlier one. */
export function followUps(all: Report[], today = localDate()): FollowUp[] {
  const latest = new Map<string, Report>();
  for (const r of current(all)) {
    const k = patientKey(r);
    const o = latest.get(k);
    if (k && (!o || r.exam.date > o.exam.date)) latest.set(k, r);
  }
  return [...latest.values()].flatMap(r => {
    const due = dueDate(r.exam.date, r.values.tttFollowUp ?? '');
    return due ? [{ report: r, due, overdue: due < today }] : [];
  }).sort((a, b) => a.due.localeCompare(b.due));
}

const count = (items: string[]): [string, number][] => {
  const m = new Map<string, number>();
  for (const i of items) if (i) m.set(i, (m.get(i) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
};

export function statistics(all: Report[]) {
  const rs = current(all);
  return {
    reports: rs.length,
    patients: new Set(rs.map(patientKey).filter(Boolean)).size,
    final: rs.filter(r => r.status === 'final').length,
    byMonth: count(rs.map(r => r.exam.date.slice(0, 7))).sort((a, b) => a[0].localeCompare(b[0])).slice(-12),
    byStudy: count(rs.flatMap(r => r.studies)),
    byDiagnosis: count(rs.flatMap(r => [...new Set([r.values.ffaDiagnosisSelect_OD, r.values.ffaDiagnosisSelect_OS])]).map(x => x ?? '')).slice(0, 10),
  };
}
