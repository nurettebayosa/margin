// Margin keeps no database. A thread's checklist lives in that thread's own metadata on Agentboxd,
// so it is deleted with the thread. Agentboxd allows 50 keys per object and 1,000 characters per value,
// so the JSON is split across numbered keys.

import type { ChecklistItem } from './checklist.js';

export const PREFIX = 'mg';
const CHUNK = 1000;
/** 2 keys are reserved for the version and the chunk count. */
export const MAX_CHUNKS = 48;
const VERSION = 1;

export type Metadata = Record<string, string | number | boolean | null>;

export class TooLargeError extends Error {
  constructor(public readonly chars: number) {
    super(`checklist needs ${chars} characters; at most ${MAX_CHUNKS * CHUNK} fit in thread metadata`);
  }
}

export function encode(items: ChecklistItem[]): Metadata {
  const json = JSON.stringify(items);
  const n = Math.ceil(json.length / CHUNK);
  if (n > MAX_CHUNKS) throw new TooLargeError(json.length);
  const meta: Metadata = { [`${PREFIX}_v`]: VERSION, [`${PREFIX}_n`]: n };
  for (let i = 0; i < n; i++) meta[`${PREFIX}_${i}`] = json.slice(i * CHUNK, (i + 1) * CHUNK);
  return meta;
}

export function decode(meta: Metadata | null | undefined): ChecklistItem[] {
  if (!meta || meta[`${PREFIX}_v`] == null) return [];
  if (Number(meta[`${PREFIX}_v`]) !== VERSION) throw new Error(`unknown checklist version ${meta[`${PREFIX}_v`]}`);
  const n = Number(meta[`${PREFIX}_n`]);
  if (!Number.isInteger(n) || n < 0 || n > MAX_CHUNKS) throw new Error('bad chunk count');
  let json = '';
  for (let i = 0; i < n; i++) {
    const part = meta[`${PREFIX}_${i}`];
    if (typeof part !== 'string') throw new Error(`missing chunk ${i}`);
    json += part;
  }
  return n === 0 ? [] : (JSON.parse(json) as ChecklistItem[]);
}

/**
 * The PATCH body that turns `before` into the encoding of `items`.
 * Agentboxd merges metadata, so chunks that are no longer needed are set to null (deleted).
 */
export function patch(before: Metadata | null | undefined, items: ChecklistItem[]): Metadata {
  const next = encode(items);
  const oldN = Number(before?.[`${PREFIX}_n`] ?? 0) || 0;
  const newN = Number(next[`${PREFIX}_n`]);
  for (let i = newN; i < oldN; i++) next[`${PREFIX}_${i}`] = null;
  return next;
}
