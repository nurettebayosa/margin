import { describe, expect, it } from 'vitest';
import { mergeItems, progress, setStatus } from '../src/core/checklist.js';

const A = { task: 'Move table', quote: 'move the related-work table to an appendix', start: 0, end: 10 };
const B = { task: 'Measure range', quote: 'needs a measured number, not the datasheet value', start: 0, end: 10 };

describe('mergeItems', () => {
  it('adds new items as open', () => {
    const { items, added } = mergeItems([], [A, B], 'm1', '2026-12-10T02:00:00Z');
    expect(added).toHaveLength(2);
    expect(items.every((i) => i.status === 'open' && i.messageId === 'm1')).toBe(true);
  });

  it('is idempotent: the same message twice adds nothing', () => {
    const first = mergeItems([], [A], 'm1', '2026-12-10T02:00:00Z').items;
    const again = mergeItems(first, [A], 'm1', '2026-12-10T02:00:00Z');
    expect(again.added).toEqual([]);
    expect(again.items).toEqual(first);
  });

  it('keeps the first date when a supervisor repeats a request', () => {
    const first = mergeItems([], [A], 'm1', '2026-12-10T02:00:00Z').items;
    const later = mergeItems(first, [{ ...A, quote: 'Move the related-work table to an appendix.' }, B], 'm2', '2026-12-15T02:00:00Z');
    expect(later.added.map((i) => i.task)).toEqual(['Measure range']);
    expect(later.items.find((i) => i.task === 'Move table')!.askedAt).toBe('2026-12-10T02:00:00Z');
  });
});

describe('setStatus and progress', () => {
  it('records when an item was done and forgets it when reopened', () => {
    const items = mergeItems([], [A, B], 'm1', '2026-12-10T02:00:00Z').items;
    const done = setStatus(items, items[0]!.id, 'done', '2026-12-12T09:00:00Z');
    expect(done[0]).toMatchObject({ status: 'done', doneAt: '2026-12-12T09:00:00Z' });
    expect(progress(done)).toEqual({ done: 1, total: 2 });
    const reopened = setStatus(done, items[0]!.id, 'open', '2026-12-13T09:00:00Z');
    expect(reopened[0]!.doneAt).toBeUndefined();
    expect(progress(reopened)).toEqual({ done: 0, total: 2 });
  });
});
