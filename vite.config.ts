import { existsSync, readFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { defineConfig, type Plugin } from 'vite';

// `npm run dev` serves /api from the same router Vercel runs, against the real demo inboxes, when the
// keys are in ../.secrets (never in the repo). Without them the page still loads and says the API is not set up.
function devApi(): Plugin {
  return {
    name: 'margin-dev-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/api/')) return next();
        const secret = (f: string) => (existsSync(`../.secrets/${f}`) ? readFileSync(`../.secrets/${f}`, 'utf8').trim() : '');
        const devEnv = { ...process.env, ...parseEnv(secret('dev.env')), AGENTBOXD_API_KEY: secret('agentboxd_setup_key'), GEMINI_API_KEY: secret('gemini_key') };
        const { readEnv } = await server.ssrLoadModule('/src/server/config.ts');
        const { handle } = await server.ssrLoadModule('/src/server/app.ts');
        const { agentboxd } = await server.ssrLoadModule('/src/server/mail.ts');
        const { gemini } = await server.ssrLoadModule('/src/server/extract.ts');
        let response: Response;
        try {
          const cfg = readEnv(devEnv);
          const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await readBody(req);
          const headers = new Headers();
          for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
          response = await handle(new Request(`http://localhost${req.url}`, { method: req.method, headers, body }), {
            api: agentboxd(cfg.apiKey), llm: gemini(cfg.geminiKey), env: cfg.env,
            // Dev only: MARGIN_NOW pins the clock (used to record the follow-up step of the demo video).
            now: () => (process.env.MARGIN_NOW ? new Date(process.env.MARGIN_NOW) : new Date()),
          });
        } catch (e) {
          response = new Response(JSON.stringify({ error: 'not_configured', detail: (e as Error).message }), { status: 503 });
        }
        res.statusCode = response.status;
        response.headers.forEach((v, k) => res.setHeader(k, k === 'set-cookie' ? v.replace('; Secure', '') : v));
        res.end(Buffer.from(await response.arrayBuffer()));
      });
    },
  };
}

function parseEnv(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of s.split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) out[m[1]!] = m[2]!;
  }
  return out;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

export default defineConfig({ plugins: [devApi()] });
