import { describe, expect, it } from 'vitest';
import type { ChecklistItem } from '../src/core/checklist.js';
import { logRows, toCsv } from '../src/core/log.js';
import { decode, encode, MAX_CHUNKS, patch, TooLargeError } from '../src/core/metaCodec.js';
import { sign, verifyWebhook } from '../src/core/webhook.js';

const item = (i: number, extra: Partial<ChecklistItem> = {}): ChecklistItem => ({
  id: `id${i}`,
  task: `Task number ${i} with some words`,
  quote: `the supervisor asked for change number ${i}, written out in full so the item has some length`,
  messageId: `m${i % 3}`,
  askedAt: `2026-12-1${i % 3}T03:00:00Z`,
  status: i % 2 ? 'done' : 'open',
  ...extra,
});

describe('metadata codec', () => {
  it('round-trips and respects the 1,000-character value limit', () => {
    const items = Array.from({ length: 40 }, (_, i) => item(i));
    const meta = encode(items);
    for (const v of Object.values(meta)) if (typeof v === 'string') expect(v.length).toBeLessThanOrEqual(1000);
    expect(Object.keys(meta).length).toBeLessThanOrEqual(50);
    expect(decode(meta)).toEqual(items);
  });

  it('deletes chunks that are no longer needed', () => {
    const before = encode(Array.from({ length: 40 }, (_, i) => item(i)));
    const p = patch(before, [item(1)]);
    expect(p.mg_n).toBe(1);
    expect(p.mg_1).toBeNull();
    expect(decode({ ...before, ...p })).toEqual([item(1)]);
  });

  it('refuses a checklist too large for the metadata limits', () => {
    const huge = Array.from({ length: 400 }, (_, i) => item(i));
    expect(() => encode(huge)).toThrow(TooLargeError);
    expect(MAX_CHUNKS).toBeLessThanOrEqual(48);
  });

  it('reads a thread with no checklist as empty and rejects a broken one', () => {
    expect(decode(null)).toEqual([]);
    expect(decode({ other: 'x' })).toEqual([]);
    expect(() => decode({ mg_v: 1, mg_n: 2, mg_0: '[' })).toThrow(/missing chunk 1/);
    expect(() => decode({ mg_v: 9, mg_n: 0 })).toThrow(/version/);
  });
});

describe('webhook signature', () => {
  const body = '{"type":"message.received","data":{"id":"m1"}}';
  const now = 1_800_000_000;
  const ts = String(now - 10);

  it('accepts a correct signature, with either of two secrets during rotation', () => {
    expect(verifyWebhook(['s1'], sign('s1', ts, body), ts, body, now)).toEqual({ ok: true });
    expect(verifyWebhook(['old', 'new'], sign('new', ts, body), ts, body, now)).toEqual({ ok: true });
  });

  it('refuses a changed body, a wrong secret, an old timestamp and missing headers', () => {
    expect(verifyWebhook(['s1'], sign('s1', ts, body), ts, body + ' ', now)).toEqual({ ok: false, reason: 'bad_signature' });
    expect(verifyWebhook(['s2'], sign('s1', ts, body), ts, body, now)).toEqual({ ok: false, reason: 'bad_signature' });
    const old = String(now - 301);
    expect(verifyWebhook(['s1'], sign('s1', old, body), old, body, now)).toEqual({ ok: false, reason: 'stale' });
    expect(verifyWebhook(['s1'], null, ts, body, now)).toEqual({ ok: false, reason: 'missing' });
    expect(verifyWebhook(['s1'], 'zz', ts, body, now)).toEqual({ ok: false, reason: 'missing' });
  });
});

describe('supervision log', () => {
  it('groups requests by email, dates them locally and counts what is open', () => {
    const rows = logRows(
      [{ subject: 'Chapter 2', supervisor: 'Dr. Rivera', items: [item(0), item(3), item(1)] }],
      'Asia/Jakarta',
    );
    expect(rows.map((r) => [r.date, r.asked.length, r.open, r.done])).toEqual([
      ['2026-12-10', 2, 1, 1],
      ['2026-12-11', 1, 0, 1],
    ]);
  });

  it('writes CSV that a spreadsheet cannot run as a formula', () => {
    const csv = toCsv([{ date: '2026-12-10', supervisor: 'Dr. Rivera', subject: '=HYPERLINK("x")', asked: ['a, b', 'c'], open: 1, done: 0 }]);
    expect(csv).toBe('Date,Supervisor,Subject,Requests,Open,Done\r\n2026-12-10,Dr. Rivera,"\'=HYPERLINK(""x"")","a, b; c",1,0\r\n');
  });
});
