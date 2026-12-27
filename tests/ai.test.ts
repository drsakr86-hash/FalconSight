import { describe, expect, it } from 'vitest';
import { formatNarrative } from '../src/ai/client';
import { deidentify, findingsText } from '../src/ai/prompt';
import { verifyNarrative } from '../src/ai/verify';
import { newReport } from '../src/core/report';
import { STUDIES, fieldId } from '../src/core/schema';

const make = (studies: string[], lat: 'OD' | 'OS' | 'OU', values: Record<string, string>) => {
  const r = newReport({ laterality: lat, clinician: 'Dr Secret Doctor' });
  Object.assign(r.patient, { name: 'أحمد محمود Hassan', mrn: 'MRN-55123', age: '61', gender: 'Male' });
  r.exam.referring = 'Referring Person'; r.studies = studies; r.values = values;
  return r;
};

describe('what is sent', () => {
  it('has no name, file number, doctor or date, even inside free text', () => {
    const r = make(['oct'], 'OD', { octCMT_OD: '412', octFinalDiagnosis_OD: 'Hassan returned on 12/05/2026, phone 0100 123 4567, أحمد, MRN-55123, a@b.com' });
    const t = findingsText(r);
    for (const x of ['Hassan', 'أحمد', 'محمود', '55123', 'Secret', 'Referring Person', '0100', '12/05/2026', 'a@b.com', r.number, r.exam.date]) expect(t).not.toContain(x);
    expect(t).toContain('412 µm');
  });
  it('keeps measurements', () => {
    const r = make([], 'OD', {});
    expect(deidentify('CMT 312 µm, MD -8.4 dB, 20/80, 12×12 mm', r)).toBe('CMT 312 µm, MD -8.4 dB, 20/80, 12×12 mm');
  });
  it('includes every field of every study', () => {
    for (const s of STUDIES) for (const f of s.fields) expect(findingsText(make([s.id], 'OU', { [fieldId(f, 'OS')]: 'zz-marker' })), f.key).toContain('zz-marker');
  });
});

/** Fixed cases: `ok` must pass untouched, `bad` must be caught. */
const DME = { ffaDiagnosisSelect_OD: 'Diabetic Macular Edema (DME) — diffuse', leakage_OD: 'Diffuse macular leakage', hypofluorescence_OD: 'Absent' };
const OCT = { octLayers_OD: 'Intraretinal cysts — INL layer (CME)', octCMT_OD: '412', octRPE_OD: 'Intact and regular', octVMI_OD: 'Normal — Complete PVD' };
describe('narrative check', () => {
  const r = make(['ffa', 'oct'], 'OD', { ...DME, ...OCT });
  it.each([
    'OD: FFA shows diffuse macular leakage consistent with diffuse diabetic macular oedema.',
    'OCT of the right eye shows intraretinal cysts in the INL (CME) with a central macular thickness of 412 µm. The RPE is intact.',
  ])('accepts: %s', t => expect(verifyNarrative(t, r)).toEqual([]));
  it.each([
    ['OD CMT is 512 µm.', 'number'], ['The left eye shows leakage.', 'eye'], ['Bilateral diabetic macular oedema.', 'eye'],
    ['Visual field testing of OD was full.', 'study'], ['Subretinal fluid is present in OD.', 'finding'], ['There is no haemorrhage in OD.', 'finding'],
    ['An epiretinal membrane is seen in OD.', 'finding'], ['Proliferative disease with NVD in OD.', 'finding'], ['Aflibercept is recommended for OD.', 'finding'],
    ['OD drusen are noted.', 'finding'], ['OD shows capillary non-perfusion.', 'finding'],
  ])('catches: %s', (t, kind) => expect(verifyNarrative(t, r).map(f => f.kind)).toContain(kind));
  it('catches a finding reversed from absent to present', () => {
    const n = make(['ffa'], 'OD', { leakage_OD: 'None' });
    expect(verifyNarrative('OD shows marked macular leakage.', n).map(f => f.kind)).toContain('finding');
    expect(verifyNarrative('OD shows no macular leakage.', n)).toEqual([]);
  });
});

it('formats the server answer without trusting study ids', () => {
  const r = make(['oct'], 'OD', {});
  expect(formatNarrative({ sections: [{ study: 'oct', text: 'A' }, { study: 'zzz', text: 'B' }], impression: 'C', recommendations: '' }, r)).toBe('Optical Coherence Tomography\nA\n\nzzz\nB\n\nImpression\nC');
});
