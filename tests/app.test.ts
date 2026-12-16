import { beforeEach, describe, expect, it } from 'vitest';
import { sign } from '../src/core/webhook.js';
import { handle, resetVisitorCache, type Deps, type Env } from '../src/server/app.js';
import type { Extractor } from '../src/server/extract.js';
import type { Message } from '../src/server/mail.js';
import { FakeMail } from './fakeMail.js';

const env: Env = {
  inboxId: 'ib1',
  agentAddress: 'margin@homingbox.net',
  studentEmail: 'aditya@student.example',
  studentName: 'Aditya',
  supervisors: [{ email: 'rivera@uni.example', name: 'Dr. Rivera' }],
  policy: { timeZone: 'Asia/Jakarta', waitDays: 3, maxFollowUps: 2 },
  passcode: 'correct horse',
  sessionSecret: 'test-secret',
  webhookSecrets: ['whsec'],
  cronSecret: 'cron',
  publicDemo: true,
};

const BODY = 'Please move the related-work table to an appendix. The RFID read range in section 3.2 needs a measured number.';
const llm: Extractor = {
  async extract(text) {
    if (!text.includes('related-work')) return [];
    return [
      { task: 'Move table to appendix', quote: 'move the related-work table to an appendix' },
      { task: 'Invented request', quote: 'add a user study with ten participants' },
    ];
  },
};

let n = 0;
const msg = (extra: Partial<Message>): Message => ({
  id: `m${++n}`, inbox_id: 'ib1', thread_id: 't1', direction: 'inbound', from: 'rivera@uni.example', to: [env.studentEmail], cc: [env.agentAddress],
  subject: 'Chapter 2', text: BODY, extracted_text: BODY, created_at: '2026-12-10T03:00:00Z', labels: [], ...extra,
});

beforeEach(() => resetVisitorCache());

function setup(now = '2026-12-16T03:00:00Z') {
  const api = new FakeMail();
  const deps: Deps = { api, llm, env, now: () => new Date(now) };
  return { api, deps };
}

const call = (deps: Deps, path: string, init: RequestInit & { ip?: string } = {}) =>
  handle(new Request(`https://margin.test/api${path}`, { ...init, headers: { 'x-forwarded-for': init.ip ?? '1.1.1.1', ...(init.headers ?? {}) } }), deps);

async function login(deps: Deps): Promise<string> {
  const res = await call(deps, '/session', { method: 'POST', body: JSON.stringify({ passcode: 'correct horse' }), ip: '9.9.9.9' });
  expect(res.status).toBe(200);
  return /mg_session=[0-9a-f]+/.exec(res.headers.get('set-cookie') ?? '')![0];
}

describe('session', () => {
  it('refuses a wrong passcode and lets the owner in with a cookie', async () => {
    const { deps } = setup();
    expect((await call(deps, '/session', { method: 'POST', body: JSON.stringify({ passcode: 'nope' }), ip: '2.2.2.2' })).status).toBe(401);
    const cookie = await login(deps);
    const res = await call(deps, '/log.csv', { headers: { cookie } });
    expect(res.status).toBe(200);
  });

  it('keeps visitors out of every action and slows down passcode guessing', async () => {
    const { deps } = setup();
    for (const p of ['/items', '/followup', '/drafts/send', '/drafts/cancel', '/sync']) {
      expect((await call(deps, p, { method: 'POST', body: '{}' })).status).toBe(403);
    }
    expect((await call(deps, '/log.csv')).status).toBe(403);
    expect((await call(deps, '/session', { method: 'POST', body: '{}', headers: { cookie: 'mg_session=' + '0'.repeat(64) } })).status).toBe(401);
    let last = 0;
    for (let i = 0; i < 11; i++) last = (await call(deps, '/session', { method: 'POST', body: '{"passcode":"x"}', ip: '3.3.3.3' })).status;
    expect(last).toBe(429);
  });
});

describe('webhook and state', () => {
  it('rejects an unsigned webhook and processes a signed one into the checklist', async () => {
    const { api, deps } = setup();
    api.addMessage(msg({ id: 'sup1' }));
    const raw = '{"type":"message.received"}';
    expect((await call(deps, '/webhook', { method: 'POST', body: raw })).status).toBe(401);
    const ts = String(Math.floor(Date.now() / 1000));
    const ok = await call(deps, '/webhook', { method: 'POST', body: raw, headers: { 'x-mailroom-timestamp': ts, 'x-mailroom-signature': sign('whsec', ts, raw) } });
    expect(await ok.json()).toEqual({ processed: 1 });

    const state = (await (await call(deps, '/state')).json()) as { owner: boolean; threads: { items: { task: string }[]; status: { state: string } }[] };
    expect(state.owner).toBe(false);
    expect(state.threads[0]!.items.map((i) => i.task)).toEqual(['Move table to appendix']);
    expect(state.threads[0]!.status.state).toBe('waiting_student');
  });
});

