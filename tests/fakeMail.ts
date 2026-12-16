import { createHash } from 'node:crypto';
import type { Draft, Lease, MailApi, Message, Thread } from '../src/server/mail.js';
import { MailError } from '../src/server/mail.js';

/** An in-memory inbox with Agentboxd's semantics: merged metadata, leases, drafts guarded by a content hash. */
export class FakeMail implements MailApi {
  threads = new Map<string, Thread>();
  queue: Message[] = [];
  leases = new Map<string, { messageId: string; count: number }>();
  acked = new Set<string>();
  nacked: { id: string; delay: number }[] = [];
  drafts = new Map<string, Draft & { inboxId: string; key: string }>();
  sent: Draft[] = [];
  /** Runs once, right after the next metadata write: a second writer that read earlier overwrites it (a lost update). */
  afterNextWrite: (() => void) | null = null;
  private seq = 0;

  addMessage(m: Message) {
    const t = this.threads.get(m.thread_id) ?? { id: m.thread_id, inbox_id: m.inbox_id, subject: m.subject, labels: [], metadata: {}, messages: [] };
    t.messages.push(m);
    this.threads.set(t.id, t);
    this.queue.push(m);
  }

  async listThreads(inboxId: string) {
    return [...this.threads.values()].filter((t) => t.inbox_id === inboxId).map(({ messages: _m, ...t }) => structuredClone(t));
  }
  async getThread(id: string) {
    const t = this.threads.get(id);
    if (!t) throw new MailError(404, 'not_found', id);
    return structuredClone(t);
  }
  async patchThread(id: string, body: { metadata?: Thread['metadata']; add_labels?: string[]; remove_labels?: string[] }) {
    const t = this.threads.get(id)!;
    for (const [k, v] of Object.entries(body.metadata ?? {})) {
      if (v === null) delete t.metadata[k];
      else t.metadata[k] = v;
    }
    t.labels = [...new Set([...t.labels, ...(body.add_labels ?? [])])].filter((l) => !(body.remove_labels ?? []).includes(l));
    if (body.metadata && this.afterNextWrite) { const f = this.afterNextWrite; this.afterNextWrite = null; f(); }
  }
  async claim(_inbox: string, { limit }: { limit: number }) {
    const out: Lease[] = [];
    for (const m of this.queue.filter((q) => !this.acked.has(q.id) && ![...this.leases.values()].some((l) => l.messageId === q.id)).slice(0, limit)) {
      const prev = this.nacked.filter((n) => n.id === m.id).length;
      const lease_id = `L${++this.seq}`;
      this.leases.set(lease_id, { messageId: m.id, count: prev + 1 });
      out.push({ lease_id, delivery_count: prev + 1, message: structuredClone(m) });
    }
    return out;
  }
  async ack(id: string, lease: string) {
    this.leases.delete(lease);
    this.acked.add(id);
  }
  async nack(id: string, lease: string, delay: number) {
    this.leases.delete(lease);
    this.nacked.push({ id, delay });
  }
  async createDraft(inboxId: string, body: { reply_to_message_id: string; text: string }, key: string) {
    const prior = [...this.drafts.values()].find((d) => d.key === key);
    if (prior) return prior;
    const msg = [...this.threads.values()].flatMap((t) => t.messages).find((m) => m.id === body.reply_to_message_id)!;
    const d = {
      id: `D${++this.seq}`, status: 'draft' as const, to: [msg.from], cc: msg.cc, subject: `Re: ${msg.subject}`, text: body.text,
      thread_id: msg.thread_id, content_sha256: sha(body.text), inboxId, key,
    };
    this.drafts.set(d.id, d);
    return d;
  }
  async listDrafts(inboxId: string, threadId: string) {
    return [...this.drafts.values()].filter((d) => d.inboxId === inboxId && d.thread_id === threadId && (d.status === 'draft' || d.status === 'scheduled'));
  }
  async sendDraft(_inbox: string, id: string, expected: string) {
    const d = this.drafts.get(id)!;
    if (d.content_sha256 !== expected) throw new MailError(409, 'draft_changed', 'draft changed since review');
    d.status = 'sent' as Draft['status'];
    this.sent.push(d);
  }
  async cancelDraft(_inbox: string, id: string) {
    this.drafts.get(id)!.status = 'cancelled' as Draft['status'];
  }
  editDraft(id: string, text: string) {
    const d = this.drafts.get(id)!;
    d.text = text;
    d.content_sha256 = sha(text);
  }
}

export const sha = (s: string) => createHash('sha256').update(s).digest('hex');
