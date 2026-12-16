import { quoteId, type VerifiedItem } from './quote.js';

export interface ChecklistItem {
  id: string;
  task: string;
  quote: string;
  /** The message the request was first seen in. */
  messageId: string;
  /** When that message arrived (ISO, UTC). */
  askedAt: string;
  status: 'open' | 'done';
  doneAt?: string;
}

/**
 * Adds the verified items of one message to a thread's checklist.
 * The same quote seen again (a supervisor repeating a request) stays one item and keeps its first date.
 * Running it twice with the same message changes nothing, so a redelivered webhook is harmless.
 */
export function mergeItems(
  existing: ChecklistItem[],
  incoming: VerifiedItem[],
  messageId: string,
  askedAt: string,
): { items: ChecklistItem[]; added: ChecklistItem[] } {
  const byId = new Map(existing.map((it) => [it.id, it]));
  const added: ChecklistItem[] = [];
  for (const v of incoming) {
    const id = quoteId(v.quote);
    if (byId.has(id)) continue;
    const item: ChecklistItem = { id, task: v.task, quote: v.quote, messageId, askedAt, status: 'open' };
    byId.set(id, item);
    added.push(item);
  }
  const items = [...byId.values()].sort((a, b) => a.askedAt.localeCompare(b.askedAt) || a.id.localeCompare(b.id));
  return { items, added };
}

export function setStatus(items: ChecklistItem[], id: string, status: ChecklistItem['status'], at: string): ChecklistItem[] {
  return items.map((it) => {
    if (it.id !== id) return it;
    if (status === 'done') return { ...it, status, doneAt: it.doneAt ?? at };
    const { doneAt: _drop, ...rest } = it;
    return { ...rest, status };
  });
}

export function progress(items: ChecklistItem[]): { done: number; total: number } {
  return { done: items.filter((i) => i.status === 'done').length, total: items.length };
}
