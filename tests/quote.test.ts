import { describe, expect, it } from 'vitest';
import { fold, quoteId, verifyItems } from '../src/core/quote.js';

const EMAIL = `Hi Aditya,

Thanks for chapter 2. Two things before we meet:
please move the related-work table to an appendix, and
cite the 2024 survey by Okafor when you define “drift”.

Also, the RFID read range in section 3.2 needs a measured number, not the datasheet value.

Best,
Dr. Rivera`;

describe('verifyItems', () => {
  it('keeps a quote that is in the email, across a line break and curly quotes', () => {
    const { kept, rejected } = verifyItems(
      [{ task: 'Cite Okafor 2024 when defining drift', quote: 'cite the 2024 survey by Okafor when you define "drift"' }],
      EMAIL,
    );
    expect(rejected).toEqual([]);
    expect(kept).toHaveLength(1);
    expect(EMAIL.slice(kept[0]!.start, kept[0]!.end)).toBe('cite the 2024 survey by Okafor when you define “drift');
  });

  it('refuses a request the supervisor never wrote', () => {
    const { kept, rejected } = verifyItems(
      [{ task: 'Add a user study', quote: 'please add a user study with ten participants' }],
      EMAIL,
    );
    expect(kept).toEqual([]);
    expect(rejected[0]!.reason).toBe('not_in_source');
  });

  it('refuses a paraphrase even when it is close', () => {
    const { rejected } = verifyItems([{ task: 'Measure range', quote: 'the RFID range in section 3.2 needs a measured number' }], EMAIL);
    expect(rejected[0]!.reason).toBe('not_in_source');
  });

  it('refuses empty, too-short and duplicate quotes', () => {
    const { kept, rejected } = verifyItems(
      [
        { task: 'x', quote: '' },
        { task: 'x', quote: 'Thanks' },
        { task: 'Move table', quote: 'move the related-work table to an appendix' },
        { task: 'Move table again', quote: 'Move the related-work table to an appendix.' },
        { task: '', quote: 'needs a measured number' },
      ],
      EMAIL,
    );
    expect(kept.map((k) => k.task)).toEqual(['Move table']);
    expect(rejected.map((r) => r.reason)).toEqual(['empty', 'too_short', 'duplicate', 'empty']);
  });

  it('matches through plain-text reply markers', () => {
    const quoted = '> please move the related-work\n> table to an appendix';
    const { kept } = verifyItems([{ task: 'Move table', quote: 'please move the related-work table to an appendix' }], quoted);
    expect(kept).toHaveLength(1);
  });
});

describe('fold and quoteId', () => {
  it('maps every folded character back to the original', () => {
    const { s, map } = fold('  A’b…  c ');
    expect(s).toBe("a'b... c");
    expect(map).toHaveLength(s.length);
  });

  it('gives the same id to the same request written twice', () => {
    expect(quoteId('Move the table to an appendix.')).toBe(quoteId('  move the table to an appendix'));
    expect(quoteId('Move the table')).not.toBe(quoteId('Move the figure'));
  });
});
