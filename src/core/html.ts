const MAP: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => MAP[c]);

export class Raw { constructor(readonly s: string) {} toString() { return this.s; } }
export const raw = (s: string) => new Raw(s);

/** Tagged template that escapes every value unless it was built by html`` or raw(). */
export function html(parts: TemplateStringsArray, ...vals: unknown[]): Raw {
  const one = (v: unknown): string => Array.isArray(v) ? v.map(one).join('') : v instanceof Raw ? v.s : v === false || v === null || v === undefined ? '' : esc(v);
  return new Raw(parts.reduce((a, p, i) => a + one(vals[i - 1]) + p));
}
