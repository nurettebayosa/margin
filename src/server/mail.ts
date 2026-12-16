// The few Agentboxd calls Margin needs, behind an interface so tests can use a fake inbox.
// Reference: https://agentboxd.com/docs/api

import type { Metadata } from '../core/metaCodec.js';

export interface Message {
  id: string;
  inbox_id: string;
  thread_id: string;
  direction: 'inbound' | 'outbound';
  from: string;
  to: string[];
  cc: string[];
  subject: string;
  text: string | null;
  /** The new part of an inbound message, without quoted history or signature. */
  extracted_text: string | null;
  created_at: string;
  labels: string[];
  auto_reply?: boolean;
}

export interface Thread {
  id: string;
  inbox_id: string;
  subject: string;
  labels: string[];
  metadata: Metadata;
  messages: Message[];
}

export interface Lease {
  lease_id: string;
  delivery_count: number;
  message: Message;
}

export interface Draft {
  id: string;
  status: 'draft' | 'scheduled' | 'sending' | 'sent' | 'failed' | 'cancelled';
  to: string[];
  cc: string[];
  subject: string;
  text: string | null;
  thread_id: string | null;
  content_sha256: string;
}

export interface MailApi {
  listThreads(inboxId: string): Promise<Omit<Thread, 'messages'>[]>;
  getThread(threadId: string): Promise<Thread>;
  patchThread(threadId: string, body: { metadata?: Metadata; add_labels?: string[]; remove_labels?: string[] }): Promise<void>;
  /** `since` matters only on an inbox's first claim: mail older than the first claim is otherwise never claimable. */
  claim(inboxId: string, opts: { limit: number; leaseSeconds: number; consumer: string; since?: string }): Promise<Lease[]>;
  ack(messageId: string, leaseId: string): Promise<void>;
  nack(messageId: string, leaseId: string, delaySeconds: number): Promise<void>;
  createDraft(inboxId: string, body: { reply_to_message_id: string; text: string; reply_all: boolean; metadata?: Metadata }, idempotencyKey: string): Promise<Draft>;
  listDrafts(inboxId: string, threadId: string): Promise<Draft[]>;
  sendDraft(inboxId: string, draftId: string, expectedSha256: string): Promise<void>;
  cancelDraft(inboxId: string, draftId: string): Promise<void>;
}

export class MailError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) {
    super(message);
  }
}

/** A thin fetch client. Every write that sends mail carries an Idempotency-Key, so a retry never sends twice. */
export function agentboxd(apiKey: string, baseUrl = 'https://api.agentboxd.com'): MailApi {
  async function call<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${apiKey}`, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 204) return undefined as T;
    const json = (await res.json().catch(() => ({}))) as { error?: { code: string; message: string } } & T;
    if (!res.ok) throw new MailError(res.status, json.error?.code ?? 'http_error', json.error?.message ?? res.statusText);
    return json;
  }

  return {
    async listThreads(inboxId) {
      const out: Omit<Thread, 'messages'>[] = [];
      let cursor = '';
      for (let page = 0; page < 20; page++) {
        const r = await call<{ data: Omit<Thread, 'messages'>[]; next_cursor: string | null }>('GET', `/v1/inboxes/${inboxId}/threads?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
        out.push(...r.data);
        if (!r.next_cursor) break;
        cursor = r.next_cursor;
      }
      return out;
    },
    getThread: (id) => call('GET', `/v1/threads/${id}`),
    patchThread: (id, body) => call('PATCH', `/v1/threads/${id}`, body),
    async claim(inboxId, { limit, leaseSeconds, consumer, since }) {
      const r = await call<{ data: Lease[] }>('POST', `/v1/inboxes/${inboxId}/messages/claim`, { limit, lease_seconds: leaseSeconds, consumer, ...(since ? { since } : {}) });
      return r.data;
    },
    ack: (id, lease) => call('POST', `/v1/messages/${id}/ack`, { lease_id: lease }),
    nack: (id, lease, delay) => call('POST', `/v1/messages/${id}/nack`, { lease_id: lease, delay_seconds: delay }),
    createDraft: (inboxId, body, key) => call('POST', `/v1/inboxes/${inboxId}/drafts`, body, { 'Idempotency-Key': key }),
    async listDrafts(inboxId, threadId) {
      const r = await call<{ data: Draft[] }>('GET', `/v1/inboxes/${inboxId}/drafts?status=draft,scheduled&thread_id=${threadId}`);
      return r.data;
    },
    sendDraft: (inboxId, draftId, sha) => call('POST', `/v1/inboxes/${inboxId}/drafts/${draftId}/send`, { expected_content_sha256: sha }),
    cancelDraft: (inboxId, draftId) => call('POST', `/v1/inboxes/${inboxId}/drafts/${draftId}/cancel`),
  };
}
