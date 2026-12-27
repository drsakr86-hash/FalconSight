import type { Field } from './schema';

export type Severity = 'normal' | 'mild' | 'moderate' | 'severe' | 'finding' | 'none';

/** Normal only when the value is this field's own normal option (or its short form,
 *  e.g. "Intact"). Words are never enough: "Absent" is normal for leakage and
 *  end-stage for photoreceptors. */
export function isNormal(f: Field, value: string): boolean {
  const v = value.trim().toLowerCase();
  const n = f.normal?.toLowerCase();
  if (!n || !v) return false;
  return n === v || (n.startsWith(v) && /^[\s—(-]/.test(n.slice(v.length)));
}

export function severity(f: Field, value: string): Severity {
  if (!f.normal) return 'none';
  if (isNormal(f, value)) return 'normal';
  if (/\b(severe|severely|extensive|profound|markedly|advanced|end-stage|total|dense|significantly)\b/i.test(value)) return 'severe';
  if (/\bmoderate\b/i.test(value)) return 'moderate';
  if (/\b(mild|mildly|borderline|minor|trace)\b/i.test(value)) return 'mild';
  return 'finding';
}
