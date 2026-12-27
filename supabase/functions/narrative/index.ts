import Anthropic from '@anthropic-ai/sdk';
import { handle } from './handler.ts';
import { MODEL } from './write.ts';

const need = (k: string) => { const v = Deno.env.get(k); if (!v) throw new Error(`${k} is not set`); return v; };
const env = {
  supabaseUrl: need('SUPABASE_URL'), anonKey: need('SUPABASE_ANON_KEY'), origin: need('APP_ORIGIN'),
  model: Deno.env.get('AI_MODEL') ?? MODEL,
};
const claude = new Anthropic({ apiKey: need('ANTHROPIC_API_KEY'), timeout: 90_000, maxRetries: 1 });

Deno.serve(req => handle(req, env, claude));