describe('/try', () => {
  it('shows what the quote check kept and removed, stores nothing, and limits size and rate', async () => {
    const { api, deps } = setup();
    const res = await call(deps, '/try', { method: 'POST', body: JSON.stringify({ text: BODY }), ip: '4.4.4.4' });
    const out = (await res.json()) as { kept: { quote: string }[]; rejected: { reason: string }[] };
    expect(out.kept.map((k) => k.quote)).toEqual(['move the related-work table to an appendix']);
    expect(out.rejected.map((r) => r.reason)).toEqual(['not_in_source']);
    expect(api.threads.size).toBe(0);

    expect((await call(deps, '/try', { method: 'POST', body: JSON.stringify({ text: 'x'.repeat(6001) }), ip: '4.4.4.5' })).status).toBe(413);
    expect((await call(deps, '/try', { method: 'POST', body: '{}', ip: '4.4.4.6' })).status).toBe(400);
    let last = 0;
    for (let i = 0; i < 9; i++) last = (await call(deps, '/try', { method: 'POST', body: JSON.stringify({ text: BODY }), ip: '4.4.4.7' })).status;
    expect(last).toBe(429);
  });
});

describe('follow-up flow for the owner', () => {
  it('drafts a follow-up when it is due, refuses a changed draft, sends the reviewed one', async () => {
    const { api, deps } = setup('2026-12-16T03:00:00Z');
    api.addMessage(msg({ id: 'ask', from: env.studentEmail, to: ['rivera@uni.example'], cc: [env.agentAddress], created_at: '2026-12-11T03:00:00Z' }));
    const cookie = await login(deps);

    const state = (await (await call(deps, '/state', { headers: { cookie } })).json()) as { threads: { status: { advice: string } }[] };
    expect(state.threads[0]!.status.advice).toBe('follow_up');

    const r = await call(deps, '/followup', { method: 'POST', headers: { cookie }, body: JSON.stringify({ threadId: 't1' }) });
    const { draft } = (await r.json()) as { draft: { id: string; text: string; content_sha256: string } };
    expect(draft.text).toContain('Dear Dr. Rivera');
    expect(draft.text).toContain('11 December');
    expect(api.sent).toHaveLength(0);

    const stale = await call(deps, '/drafts/send', { method: 'POST', headers: { cookie }, body: JSON.stringify({ draftId: draft.id, sha256: 'a'.repeat(64) }) });
    expect(stale.status).toBe(409);
    expect(api.sent).toHaveLength(0);

    const good = await call(deps, '/drafts/send', { method: 'POST', headers: { cookie }, body: JSON.stringify({ draftId: draft.id, sha256: draft.content_sha256 }) });
    expect(good.status).toBe(200);
    expect(api.sent).toHaveLength(1);
  });

  it('exports the supervision log as CSV', async () => {
    const { api, deps } = setup();
    api.addMessage(msg({ id: 'sup2' }));
    const cookie = await login(deps);
    await call(deps, '/sync', { method: 'POST', headers: { cookie } });
    const csv = await (await call(deps, '/log.csv', { headers: { cookie } })).text();
    expect(csv.split('\r\n')[1]).toBe('2026-12-10,Dr. Rivera,Chapter 2,Move table to appendix,1,0');
  });
});

describe('privacy of a real inbox', () => {
  it('shows a visitor nothing unless the inbox is the public demo, and gives the owner the quoted source text', async () => {
    const { api, deps } = setup();
    api.addMessage(msg({ id: 'sup3' }));
    const cookie = await login(deps);
    await call(deps, '/sync', { method: 'POST', headers: { cookie } });

    const priv: Deps = { ...deps, env: { ...env, publicDemo: false } };
    const visitor = (await (await call(priv, '/state')).json()) as { threads: unknown[] };
    expect(visitor.threads).toEqual([]);

    const own = (await (await call(priv, '/state', { headers: { cookie } })).json()) as {
      threads: { items: { messageId: string; quote: string }[]; sources: Record<string, { text: string }> }[];
    };
    const t = own.threads[0]!;
    const item = t.items[0]!;
    expect(t.sources[item.messageId]!.text).toContain(item.quote);
  });
});

describe('visitor view', () => {
  it('is shared for 30 s so visits do not each read the inbox, while the owner always reads fresh', async () => {
    let clock = '2026-12-16T03:00:00Z';
    const api = new FakeMail();
    const deps: Deps = { api, llm, env, now: () => new Date(clock) };
    let reads = 0;
    const list = api.listThreads.bind(api);
    api.listThreads = async (...a: Parameters<typeof list>) => { reads += 1; return list(...a); };
    await call(deps, '/state');
    await call(deps, '/state');
    expect(reads).toBe(1);
    const cookie = await login(deps);
    await call(deps, '/state', { headers: { cookie } });
    expect(reads).toBe(2);
    clock = '2026-12-16T03:00:31Z';
    await call(deps, '/state');
    expect(reads).toBe(3);
  });
});
