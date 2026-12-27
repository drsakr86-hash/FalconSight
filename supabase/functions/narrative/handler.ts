import Anthropic from '@anthropic-ai/sdk';
import { OUTPUT_SCHEMA, SYSTEM } from './prompt.ts';

export interface Env { supabaseUrl: string; anonKey: string; origin: string; model: string }

const MAX_CHARS = 30_000;

/** Signed-in doctors and technicians only, within the clinic's monthly limit. The
 *  findings are neither stored nor logged here. */
export async function handle(req: Request, env: Env, claude: Anthropic, fetcher: typeof fetch = fetch): Promise<Response> {
  const headers = { 'access-control-allow-origin': env.origin, 'access-control-allow-headers': 'authorization, apikey, content-type', 'access-control-allow-methods': 'POST', vary: 'origin', 'cache-control': 'no-store' };
  const reply = (status: number, body: unknown) => Response.json(body, { status, headers });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'POST') return reply(405, { error: 'Use POST.' });

  const authorization = req.headers.get('authorization') ?? '';
  if (!/^Bearer \S+$/.test(authorization)) return reply(401, { error: 'Sign in first.' });
  const { findings } = (await req.json().catch(() => ({}))) as { findings?: unknown };
  if (typeof findings !== 'string' || !findings.trim()) return reply(400, { error: 'There are no findings to write about.' });
  if (findings.length > MAX_CHARS) return reply(413, { error: 'The findings are too long.' });

  // The database checks the token, the membership and the limit, and counts this use.
  const quota = await fetcher(`${env.supabaseUrl}/rest/v1/rpc/use_ai`, {
    method: 'POST', headers: { apikey: env.anonKey, authorization, 'content-type': 'application/json' }, body: '{}',
  });
  if (quota.status === 401) return reply(401, { error: 'Your session has ended. Sign in again.' });
  if (quota.status === 403) return reply(403, { error: 'Your account may not use this feature.' });
  if (!quota.ok) return reply(503, { error: 'The usage limit could not be checked. Nothing was sent.' });
  if ((await quota.json()) !== true) return reply(429, { error: 'The clinic has used its monthly AI limit.' });

  try {
    const msg = await claude.messages.create({
      model: env.model,
      max_tokens: 16000,
      system: SYSTEM,
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: OUTPUT_SCHEMA } },
      messages: [{ role: 'user', content: `Findings:\n${findings}` }],
    });
    // Anything else (refusal, cut off, schema failure) is not a complete narrative.
    if (msg.stop_reason !== 'end_turn') return reply(502, { error: msg.stop_reason === 'refusal' ? 'The model declined to write this text. Please write it yourself.' : 'The text was not completed. Please try again.' });
    const text = msg.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join('');
    return reply(200, JSON.parse(text));
  } catch (e) {
    console.error('narrative failed', e instanceof Anthropic.APIError ? e.status : (e as Error).name); // never the content
    if (e instanceof Anthropic.RateLimitError) return reply(503, { error: 'The AI service is busy. Please try again in a minute.' });
    return reply(502, { error: 'The AI service did not answer correctly. Please try again.' });
  }
}
