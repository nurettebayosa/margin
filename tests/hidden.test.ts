import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { verifyItems } from '../src/core/quote.js';
import { HIDDEN, HIDDEN_SAVED, score, sentences } from '../src/ui/hidden.js';

const asks = verifyItems(HIDDEN_SAVED, HIDDEN).kept;
const text = (s: { start: number; end: number }) => HIDDEN.slice(s.start, s.end);

describe('find the requests', () => {
  it('shows only what the real runs returned, every quote word for word', () => {
    const runs = JSON.parse(readFileSync('eval/hidden-runs.json', 'utf8'));
    expect(runs).toHaveLength(3);
    for (const run of runs) expect(run.kept).toEqual(HIDDEN_SAVED);
    expect(asks).toHaveLength(4);
  });
  it('splits the email into sentences, without breaking at "Dr."', () => {
    const all = sentences(HIDDEN).map(text);
    expect(all).toContain('Dr. Sato will be your second examiner.');
    expect(all).toContain('I read chapter 4 on the train.');
    expect(all.some((s) => /Aditya|Elena/.test(s))).toBe(false);
    expect(asks.every((a) => sentences(HIDDEN).filter((s) => s.start < a.end && s.end > a.start).length === 1)).toBe(true);
  });
  it('counts what was caught, missed and marked for nothing', () => {
    const all = sentences(HIDDEN);
    const pick = all.filter((s) => /cost table|Figure 4/.test(text(s)));
    const r = score(pick, asks);
    expect(r.caught).toEqual([false, true, false, false]);
    expect(r.extra.map(text)).toEqual(['I liked the cost table.']);
    expect(score([], asks).caught).not.toContain(true);
    expect(score(all, asks).caught).not.toContain(false);
  });
});
