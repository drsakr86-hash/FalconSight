import type { Report } from '../core/report';
import { STUDIES } from '../core/schema';
import { findingsText } from './prompt';

export interface Flag { kind: 'number' | 'eye' | 'study' | 'finding'; text: string }

/** Findings worth checking, each with the spellings used in this field. */
const CONCEPTS: [string, RegExp][] = [
  ['haemorrhage', /ha?emorrhag/i], ['microaneurysms', /micro-?aneurysm/i], ['exudates', /exudates?\b/i],
  ['cotton-wool spots', /cotton[- ]wool/i], ['neovascularisation', /neovascular|\bNV[DE]\b|\bM?CNV\b|\bMNV\b/i],
  ['IRMA', /\bIRMA\b|intraretinal microvascular/i], ['venous beading', /venous beading/i],
  ['macular oedema', /macular o?edema|\bC[MS]?ME\b|\bDME\b/i], ['intraretinal fluid', /intra-?retinal (fluid|cyst)|\bIRF\b|cystoid/i],
  ['subretinal fluid', /sub-?retinal fluid|\bSRF\b|neurosensory detachment|serous detachment/i],
  ['drusen', /drusen/i], ['pigment epithelial detachment', /\bPEDs?\b|pigment epithelial detachment/i],
  ['geographic atrophy', /geographic atrophy/i], ['epiretinal membrane', /epiretinal membrane|\bERM\b/i],
  ['macular hole', /macular (hole|defect)|\b[FL]T?MH\b/i], ['vitreomacular traction', /vitreomacular traction|\bVMT\b/i],
  ['retinal detachment', /(retinal|rhegmatogenous|tractional) (detachment|RD)\b|\bT?RD\b/i], ['retinal tear', /retinal (tear|break|hole)/i],
  ['ischaemia', /isch(a)?emi|non-?perfusion|capillary (dropout|non)/i], ['leakage', /leak/i], ['staining', /staining/i],
  ['DRIL', /\bDRIL\b|disorgani[sz]ed inner/i], ['ellipsoid zone change', /ellipsoid|\bEZ\b|photoreceptor/i],
  ['vitreous haemorrhage', /vitreous ha?emorrhag/i], ['disc oedema', /disc (o?edema|swelling|elevation)|papill?o?edema/i],
  ['optic atrophy', /(disc|optic) (pallor|atrophy)/i], ['glaucoma', /glaucom/i], ['keratoconus', /keratocon|ectasia/i],
  ['vasculitis', /vasculitis|periphlebitis/i], ['vein occlusion', /vein occlusion|\b[BC]RVO\b/i], ['artery occlusion', /artery occlusion|\b[BC]RAO\b/i],
  ['diabetic retinopathy', /diabetic retinopathy|\bN?PDR\b/i], ['macular degeneration', /macular degeneration|\bAMD\b/i],
  ['melanoma or mass', /melanoma|\bmass\b|tumou?r/i], ['posterior vitreous detachment', /posterior vitreous detachment|\bPVD\b/i],
  ['cataract', /cataract/i], ['laser scars', /laser (scar|mark)|\bPRP\b|photocoagulation/i], ['anti-VEGF', /anti-?vegf|ranibizumab|bevacizumab|aflibercept|faricimab|brolucizumab/i],
  ['steroid', /steroid|dexamethasone/i], ['surgery', /vitrectomy|\bPPV\b|surgery|surgical/i],
];
const STUDY_WORDS: Record<string, RegExp> = {
  ffa: /fluorescein|\bFFA\b/i, wfocta: /\bOCT-?A\b|OCT angiography/i, optos: /\boptos\b|ultra-?wide/i, pentacam: /pentacam|topograph|pachymetr/i,
  vf: /visual field|perimetr/i, octdisc: /\bRNFL\b/i, usbscan: /b-?scan|ultrasonograph/i, ubm: /\bUBM\b|biomicroscopy \(UBM/i,
  oct: /\bOCT\b(?!-?A\b)(?! angiography)|optical coherence tomography(?! angio)/i, cfp: /fundus photograph/i,
};

const numbers = (s: string) => (s.replace(/−/g, '-').match(/\d+(?:\.\d+)?/g) ?? []).map(Number);

/** Compare a narrative with what the doctor recorded. It finds additions, not every
 *  possible mistake, so the doctor's own reading is still required. */
export function verifyNarrative(text: string, r: Report): Flag[] {
  const source = findingsText(r);
  const flags: Flag[] = [];
  const known = new Set(numbers(source));
  for (const n of new Set(numbers(text))) if (!known.has(n)) flags.push({ kind: 'number', text: `"${n}" is not in the recorded findings.` });

  const other = r.exam.laterality === 'OD' ? /\bOS\b|\bleft eye\b|\bOU\b|\bboth eyes\b|\bbilateral/i : r.exam.laterality === 'OS' ? /\bOD\b|\bright eye\b|\bOU\b|\bboth eyes\b|\bbilateral/i : null;
  const eye = other && text.match(other);
  if (eye) flags.push({ kind: 'eye', text: `"${eye[0]}" is mentioned, but only ${r.exam.laterality} was examined.` });

  for (const s of STUDIES) {
    const re = STUDY_WORDS[s.id];
    if (re && !r.studies.includes(s.id) && re.test(text) && !re.test(source)) flags.push({ kind: 'study', text: `${s.label} is mentioned but was not performed.` });
  }
  // The input is compared without field labels: "Macular Leakage / CME: None" records no leakage.
  const values = source.split('\n').map(l => { const i = l.indexOf(': '); return i < 0 ? '' : l; });
  for (const [name, re] of CONCEPTS) {
    if (!re.test(text)) continue;
    const lines = values.filter(l => re.test(l));
    if (!lines.length) { flags.push({ kind: 'finding', text: `"${name}" is mentioned but was not recorded.` }); continue; }
    const recordedPresent = lines.some(l => re.test(l.slice(l.indexOf(': ') + 2)) && !negated(l.slice(l.indexOf(': ') + 2), re));
    const onlyLabel = !lines.some(l => re.test(l.slice(l.indexOf(': ') + 2)));
    const absentByLabel = onlyLabel && lines.every(l => /: (none|absent|normal|no |clear|n\/a|homogeneous)/i.test(l));
    const claimsPresent = sentences(text).some(x => re.test(x) && !negated(x, re));
    if (claimsPresent && !recordedPresent && (absentByLabel || !onlyLabel)) flags.push({ kind: 'finding', text: `"${name}" is described as present but was recorded as absent.` });
  }
  return flags;
}

const sentences = (t: string) => t.split(/(?<=[.;\n])\s+/);
function negated(s: string, re: RegExp): boolean {
  const i = s.search(re);
  return /\b(no|not|without|absent|absence of|negative for|free of|nor|intact|preserved|normal)\b[^.;]*$/i.test(s.slice(0, i))
    || /^[^.;,]{0,40}\b(is|was|are|were)?\s*(absent|not (seen|detected|present|identified)|intact|preserved|normal)\b/i.test(s.slice(i));
}
