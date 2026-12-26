// One router for every /api route, written against the Web Request/Response types so tests can call it
// directly with a fake inbox. api/index.ts hands Vercel's requests to it.

import { createHmac, timingSafeEqual } from 'node:crypto';
import { addressOf } from '../core/address.js';
import { progress, type ChecklistItem } from '../core/checklist.js';
import { logRows, toCsv } from '../core/log.js';
import { decode } from '../core/metaCodec.js';
import { verifyItems } from '../core/quote.js';
import { threadStatus, type People, type Policy, type ThreadStatus } from '../core/threadState.js';
import { localDate } from '../core/workdays.js';
import { verifyWebhook } from '../core/webhook.js';
import type { Extractor } from './extract.js';
import { approveAndSend, draftFollowUp } from './followup.js';
import type { Draft, MailApi } from './mail.js';
import { sourceOf, syncOnce, toggleItem } from './process.js';

export interface Supervisor { email: string; name: string }

export interface Env {
  inboxId: string;
  agentAddress: string;
  studentEmail: string;
  studentName: string;
  supervisors: Supervisor[];
  policy: Policy;
  /** The owner's passcode; without it every request is a read-only demo visitor. */
  passcode: string;
  sessionSecret: string;
  webhookSecrets: string[];
  /** Secret a scheduler sends to /api/sync. */
  cronSecret: string;
  /** Show this inbox read-only to anyone. Only for a demo inbox with made-up people: a real inbox stays owner-only. */
  publicDemo: boolean;
  /** Optional ISO start for the inbox's first claim. */
  queueSince?: string;
}

export interface Deps {
  api: MailApi;
  llm: Extractor;
  env: Env;
  now: () => Date;
}

export interface ThreadView {
  id: string;
  subject: string;
  supervisor: Supervisor | null;
  status: ThreadStatus;
  items: ChecklistItem[];
  progress: { done: number; total: number };
  draft: Pick<Draft, 'id' | 'text' | 'content_sha256' | 'status'> | null;
  /** The text each item was quoted from, keyed by message id, so the page can highlight the exact words. */
  sources: Record<string, { from: string; at: string; text: string }>;
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });

const TRY_MAX_CHARS = 6000;
const tryHits = new Map<string, number[]>();

/** At most `limit` calls per `windowMs` per key. In memory: a warm instance only, which is enough to stop a loop. */
export function rateLimited(key: string, now: number, limit = 8, windowMs = 10 * 60_000): boolean {
  const hits = (tryHits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= limit) { tryHits.set(key, hits); return true; }
  hits.push(now);
  tryHits.set(key, hits);
  return false;
}

function sessionToken(secret: string, passcode: string): string {
  return createHmac('sha256', secret).update(`margin-owner:${passcode}`).digest('hex');
}

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function isOwner(req: Request, env: Env): boolean {
  if (!env.passcode || !env.sessionSecret) return false;
  const cookie = req.headers.get('cookie') ?? '';
  const m = /(?:^|;\s*)mg_session=([0-9a-f]{64})/.exec(cookie);
  return !!m && sameText(m[1]!, sessionToken(env.sessionSecret, env.passcode));
}

function people(env: Env): People {
  return { student: env.studentEmail, supervisors: env.supervisors.map((s) => s.email), agent: env.agentAddress };
}

const VISITOR_CACHE_MS = 30_000;
let visitorCache: { at: number; threads: ThreadView[] } | null = null;

/** For tests: forget the visitors' shared view. */
export function resetVisitorCache(): void {
  visitorCache = null;
}

