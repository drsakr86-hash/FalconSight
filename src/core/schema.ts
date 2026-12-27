import data from '../data/studies.json';
import lists from '../data/lists.json';

export type Eye = 'OD' | 'OS';
export type Laterality = Eye | 'OU';
export type FieldType = 'select' | 'text' | 'area' | 'checks';

export interface Field {
  key: string;
  /** Per-eye fields have one storage id per eye; shared fields have one id. */
  id: string | { OD: string; OS: string };
  label: string;
  type: FieldType;
  options?: string[];
  /** The option that means "examined and normal". */
  normal?: string;
  /** Has a normal value, but "mark the rest as normal" must not fill it. */
  manualNormal?: boolean;
  unit?: string;
  placeholder?: string;
  role?: 'impression' | 'diagnosis';
}
export interface Study {
  id: string;
  label: string;
  title: string;
  icon: string;
  desc: string;
  fields: Field[];
}

/** The single definition of every examination field. The form, the report, saving,
 *  the AI prompt and the visit comparison are all generated from it. */
export const STUDIES = data.studies as Study[];
export const TREATMENT = data.treatment as Field[];
export const LISTS = lists;

const byId = new Map(STUDIES.map(s => [s.id, s]));
export const study = (id: string): Study => {
  const s = byId.get(id);
  if (!s) throw new Error(`Unknown study: ${id}`);
  return s;
};
export const isStudy = (id: string) => byId.has(id);

export const eyesOf = (lat: Laterality): Eye[] => (lat === 'OU' ? ['OD', 'OS'] : [lat]);
export const fieldId = (f: Field, eye: Eye): string => (typeof f.id === 'string' ? f.id : f.id[eye]);
export const isShared = (f: Field) => typeof f.id === 'string';
export const lateralityText = (l: Laterality) =>
  l === 'OD' ? 'Right Eye (OD)' : l === 'OS' ? 'Left Eye (OS)' : 'Both Eyes (OU)';
