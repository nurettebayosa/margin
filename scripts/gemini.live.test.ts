// LIVE=1 npx vitest run scripts/gemini.live.test.ts — one real extraction, then the quote gate.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { verifyItems } from '../src/core/quote.js';
import { gemini } from '../src/server/extract.js';

const EMAIL = `Hi Aditya,

Thanks for the new draft. Overall the structure is better. A few things:

- The related-work table is too long for the main text; please move it to an appendix.
- In 3.2 you quote the reader's datasheet range. I want a measured read range, with the tag at three distances.
- Figure 4 has no axis labels.

Also, could you send me the updated timeline before Friday? We should talk about the defense date.

Best,
Elena`;

it('extracts quoted requests from a real supervisor email', async () => {
  const llm = gemini(readFileSync('../.secrets/gemini_key', 'utf8').trim());
  const t0 = Date.now();
  const items = await llm.extract(EMAIL, 'Re: Chapter 2 draft for review');
  const { kept, rejected } = verifyItems(items, EMAIL);
  console.log(Date.now() - t0, 'ms');
  console.log(JSON.stringify({ kept: kept.map((k) => [k.task, k.quote]), rejected }, null, 1));
  expect(kept.length).toBeGreaterThanOrEqual(4);
});
