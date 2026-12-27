import Anthropic from '@anthropic-ai/sdk';
import { OUTPUT_SCHEMA, SYSTEM } from './prompt.ts';

export const MODEL = 'claude-haiku-5-5';
export interface NarrativeJson { sections: { study: string; text: string }[]; impression: string; recommendations: string }

/** The message is safe to show to the user. */
export class NarrativeError extends Error {}

/** Used by the app with the doctor's own key, and by the server function. */
export async function writeNarrative(claude: Anthropic, model: string, findings: string): Promise<NarrativeJson> {
  const msg = await claude.messages.create({
    model,
    max_tokens: 16000,
    system: SYSTEM,
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: OUTPUT_SCHEMA } },
    messages: [{ role: 'user', content: `Findings:\n${findings}` }],
  });
  // Anything but a normal end (refusal, cut off, schema failure) is not a complete narrative.
  if (msg.stop_reason === 'refusal') throw new NarrativeError('The model declined to write this text. Please write it yourself.');
  if (msg.stop_reason !== 'end_turn') throw new NarrativeError('The text was not completed. Please try again.');
  const text = msg.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join('');
  try { return JSON.parse(text) as NarrativeJson; } catch { throw new NarrativeError('The answer could not be read. Please try again.'); }
}