export async function buildState(d: Deps): Promise<ThreadView[]> {
  const { api, env } = d;
  const nowIso = d.now().toISOString();
  const threads = await api.listThreads(env.inboxId);
  const out: ThreadView[] = [];
  for (const t of threads) {
    const full = await api.getThread(t.id);
    const msgs = full.messages.map((m) => ({ ...m, at: m.created_at, autoReply: m.auto_reply || m.labels.includes('ai:auto-reply') }));
    const status = threadStatus(msgs, people(env), env.policy, nowIso);
    if (status.state === 'idle') continue;
    const addresses = new Set(full.messages.flatMap((m) => [m.from, ...m.to, ...m.cc]).map(addressOf));
    const supervisor = env.supervisors.find((s) => addresses.has(addressOf(s.email))) ?? null;
    const items = decode(full.metadata);
    const drafts = await api.listDrafts(env.inboxId, t.id);
    const draft = drafts[0] ? { id: drafts[0].id, text: drafts[0].text, content_sha256: drafts[0].content_sha256, status: drafts[0].status } : null;
    const sources: ThreadView['sources'] = {};
    for (const m of full.messages) {
      if (!items.some((i) => i.messageId === m.id)) continue;
      const src = sourceOf(m, people(env));
      if ('text' in src) sources[m.id] = { from: addressOf(m.from), at: m.created_at, text: src.text };
    }
    out.push({ id: t.id, subject: full.subject, supervisor, status, items, progress: progress(items), draft, sources });
  }
  // What needs the student first: polite follow-ups due, then threads waiting on the student, then the rest.
  const rank = (v: ThreadView) =>
    v.status.state === 'waiting_supervisor' && v.status.advice !== 'wait' ? 0 : v.status.state === 'waiting_student' ? 1 : 2;
  return out.sort((a, b) => rank(a) - rank(b) || a.subject.localeCompare(b.subject));
}

async function body<T>(req: Request): Promise<Partial<T>> {
  try { return ((await req.json()) ?? {}) as Partial<T>; } catch { return {}; }
}

