import { readFileSync } from 'node:fs';
import { readDicom } from '../src/core/dicom';
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { exportBackup, importBackup, isReport } from '../src/core/backup';
import { compareVisits, previousVisits } from '../src/core/compare';
import { fromLegacy } from '../src/core/legacy';
import { patientHtml, followUpAr, planAr } from '../src/core/patient-ar';
import { reportHtml } from '../src/core/render';
import { type Report, amend, clearStudy, log, markRestNormal, newReport, setLaterality, studyRows } from '../src/core/report';
import { STUDIES, type Eye, fieldId, isShared, study } from '../src/core/schema';
import { isNormal, severity } from '../src/core/severity';
import { dueDate, followUps, statistics } from '../src/core/stats';
import { Store, defaultSettings } from '../src/core/store';
import { TEMPLATES, applyTemplate, templateValues } from '../src/core/templates';
import { validate } from '../src/core/validate';
import { esc } from '../src/core/html';

const st = defaultSettings();
const make = (studies: string[], lat: 'OD' | 'OS' | 'OU' = 'OU', values: Record<string, string> = {}): Report => {
  const r = newReport({ clinician: 'Dr Test', laterality: lat });
  r.patient.name = 'Test Person'; r.studies = studies; r.values = values;
  return r;
};
const field = (s: string, k: string) => study(s).fields.find(f => f.key === k)!;
const text = (h: string) => h.replace(/<[^>]+>/g, '|');

