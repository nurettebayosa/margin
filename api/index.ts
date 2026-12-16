// Vercel entry: every /api/* request is rewritten here (vercel.json) and handled by the shared router.
import { handle } from '../src/server/app.js';
import { readEnv } from '../src/server/config.js';
import { gemini } from '../src/server/extract.js';
import { agentboxd } from '../src/server/mail.js';

async function run(request: Request): Promise<Response> {
  let cfg: ReturnType<typeof readEnv>;
  try {
    cfg = readEnv(process.env);
  } catch (e) {
    return new Response(JSON.stringify({ error: 'not_configured', detail: (e as Error).message }), { status: 503, headers: { 'Content-Type': 'application/json' } });
  }
  // The rewrite passes the original path as ?path=; restore it so the router sees /api/<path>.
  const url = new URL(request.url);
  const p = url.searchParams.get('path');
  if (p !== null) {
    url.searchParams.delete('path');
    url.pathname = `/api/${p}`;
  }
  const req = new Request(url, request);
  return handle(req, { api: agentboxd(cfg.apiKey), llm: gemini(cfg.geminiKey), env: cfg.env, now: () => new Date() });
}

export const GET = run;
export const POST = run;
