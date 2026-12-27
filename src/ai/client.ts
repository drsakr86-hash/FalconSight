import Anthropic from '@anthropic-ai/sdk';
import { MODEL, type NarrativeJson, NarrativeError, writeNarrative } from '../../supabase/functions/narrative/write.ts';
import type { Report } from '../core/report';
import { study } from '../core/schema';
import { findingsText } from './prompt';

/** Sends the findings from this browser straight to Anthropic with the doctor's own key.
 *  Nothing passes through another server. */
export async function requestNarrative(r: Report, apiKey: string): Promise<string> {
  // The SDK blocks browsers by default because a site's own key would be exposed to its
  // visitors. Here the key belongs to the person who typed it and stays on their device.
  // The key goes in X-Api-Key: from a browser the API answered "x-api-key header is
  // required" to the SDK's usual Authorization header (checked on 27 December 2026).
  const claude = new Anthropic({ apiKey: null, defaultHeaders: { 'X-Api-Key': apiKey }, dangerouslyAllowBrowser: true, timeout: 90_000, maxRetries: 1 });
  try {
    return formatNarrative(await writeNarrative(claude, MODEL, findingsText(r)), r);
  } catch (e) { throw new Error(explain(e)); }
}

function explain(e: unknown): string {
  if (e instanceof NarrativeError) return e.message;
  if (e instanceof Anthropic.AuthenticationError && /CORS/.test(e.message)) return 'Your Anthropic organization does not allow requests from a browser. Use a key from another organization, or “Copy prompt”.';
  if (e instanceof Anthropic.AuthenticationError) return 'Anthropic did not accept the API key. Check it in Settings.';
  if (e instanceof Anthropic.PermissionDeniedError) return 'This API key is not allowed to do this. Check it in your Anthropic account.';
  if (e instanceof Anthropic.RateLimitError) return 'The AI service is busy or your limit is reached. Try again in a minute.';
  if (e instanceof Anthropic.APIConnectionError) return 'Anthropic could not be reached. Check the internet connection.';
  if (e instanceof Anthropic.BadRequestError && /credit|billing/i.test(e.message)) return 'Your Anthropic account has no credit. Add credit, then try again.';
  if (e instanceof Anthropic.APIError) return `The AI service answered with an error (${e.status ?? 'unknown'}). Try again later.`;
  return 'The text could not be written. Try again.';
}

export function formatNarrative(n: NarrativeJson, r: Report): string {
  const parts = n.sections.map(s => `${r.studies.includes(s.study) ? study(s.study).title : s.study}\n${s.text.trim()}`);
  if (n.impression.trim()) parts.push(`Impression\n${n.impression.trim()}`);
  if (n.recommendations.trim()) parts.push(`Recommendations\n${n.recommendations.trim()}`);
  return parts.join('\n\n');
}
