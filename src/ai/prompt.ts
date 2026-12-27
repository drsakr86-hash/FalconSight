import { SYSTEM } from '../../supabase/functions/narrative/prompt.ts';
import { type Report, studyRows } from '../core/report';
import { TREATMENT, lateralityText, study } from '../core/schema';

/** Remove anything that can identify the patient from free text. Names are cut word by
 *  word because a note usually mentions only the first name. */
export function deidentify(text: string, r: Report): string {
  let t = text;
  const words = [r.patient.name, r.patient.mrn].flatMap(s => s.split(/[\s,،]+/)).filter(w => w.length > 1);
  for (const w of [...new Set(words)].sort((a, b) => b.length - a.length)) {
    t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'giu'), '[removed]');
  }
  return t
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[removed]')
    .replace(/(?<![\d٠-٩])[+]?[\d٠-٩][\d٠-٩\s-]{7,}[\d٠-٩](?![\d٠-٩])/g, '[removed]')
    .replace(/\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b|\b\d{4}-\d{2}-\d{2}\b/g, '[date]');
}

/** Every recorded finding and nothing else: no name, file number, dates or doctors. */
export function findingsText(r: Report): string {
  const age = Number(r.patient.age);
  const out = [
    `Age: ${r.patient.age ? (age >= 90 ? '90 or older' : r.patient.age) : 'not recorded'}; sex: ${r.patient.gender || 'not recorded'}`,
    `Eye examined: ${lateralityText(r.exam.laterality)}`,
    `Indication: ${r.exam.indication || 'not recorded'}`,
    `Visual acuity: ${r.exam.va || 'not recorded'}`,
  ];
  for (const s of r.studies) {
    out.push('', `## ${study(s).title} [${s}]`);
    for (const row of studyRows(r, s)) {
      if (row.shared) out.push(`${row.label}: ${row.shared}`);
      if (row.OD) out.push(`OD ${row.label}: ${row.OD}`);
      if (row.OS) out.push(`OS ${row.label}: ${row.OS}`);
    }
  }
  if (r.include.treatment) {
    const plan = [...TREATMENT.map(f => [f.label, r.values[f.id as string]]), ['Clinical notes', r.values.clinicalNotes]].filter(x => x[1]);
    if (plan.length) out.push('', '## Treatment plan', ...plan.map(([k, v]) => `${k}: ${v}`));
  }
  return deidentify(out.join('\n'), r);
}

/** For pasting into a chat when no server is configured. */
export const copyPrompt = (r: Report) =>
  `${SYSTEM}\n\nWrite plain text: a heading per examination, then "Impression", then "Recommendations".\n\nFindings:\n${findingsText(r)}`;
