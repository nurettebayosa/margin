// LIVE=1 npx vitest run scripts/smoke.live.test.ts
// Uses the three demo inboxes: Aditya (student) -> Dr. Rivera (supervisor), CC Margin.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { decode } from '../src/core/metaCodec.js';
import { buildState } from '../src/server/app.js';
import type { Extractor } from '../src/server/extract.js';
import { agentboxd } from '../src/server/mail.js';
import { syncOnce } from '../src/server/process.js';

const key = readFileSync('../.secrets/agentboxd_setup_key', 'utf8').trim();
const api = agentboxd(key);
const IDS = { margin: 'c81ca992-7f4f-4efe-9406-031b5005658e', aditya: '83c44896-dfb0-4a7d-b606-029ec4da2345', rivera: '6e661dba-8062-49a4-85da-51b98d573863' };
const people = { student: 'aditya-demo@homingbox.net', supervisors: ['rivera-demo@homingbox.net'], agent: 'margin-demo@homingbox.net' };
const REPLY = `Hi Aditya,

Thanks, I read it. Two changes before our meeting:
Please move the related-work table to an appendix so the chapter reads faster.
The RFID read range in section 3.2 needs a measured number, not the datasheet value.

Best,
Elena`;

// Until a model key is set, a stand-in that copies sentences starting with "Please" or containing "needs".
const stub: Extractor = {
  async extract(text) {
    return text.split('\n').filter((l) => /^Please|needs/.test(l)).map((l) => ({ task: l.slice(0, 40), quote: l }));
  },
};

async function raw<T>(path: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(`https://api.agentboxd.com${path}`, { ...init, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) } });
  const j = await r.json();
  if (!r.ok) throw new Error(JSON.stringify(j));
  return j as T;
}

it('a supervisor reply becomes quoted checklist items in real thread metadata', async () => {
  // Dr. Rivera answers Aditya's email from her own inbox, reply-all so Margin gets it.
  const inRivera = await raw<{ data: { id: string; subject: string }[] }>(`/v1/inboxes/${IDS.rivera}/messages?direction=inbound&limit=10`);
  const ask = inRivera.data.find((m) => m.subject === 'Chapter 2 draft for review');
  expect(ask, 'Aditya’s email reached Dr. Rivera').toBeTruthy();
  await raw(`/v1/inboxes/${IDS.rivera}/messages/${ask!.id}/reply`, { method: 'POST', headers: { 'Idempotency-Key': `smoke-reply-${Date.now()}` }, body: JSON.stringify({ text: REPLY, reply_all: true }) });

  // Wait for it to land in Margin's inbox.
  // Claim until the screened reply comes through (screening usually takes under a minute).
  let log: Awaited<ReturnType<typeof syncOnce>> = [];
  for (let i = 0; i < 30 && !log.some((l) => l.outcome.kind === 'done'); i++) {
    await new Promise((r) => setTimeout(r, 4000));
    log = log.concat(await syncOnce(api, stub, { inboxId: IDS.margin, people, consumer: 'smoke' }));
  }
  console.log(JSON.stringify(log));

  const threads = await api.listThreads(IDS.margin);
  const t = threads.find((x) => x.subject.includes('Chapter 2'));
  expect(t).toBeTruthy();
  const full = await api.getThread(t!.id);
  console.log('thread keys', Object.keys(full), 'messages', full.messages?.length);
  const items = decode(full.metadata);
  console.log(items.map((i) => i.task));
  expect(items.length).toBe(2);

  const state = await buildState({
    api, llm: stub, now: () => new Date(),
    env: { inboxId: IDS.margin, agentAddress: people.agent, studentEmail: people.student, studentName: 'Aditya',
      supervisors: [{ email: 'rivera-demo@homingbox.net', name: 'Dr. Rivera' }], policy: { timeZone: 'Asia/Jakarta', waitDays: 3, maxFollowUps: 2 },
      passcode: '', sessionSecret: '', webhookSecrets: [], cronSecret: '', publicDemo: true },
  });
  console.log(JSON.stringify(state.map((s) => ({ subject: s.subject, status: s.status.state, items: s.items.length, sup: s.supervisor?.name }))));
  expect(state.find((s) => s.subject.includes('Chapter 2'))?.status.state).toBe('waiting_student');
});
