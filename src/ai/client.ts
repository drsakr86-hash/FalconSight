import type { Report } from '../core/report';
import { study } from '../core/schema';
import { findingsText } from './prompt';

/** Set at build time once a server exists. Both values are public by design;
 *  the Anthropic key stays on the server. */
export const SERVER = { url: (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? '', anonKey: (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ?? '' };
export const serverReady = () => !!SERVER.url && !!SERVER.anonKey;

let token = ''; // kept in memory only: closing the page signs out

export const signedIn = () => !!token;
export async function signIn(email: string, password: string): Promise<void> {
  const res = await fetch(`${SERVER.url}/auth/v1/token?grant_type=password`, {
    method: 'POST', headers: { 'content-type': 'application/json', apikey: SERVER.anonKey }, body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error('Sign-in failed. Check the email and password.');
  token = ((await res.json()) as { access_token: string }).access_token;
}

export interface NarrativeJson { sections: { study: string; text: string }[]; impression: string; recommendations: string }

export async function requestNarrative(r: Report): Promise<string> {
  const res = await fetch(`${SERVER.url}/functions/v1/narrative`, {
    method: 'POST', headers: { 'content-type': 'application/json', apikey: SERVER.anonKey, authorization: `Bearer ${token}` },
    body: JSON.stringify({ findings: findingsText(r) }),
  });
  if (res.status === 401) token = '';
  const body = (await res.json().catch(() => ({}))) as Partial<NarrativeJson> & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`);
  return formatNarrative(body as NarrativeJson, r);
}

export function formatNarrative(n: NarrativeJson, r: Report): string {
  const parts = n.sections.map(s => `${r.studies.includes(s.study) ? study(s.study).title : s.study}\n${s.text.trim()}`);
  if (n.impression.trim()) parts.push(`Impression\n${n.impression.trim()}`);
  if (n.recommendations.trim()) parts.push(`Recommendations\n${n.recommendations.trim()}`);
  return parts.join('\n\n');
}
