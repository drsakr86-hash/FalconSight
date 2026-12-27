import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import Anthropic from '@anthropic-ai/sdk';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Env, handle } from '../supabase/functions/narrative/handler.ts';

// A stand-in for both the database call and the Claude API.
let quota: [number, unknown], claudeReply: [number, unknown], sent: Record<string, any>[] = [], base = '';
const server = createServer((q, r) => {
  let b = '';
  q.on('data', d => (b += d)).on('end', () => {
    const [status, body] = q.url!.includes('use_ai') ? quota : claudeReply;
    sent.push({ url: q.url, auth: q.headers.authorization, body: JSON.parse(b) });
    r.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
});
const good = { sections: [{ study: 'oct', text: 'OD CMT is 412 µm.' }], impression: 'x', recommendations: '' };
const message = (stop_reason: string, text = JSON.stringify(good)) => ({ id: 'm', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', stop_reason, content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text }], usage: { input_tokens: 1, output_tokens: 1 } });

beforeAll(async () => { await new Promise<void>(ok => server.listen(0, ok)); base = `http://localhost:${(server.address() as AddressInfo).port}`; vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterAll(() => { server.close(); });
beforeEach(() => { sent = []; quota = [200, true]; claudeReply = [200, message('end_turn')]; });

const call = (body: unknown = { findings: 'OD CMT: 412 µm' }, auth = 'Bearer token') => {
  const env: Env = { supabaseUrl: base, anonKey: 'anon', origin: 'https://app.example', model: 'claude-haiku-5-5' };
  return handle(new Request('http://f/', { method: 'POST', headers: { authorization: auth }, body: JSON.stringify(body) }), env, new Anthropic({ apiKey: 'k', baseURL: base, maxRetries: 0 }));
};

describe('narrative function', () => {
  it('returns the structured text and passes on the user token', async () => {
    const res = await call();
    expect([res.status, await res.json()]).toEqual([200, good]);
    expect(sent[0].auth).toBe('Bearer token');
    expect(sent[1].body.output_config.format.type).toBe('json_schema');
    expect(res.headers.get('access-control-allow-origin')).toBe('https://app.example');
  });
  it.each([[401, null, 401], [403, null, 403], [500, null, 503], [200, false, 429]])('database answer %i %s stops before the AI', async (s, b, want) => {
    quota = [s, b];
    expect((await call()).status).toBe(want);
    expect(sent).toHaveLength(1);
  });
  it('needs a token and findings', async () => {
    expect((await call(undefined, '')).status).toBe(401);
    expect((await call({})).status).toBe(400);
    expect((await call({ findings: 'x'.repeat(30_001) })).status).toBe(413);
    expect(sent).toHaveLength(0);
  });
  it.each(['refusal', 'max_tokens', 'schema_enforcement_failed'])('never returns a partial text (%s)', async stop => {
    claudeReply = [200, message(stop)];
    const res = await call();
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: expect.any(String) });
  });
  it('hides upstream errors', async () => {
    claudeReply = [401, { type: 'error', error: { type: 'authentication_error', message: 'secret detail' } }];
    const res = await call();
    expect(res.status).toBe(502);
    expect(await res.text()).not.toContain('secret');
  });
});
