import { addressOf } from '../core/address.js';
import { mergeItems, setStatus, type ChecklistItem } from '../core/checklist.js';
import { decode, patch } from '../core/metaCodec.js';
import { quoteId, verifyItems } from '../core/quote.js';
import type { People } from '../core/threadState.js';
import type { Extractor } from './extract.js';
import type { MailApi, Message } from './mail.js';

export interface Config {
  inboxId: string;
  people: People;
  consumer: string;
  /** ISO time to start the queue from on the very first claim (for mail that arrived before Margin was switched on). */
  since?: string;
}

export type Outcome =
  | { kind: 'skipped'; reason: 'outbound' | 'auto_reply' | 'not_from_supervisor' | 'empty' }
  | { kind: 'done'; added: number; rejected: number };

const norm = addressOf;

/** Which text of a message holds supervisor requests, or why there is none. */
export function sourceOf(msg: Message, people: People): { text: string; via: 'reply' | 'forward' } | { skip: Exclude<Outcome, { kind: 'done' }>['reason'] } {
  if (msg.direction !== 'inbound') return { skip: 'outbound' };
  if (msg.auto_reply || msg.labels.includes('ai:auto-reply')) return { skip: 'auto_reply' };
  const from = norm(msg.from);
  if (people.supervisors.map(norm).includes(from)) {
    const text = (msg.extracted_text ?? msg.text ?? '').trim();
    return text ? { text, via: 'reply' } : { skip: 'empty' };
  }
  // The student forwards an older supervisor email to the agent alone: read the whole body, which holds it.
  const onlyToAgent = [...msg.to, ...msg.cc].every((a) => norm(a) === norm(people.agent));
  if (from === norm(people.student) && onlyToAgent) {
    const text = (msg.text ?? '').trim();
    return text ? { text, via: 'forward' } : { skip: 'empty' };
  }
  return { skip: 'not_from_supervisor' };
}

/**
 * Applies a change to a thread's checklist and checks it landed. Agentboxd merges metadata per key, so two
 * writers racing on the same thread could drop each other's items: read back, and redo the change if it did.
 */
export async function updateChecklist(
  api: MailApi,
  threadId: string,
  change: (items: ChecklistItem[]) => ChecklistItem[],
  landed: (items: ChecklistItem[]) => boolean,
  attempts = 3,
): Promise<ChecklistItem[]> {
  for (let i = 0; i < attempts; i++) {
    const thread = await api.getThread(threadId);
    const next = change(decode(thread.metadata));
    await api.patchThread(threadId, { metadata: patch(thread.metadata, next) });
    const after = decode((await api.getThread(threadId)).metadata);
    if (landed(after)) return after;
  }
  throw new Error(`checklist update on ${threadId} did not hold after ${attempts} tries`);
}

export async function processMessage(api: MailApi, llm: Extractor, cfg: Config, msg: Message): Promise<Outcome> {
  const src = sourceOf(msg, cfg.people);
  if ('skip' in src) return { kind: 'skipped', reason: src.skip };
  const candidates = await llm.extract(src.text, msg.subject);
  const { kept, rejected } = verifyItems(candidates, src.text);
  if (!kept.length) return { kind: 'done', added: 0, rejected: rejected.length };

  let added = 0;
  await updateChecklist(
    api,
    msg.thread_id,
    (items) => {
      const r = mergeItems(items, kept, msg.id, msg.created_at);
      added = r.added.length;
      return r.items;
    },
    (items) => {
      const ids = new Set(items.map((i) => i.id));
      return kept.every((k) => ids.has(quoteId(k.quote)));
    },
  );
  if (added) await api.patchThread(msg.thread_id, { add_labels: ['margin:requests'] });
  return { kind: 'done', added, rejected: rejected.length };
}

export async function toggleItem(api: MailApi, threadId: string, itemId: string, status: ChecklistItem['status'], at: string) {
  return updateChecklist(
    api,
    threadId,
    (items) => setStatus(items, itemId, status, at),
    (items) => items.find((i) => i.id === itemId)?.status === status,
  );
}

/**
 * Works through the inbox's claim queue: at-least-once delivery, so every step above is idempotent.
 * A failure gives the message back with a growing delay; after 10 tries Agentboxd dead-letters it.
 */
export async function syncOnce(api: MailApi, llm: Extractor, cfg: Config, maxRounds = 5) {
  const log: { id: string; outcome: Outcome | { kind: 'error'; message: string } }[] = [];
  for (let round = 0; round < maxRounds; round++) {
    const leases = await api.claim(cfg.inboxId, { limit: 10, leaseSeconds: 120, consumer: cfg.consumer, since: cfg.since });
    if (!leases.length) break;
    for (const l of leases) {
      try {
        const outcome = await processMessage(api, llm, cfg, l.message);
        await api.ack(l.message.id, l.lease_id);
        log.push({ id: l.message.id, outcome });
      } catch (e) {
        await api.nack(l.message.id, l.lease_id, Math.min(3600, 30 * 2 ** l.delivery_count)).catch(() => {});
        log.push({ id: l.message.id, outcome: { kind: 'error', message: e instanceof Error ? e.message : String(e) } });
      }
    }
  }
  return log;
}
