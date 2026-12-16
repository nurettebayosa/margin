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

describe('the quote gate on the ways a model gets a quote wrong', () => {
  // A real Indonesian supervisor email from a live run on 17 Dec 2026. Gemini quoted all four requests word for
  // word; these are the mistakes the gate exists for: a translated quote, a paraphrase, a merged quote and an
  // invented request.
  const email = `Halo Aditya,

Bab 3 sudah saya baca. Tolong tambahkan diagram alir sistem di subbab 3.2, sekarang pembaca susah membayangkan alurnya. Untuk pengujian jarak baca, saya minta datanya diambil di tiga jarak, jangan cuma satu. Daftar pustaka juga masih campur gaya, samakan ke APA ya.

Kirim revisinya paling lambat Jumat depan.

Salam,
Bu Elena`;

  it('keeps the four real quotes and removes every wrong one', () => {
    const real = [
      { task: 'Add a system flowchart to 3.2', quote: 'Tolong tambahkan diagram alir sistem di subbab 3.2' },
      { task: 'Read range at three distances', quote: 'saya minta datanya diambil di tiga jarak, jangan cuma satu' },
      { task: 'Bibliography in APA', quote: 'samakan ke APA ya' },
      { task: 'Send the revision by next Friday', quote: 'Kirim revisinya paling lambat Jumat depan' },
    ];
    const wrong = [
      { task: 'translated', quote: 'Please add a system flowchart in subsection 3.2' },
      { task: 'paraphrased', quote: 'tambahkan diagram alir di bab 3.2' },
      { task: 'merged', quote: 'diambil di tiga jarak, samakan ke APA' },
      { task: 'invented', quote: 'tambahkan uji pengguna dengan sepuluh responden' },
      { task: 'date changed', quote: 'Kirim revisinya paling lambat Senin depan' },
    ];
    const { kept, rejected } = verifyItems([...real, ...wrong], email);
    expect(kept.map((k) => k.task)).toEqual(real.map((r) => r.task));
    expect(rejected.map((r) => r.item.task)).toEqual(wrong.map((w) => w.task));
  });
});