export async function handle(req: Request, d: Deps): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api/, '') || '/';
  const owner = isOwner(req, d.env);
  const method = req.method.toUpperCase();

  try {
    if (method === 'POST' && path === '/session') {
      const { passcode } = await body<{ passcode: string }>(req);
      const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
      if (rateLimited(`login:${ip}`, d.now().getTime(), 10)) return json({ error: 'too_many_attempts' }, 429);
      if (!d.env.passcode || typeof passcode !== 'string' || !sameText(passcode, d.env.passcode)) return json({ error: 'wrong_passcode' }, 401);
      const token = sessionToken(d.env.sessionSecret, d.env.passcode);
      return json({ ok: true }, 200, { 'Set-Cookie': `mg_session=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=2592000` });
    }

    if (method === 'GET' && path === '/state') {
      // A visitor sees the inbox only when it is the public demo; the owner gets the same view with actions.
      if (!owner && !d.env.publicDemo) return json({ owner, publicDemo: false, threads: [] });
      // Visitors share one view for 30 s per warm function, so a wave of visits does not fan out to Agentboxd.
      // The owner always reads fresh. (Not a CDN cache: the CDN would serve it to the owner's cookie too.)
      const nowMs = d.now().getTime();
      let threads: ThreadView[];
      if (!owner && visitorCache && nowMs - visitorCache.at < VISITOR_CACHE_MS) threads = visitorCache.threads;
      else {
        threads = await buildState(d);
        if (!owner) visitorCache = { at: nowMs, threads };
      }
      return json({ owner, publicDemo: d.env.publicDemo, agentAddress: d.env.agentAddress, studentName: d.env.studentName, timeZone: d.env.policy.timeZone, threads });
    }

    if (method === 'POST' && path === '/try') {
      const { text } = await body<{ text: string }>(req);
      if (typeof text !== 'string' || !text.trim()) return json({ error: 'empty' }, 400);
      if (text.length > TRY_MAX_CHARS) return json({ error: 'too_long', max: TRY_MAX_CHARS }, 413);
      const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
      if (rateLimited(`try:${ip}`, d.now().getTime())) return json({ error: 'rate_limited' }, 429);
      const candidates = await d.llm.extract(text, '(pasted)');
      const { kept, rejected } = verifyItems(candidates, text);
      // Nothing is stored. Rejected items are returned so a visitor sees what the quote check removed.
      return json({ kept, rejected });
    }

    if (method === 'POST' && path === '/webhook') {
      const raw = await req.text();
      const v = verifyWebhook(d.env.webhookSecrets, req.headers.get('x-mailroom-signature'), req.headers.get('x-mailroom-timestamp'), raw);
      if (!v.ok) return json({ error: v.reason }, 401);
      const log = await syncOnce(d.api, d.llm, { inboxId: d.env.inboxId, people: people(d.env), consumer: 'webhook', since: d.env.queueSince });
      return json({ processed: log.length });
    }

    if (method === 'POST' && path === '/sync') {
      const cron = req.headers.get('authorization') === `Bearer ${d.env.cronSecret}` && !!d.env.cronSecret;
      if (!owner && !cron) return json({ error: 'owner_only' }, 403);
      const log = await syncOnce(d.api, d.llm, { inboxId: d.env.inboxId, people: people(d.env), consumer: cron ? 'cron' : 'owner', since: d.env.queueSince });
      return json({ log });
    }

    if (!owner) return json({ error: 'owner_only' }, 403);

    if (method === 'POST' && path === '/items') {
      const b = await body<{ threadId: string; itemId: string; status: 'open' | 'done' }>(req);
      if (!b.threadId || !b.itemId || (b.status !== 'open' && b.status !== 'done')) return json({ error: 'bad_request' }, 400);
      const items = await toggleItem(d.api, b.threadId, b.itemId, b.status, d.now().toISOString());
      return json({ items });
    }

    if (method === 'POST' && path === '/followup') {
      const { threadId } = await body<{ threadId: string }>(req);
      const view = (await buildState(d)).find((t) => t.id === threadId);
      if (!view || view.status.state !== 'waiting_supervisor') return json({ error: 'not_waiting' }, 409);
      const draft = await draftFollowUp(d.api, d.env.inboxId, view.id, {
        supervisorName: view.supervisor?.name ?? 'Professor',
        studentName: d.env.studentName,
        subject: view.subject,
        askedOn: localDate(view.status.since, d.env.policy.timeZone),
        status: view.status,
        doneItems: view.items.filter((i) => i.status === 'done'),
      });
      return json({ draft: { id: draft.id, text: draft.text, content_sha256: draft.content_sha256, status: draft.status } });
    }

    if (method === 'POST' && path === '/drafts/send') {
      const b = await body<{ draftId: string; sha256: string }>(req);
      if (!b.draftId || !b.sha256 || !/^[0-9a-f]{64}$/.test(b.sha256)) return json({ error: 'bad_request' }, 400);
      await approveAndSend(d.api, d.env.inboxId, b.draftId, b.sha256);
      return json({ ok: true });
    }

    if (method === 'POST' && path === '/drafts/cancel') {
      const b = await body<{ draftId: string }>(req);
      if (!b.draftId) return json({ error: 'bad_request' }, 400);
      await d.api.cancelDraft(d.env.inboxId, b.draftId);
      return json({ ok: true });
    }

    if (method === 'GET' && path === '/log.csv') {
      const threads = await buildState(d);
      const rows = logRows(threads.map((t) => ({ subject: t.subject, supervisor: t.supervisor?.name ?? '', items: t.items })), d.env.policy.timeZone);
      return new Response(toCsv(rows), {
        headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="supervision-log.csv"', 'Cache-Control': 'no-store' },
      });
    }

    return json({ error: 'not_found' }, 404);
  } catch (e) {
    const status = typeof (e as { status?: unknown }).status === 'number' ? (e as { status: number }).status : 500;
    const code = (e as { code?: string }).code ?? 'internal';
    // Never echo email content or stack traces to the client.
    return json({ error: code }, status >= 400 && status < 600 ? status : 500);
  }
}
