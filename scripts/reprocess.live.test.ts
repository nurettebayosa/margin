// LIVE=1 npx vitest run scripts/reprocess.live.test.ts
// Rebuilds every checklist in the demo inbox with the real model (clears what an earlier run stored).
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { gemini } from '../src/server/extract.js';
import { agentboxd } from '../src/server/mail.js';
import { processMessage } from '../src/server/process.js';

const secret = (f: string) => readFileSync(`../.secrets/${f}`, 'utf8').trim();
const env = Object.fromEntries(secret('dev.env').split(/\r?\n/).map((l) => l.split(/=(.*)/s).slice(0, 2)));

it('reprocesses the demo inbox', async () => {
  const api = agentboxd(secret('agentboxd_setup_key'));
  const llm = gemini(secret('gemini_key'));
  const people = {
    student: env.STUDENT_EMAIL!, agent: env.AGENT_ADDRESS!,
    supervisors: (JSON.parse(env.SUPERVISORS!) as { email: string }[]).map((s) => s.email),
  };
  for (const t of await api.listThreads(env.AGENTBOXD_INBOX_ID!)) {
    const full = await api.getThread(t.id);
    const clear = Object.fromEntries(Object.keys(full.metadata).filter((k) => k.startsWith('mg_')).map((k) => [k, null]));
    if (Object.keys(clear).length) await api.patchThread(t.id, { metadata: clear });
    for (const m of full.messages) {
      const out = await processMessage(api, llm, { inboxId: env.AGENTBOXD_INBOX_ID!, people, consumer: 'reprocess' }, m);
      console.log(t.subject, '|', m.id.slice(0, 8), JSON.stringify(out));
    }
  }
});
