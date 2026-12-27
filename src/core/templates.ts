import raw from '../data/templates.json';
import type { Report } from './report';
import { eyesOf } from './schema';

type EyeText = Record<string, string>;
export interface Template {
  category: string;
  ffa?: Partial<Record<'OD' | 'OS', EyeText>>;
  oct?: Partial<Record<'OD' | 'OS', EyeText>>;
  wfocta?: Partial<Record<'OD' | 'OS', EyeText>>;
  impression_ffa?: Partial<Record<'OD' | 'OS', string>>;
  ttt?: { primary?: string; follow_up?: string };
}
export const TEMPLATES = raw as unknown as Record<string, Template>;

const MAP: Record<'ffa' | 'oct' | 'wfocta', Record<string, string>> = {
  ffa: {
    color: 'ffaColor', ffa: 'ffaImpression', circulation: 'circulationTime', perfusion: 'perfusionStatus',
    leakage: 'leakage', hyperfluorescence: 'hyperfluorescence', hypofluorescence: 'hypofluorescence',
    late_phase: 'ffaLatePhase', diagnosis: 'ffaDiagnosisSelect', severity: 'ffaSeverity',
  },
  oct: {
    vmi: 'octVMI', fovea: 'octFovea', layers: 'octLayers', photoreceptors: 'octPhoto', rpe: 'octRPE',
    cmt: 'octCMT', choroid: 'octChoroid', impression: 'octFinalDiagnosis',
  },
  wfocta: { scp: 'octaSCP', dcp: 'octaDCP', outer: 'octaOuter', faz: 'octaFAZ_status', impression: 'octaImpression' },
};
const idFor = (key: string, eye: string) => (key === 'octaFAZ_status' ? `octaFAZ_${eye}_status` : `${key}_${eye}`);

export function templatesFor(studies: string[], category = ''): string[] {
  return Object.entries(TEMPLATES)
    .filter(([, t]) => (!category || t.category === category) && (['ffa', 'oct', 'wfocta'] as const).some(s => t[s] && studies.includes(s)))
    .map(([n]) => n)
    .sort((a, b) => a.localeCompare(b));
}

/** The exact values a template writes. Text is copied word for word: nothing is matched
 *  to the nearest list option, because a near match can turn a finding into "normal". */
export function templateValues(name: string, r: Pick<Report, 'studies' | 'exam'>): Record<string, string> {
  const t = TEMPLATES[name];
  if (!t) throw new Error(`Unknown template: ${name}`);
  const out: Record<string, string> = {};
  for (const s of ['ffa', 'oct', 'wfocta'] as const) {
    if (!r.studies.includes(s)) continue;
    for (const eye of eyesOf(r.exam.laterality)) {
      const src = t[s]?.[eye];
      if (!src) continue;
      for (const [k, key] of Object.entries(MAP[s])) if (src[k]) out[idFor(key, eye)] = src[k];
      if (s === 'ffa' && t.impression_ffa?.[eye]) {
        const id = idFor('ffaImpression', eye);
        out[id] = [out[id], t.impression_ffa[eye]].filter(Boolean).join(' ');
      }
    }
  }
  if (t.ttt?.primary) out.tttPrimary = t.ttt.primary;
  if (t.ttt?.follow_up) out.tttFollowUp = t.ttt.follow_up;
  return out;
}

export function applyTemplate(r: Report, name: string) {
  Object.assign(r.values, templateValues(name, r));
  r.unconfirmed = { source: `template "${name}"` };
}