describe('schema', () => {
  it('gives every field a unique storage id', () => {
    const ids = STUDIES.flatMap(s => s.fields.flatMap(f => (isShared(f) ? [f.id as string] : [fieldId(f, 'OD'), fieldId(f, 'OS')])));
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('lists every normal value among its options', () => {
    for (const s of STUDIES) for (const f of s.fields) if (f.normal) expect(f.options, f.key).toContain(f.normal);
  });
});

describe('a new report', () => {
  it('claims nothing until the doctor records something', () => {
    const r = make(STUDIES.map(s => s.id));
    for (const s of STUDIES) expect(studyRows(r, s.id)).toEqual([]);
    expect(reportHtml(r, st)).not.toMatch(/status-normal/);
    expect(validate(r).filter(i => i.level === 'block').length).toBeGreaterThanOrEqual(22);
  });
});

describe('every field', () => {
  it('that is filled in is printed, for all studies and both eyes', () => {
    for (const s of STUDIES) for (const f of s.fields) for (const eye of ['OD', 'OS'] as Eye[]) {
      const r = make([s.id], 'OU', { [fieldId(f, eye)]: 'zz-marker' });
      expect(reportHtml(r, st), `${f.key} ${eye}`).toContain('zz-marker');
    }
  });
});

describe('templates', () => {
  it('print every value word for word (all templates, both eyes)', () => {
    let checked = 0;
    for (const [name, t] of Object.entries(TEMPLATES)) {
      const r = make(['ffa', 'oct', 'wfocta']);
      applyTemplate(r, name);
      const out = reportHtml(r, st);
      for (const s of ['ffa', 'oct', 'wfocta'] as const) for (const eye of ['OD', 'OS'] as Eye[])
        for (const v of Object.values(t[s]?.[eye] ?? {})) if (v) { expect(out, `${name}: ${v}`).toContain(esc(v)); checked++; }
      for (const v of [t.ttt?.primary, t.ttt?.follow_up]) if (v) { expect(out).toContain(esc(v)); checked++; }
    }
    expect(Object.keys(TEMPLATES)).toHaveLength(131);
    expect(checked).toBeGreaterThan(3500);
  });
  it('never colour an abnormal value as normal', () => {
    const wrong: string[] = [];
    for (const name of Object.keys(TEMPLATES)) {
      const r = make(['ffa', 'oct', 'wfocta']);
      const v = templateValues(name, r);
      for (const s of r.studies) for (const f of study(s).fields) for (const eye of ['OD', 'OS'] as Eye[]) {
        const x = v[fieldId(f, eye)];
        if (x && !isShared(f) && isNormal(f, x) && !/^(none|absent|normal|intact|preserved)/i.test(x)) wrong.push(`${name} ${f.key} ${x}`);
      }
    }
    expect(wrong).toEqual([]);
  });
  it('only fill the examined eye, and need confirmation', () => {
    const r = make(['ffa', 'oct'], 'OD');
    applyTemplate(r, 'Active CNV — Wet AMD');
    expect(Object.keys(r.values).filter(k => /_OS/.test(k))).toEqual([]);
    expect(r.values.hyperfluorescence_OD).toBe('Present — active leakage');
    expect(validate(r).some(i => i.level === 'block' && /confirmed/.test(i.text))).toBe(true);
  });
});

describe('severity', () => {
  it.each([
    ['oct', 'octPhoto', 'EZ absent centrally', 'finding'], ['oct', 'octPhoto', 'Photoreceptors absent — end-stage atrophy', 'severe'],
    ['oct', 'octPhoto', 'Absent', 'finding'], ['oct', 'octPhoto', 'Intact', 'normal'], ['ffa', 'leakage', 'None', 'normal'],
    ['ffa', 'hyperfluorescence', 'Absent', 'normal'], ['ffa', 'perfusionStatus', 'Severe non-perfusion', 'severe'],
    ['wfocta', 'octaSCP', 'Abnormal vessels detected', 'finding'], ['vf', 'vfGHT', 'Outside Normal Limits', 'finding'],
    ['vf', 'vfGHT', 'Abnormally High Sensitivity', 'finding'], ['pentacam', 'pentaPachyProg', 'Significantly abnormal — ectasia risk', 'severe'],
  ])('%s %s "%s" is %s', (s, k, v, want) => expect(severity(field(s, k), v)).toBe(want));
  it('marks only the normal option of each field as normal', () => {
    for (const s of STUDIES) for (const f of s.fields) if (f.normal) for (const o of f.options!) expect(isNormal(f, o), `${f.key}: ${o}`).toBe(o === f.normal);
  });
});

describe('laterality', () => {
  it('keeps the unexamined eye out of the report and the data', () => {
    const r = make(['ffa', 'oct', 'wfocta']);
    applyTemplate(r, 'Active CNV — Wet AMD');
    r.values.octaFAZ_OS_status = 'x';
    setLaterality(r, 'OD');
    expect(Object.keys(r.values).filter(k => /_OS/.test(k))).toEqual([]);
    expect(reportHtml(r, st)).not.toMatch(/\bOS\b/);
  });
});

describe('mark the rest as normal', () => {
  it('never replaces a recorded finding and never sets a diagnosis', () => {
    const r = make(['ffa'], 'OU', { leakage_OD: 'Diffuse macular leakage' });
    markRestNormal(r, 'ffa', 'OD');
    expect(r.values.leakage_OD).toBe('Diffuse macular leakage');
    expect(r.values.ffaDiagnosisSelect_OD).toBeUndefined();
    expect(r.values.leakage_OS).toBeUndefined();
  });
});

describe('validation', () => {
  const texts = (r: Report) => validate(r).map(i => i.text).join('\n');
  it('finds contradictions and typing errors', () => {
    expect(texts(make(['ffa', 'oct'], 'OD', { ffaDiagnosisSelect_OD: 'Diabetic Macular Edema (DME) — diffuse', octLayers_OD: 'Normal architecture — no fluid' }))).toMatch(/OCT layers are normal/);
    expect(texts(make(['ffa'], 'OD', { ffaDiagnosisSelect_OD: 'Normal Study', leakage_OD: 'Focal macular leakage' }))).toMatch(/diagnosis is normal but/);
    expect(texts(make(['oct'], 'OD', { octCMT_OD: '3120' }))).toMatch(/CMT OD is "3120"/);
    expect(texts(make(['pentacam'], 'OD', { pentaK1_OD: '47', pentaK2_OD: '43' }))).toMatch(/swapped/);
    expect(texts(make(['vf'], 'OD', { vfMD_OD: '-14 dB', vfSeverity_OD: 'Mild (MD better than -6 dB)' }))).toMatch(/does not match severity/);
    expect(texts(make(['ffa'], 'OD', { ffaDiagnosisSelect_OD: 'Moderate NPDR', ffaNVE_OD: 'Absent', ffaDisc_OD: 'Normal — no disc leakage' }))).not.toMatch(/PDR but/);
  });
  it('lets a complete, consistent report through', () => {
    const r = make(['oct']);
    markRestNormal(r, 'oct', 'OD'); markRestNormal(r, 'oct', 'OS');
    expect(validate(r)).toEqual([]);
  });
});

describe('escaping', () => {
  it('prints code typed into any field as text', () => {
    const bad = '<img src=x onerror=alert(1)>"\'';
    const r = make(['oct', 'ffa']);
    r.patient = { name: bad, mrn: bad, age: bad, gender: bad };
    Object.assign(r.exam, { referring: bad, clinician: bad, indication: bad, va: bad });
    for (const s of r.studies) for (const f of study(s).fields) r.values[fieldId(f, 'OD')] = bad;
    r.values.tttPrimary = bad; r.patientNote = bad;
    r.narrative = { text: bad, source: 'ai', approvedAt: '', approvedBy: '' };
    for (const h of [reportHtml(r, { ...st, clinicName: bad, clinicInfo: bad }), patientHtml(r, st)]) expect(h).not.toContain('<img src=x');
  });
});

describe('storage', () => {
  let n = 0;
  const open = () => Store.open(`t${n++}`);
  it('returns exactly what was saved, for every field', async () => {
    const s = await open(), r = make(STUDIES.map(x => x.id));
    for (const x of STUDIES) for (const f of x.fields) for (const e of ['OD', 'OS'] as Eye[]) r.values[fieldId(f, e)] = `v-${f.key}-${e}`;
    await s.put(r);
    expect(await s.get(r.id)).toEqual(r);
  });
  it('refuses to change a final report, and amends into a new version', async () => {
    const s = await open(), r = make(['oct'], 'OD', { octCMT_OD: '250' });
    r.status = 'final'; await s.put(r);
    r.values.octCMT_OD = '999';
    await expect(s.put(r)).rejects.toThrow(/final/);
    const saved = (await s.get(r.id))!;
    const v2 = amend(saved);
    v2.values.octCMT_OD = '260'; await s.put(v2);
    expect((await s.get(r.id))!.values.octCMT_OD).toBe('250');
    expect(v2).toMatchObject({ version: 2, amends: r.id, status: 'draft', number: r.number });
  });
  const ls = (o: Record<string, string>) => ({ getItem: (k: string) => o[k] ?? null, removeItem: (k: string) => { delete o[k]; } }) as unknown as Storage;
  it('imports old reports once, removes the API key and keeps the old copy', async () => {
    const o: Record<string, string> = {
      falconsight_anthropic_key: 'sk-ant-x', ophtho_doctors_v2: '["New Doc"]',
      ophthoSuite_savedReports_v2: JSON.stringify([{ id: 'RPT-1', date: '2026-05-01', saved: '2026-05-01T10:00:00Z', formData: { studies: ['ffa'], fields: { patientName: 'A B', eyeLateralityHidden: 'OD', examDate: '2026-05-01', ffaDiagnosisSelect_OD: 'Custom', ffaCustomDiagnosis_OD: 'My dx', leakage_OS: 'None', colorFundusSelect: 'diabetic', diabNVD: true } } }, { id: 'RPT-0', html: '<b>x</b>' }]),
    };
    const s = await open();
    expect(await s.migrate(ls(o))).toEqual({ imported: 1, skipped: 1, hadKey: true });
    expect(await s.migrate(ls(o))).toBeNull();
    expect(o.falconsight_anthropic_key).toBeUndefined();
    expect(o.ophthoSuite_savedReports_v2).toBeDefined();
    const [r] = await s.all();
    expect(r.values).toMatchObject({ ffaDiagnosisSelect_OD: 'My dx', ffaDiabSigns_OD: 'NVD' });
    expect(r.values.leakage_OS).toBeUndefined();
    expect(r.unconfirmed).toBeDefined();
    expect((await s.settings()).referring).toContain('New Doc');
  });
  it('survives damaged old data', () => {
    expect(fromLegacy({ id: 'x' })).toBeNull();
    expect(fromLegacy({ id: 'x', formData: { fields: {} } })!.studies).toEqual([]);
  });
  it('merging a backup never replaces a final report', async () => {
    const s = await open(), r = make(['oct']); r.status = 'final'; await s.put(r);
    const res = await s.merge([{ ...structuredClone(r), status: 'draft', updatedAt: '2999-01-01' }]);
    expect(res.kept).toBe(1);
    expect((await s.get(r.id))!.status).toBe('final');
  });
});

describe('backup', () => {
  it('round-trips, hides the content and rejects a wrong password', async () => {
    const r = make(['oct'], 'OD', { octCMT_OD: '300' });
    const f = await exportBackup([r], 'long-password');
    expect(f).not.toContain('Test Person');
    expect((await importBackup(f, 'long-password')).reports).toEqual([r]);
    await expect(importBackup(f, 'other-password')).rejects.toThrow(/Wrong password/);
    await expect(importBackup('{}', 'x')).rejects.toThrow(/not a FalconSight/);
    await expect(exportBackup([r], 'short')).rejects.toThrow();
  });
  it('rejects malformed reports', () => {
    const r = make(['oct']);
    expect(isReport(r)).toBe(true);
    expect(isReport({ ...r, studies: ['nope'] })).toBe(false);
    expect(isReport({ ...r, images: [{ id: 'a', study: 'oct', caption: '', eye: 'OD', dataUrl: 'javascript:alert(1)' }] })).toBe(false);
    expect(isReport({ ...r, values: { a: 1 } })).toBe(false);
  });
});

describe('visits', () => {
  it('compares numbers and findings with the previous visit of the same patient', () => {
    const a = make(['oct'], 'OD', { octCMT_OD: '420 µm', octLayers_OD: 'Spongiform / diffuse oedema' }); a.exam.date = '2026-01-01'; a.patient.mrn = '7';
    const b = make(['oct'], 'OD', { octCMT_OD: '310', octLayers_OD: 'Normal architecture — no fluid' }); b.exam.date = '2026-02-01'; b.patient.mrn = '7';
    const other = make(['oct']); other.patient.mrn = '8'; other.exam.date = '2026-01-15';
    expect(previousVisits([a, b, other], b)).toEqual([a]);
    expect(compareVisits(a, b)).toEqual(expect.arrayContaining([expect.objectContaining({ label: 'Central Macular Thickness', delta: -110, unit: 'µm' }), expect.objectContaining({ label: 'Intraretinal Findings' })]));
  });
  it('calculates due dates, including month ends', () => {
    expect(dueDate('2026-01-31', '1 month')).toBe('2026-02-28');
    expect(dueDate('2026-12-20', '2 weeks')).toBe('2027-01-03');
    expect(dueDate('2026-01-01', '4–6 weeks')).toBe('2026-01-29');
    expect(dueDate('2026-01-01', '')).toBeNull();
  });
  it('clears a follow-up once the patient returns, and ignores replaced versions', () => {
    const a = make(['oct'], 'OD', { tttFollowUp: '1 month' }); a.exam.date = '2026-01-01'; a.status = 'final';
    expect(followUps([a], '2026-03-01')).toMatchObject([{ due: '2026-02-01', overdue: true }]);
    const b = make(['oct']); b.exam.date = '2026-02-02';
    expect(followUps([a, b], '2026-03-01')).toEqual([]);
    const v2 = amend(a); v2.status = 'final';
    expect(statistics([a, v2])).toMatchObject({ reports: 1, patients: 1, final: 1 });
  });
});

describe('patient summary', () => {
  it('has Arabic wording for every listed treatment and interval', () => {
    for (const t of Object.values(TEMPLATES)) { expect(planAr(t.ttt!.primary!), t.ttt!.primary).not.toBe(''); expect(followUpAr(t.ttt!.follow_up!), t.ttt!.follow_up).not.toBe(''); }
    expect(followUpAr('2 months')).toBe('شهرين');
    expect(followUpAr('12 months')).toBe('12 شهر');
  });
});

it('removing a study removes its data', () => {
  const r = make(['oct'], 'OU', { octCMT_OD: '1', leakage_OD: 'None' });
  clearStudy(r, 'oct');
  expect(r.values).toEqual({ leakage_OD: 'None' });
  log(r, 'x'); expect(r.audit).toHaveLength(2);
  expect(text('<b>a</b>')).toBe('|a|');
});

describe('DICOM', () => {
  it('reads the middle frame, the eye and the patient', () => {
    const { info, pixels } = readDicom(new Uint8Array(readFileSync('tests/fixtures/oct.dcm')));
    expect(info).toMatchObject({ patientName: 'Phantom Eye', patientId: 'P-1', date: '2026-01-02', eye: 'OS', frames: 3 });
    expect([pixels!.width, pixels!.height]).toEqual([64, 32]);
    expect(pixels!.rgba[0]).toBe(0);
    expect(pixels!.rgba[63 * 4]).toBe(255);
  });
  it('refuses a cut-off file', () => {
    const b = new Uint8Array(readFileSync('tests/fixtures/oct.dcm'));
    expect(() => readDicom(b.slice(0, b.length - 6000))).toThrow();
  });
});
