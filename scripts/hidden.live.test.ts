// LIVE=1 npx vitest run scripts/hidden.live.test.ts — the home page's "find the requests" email, three real runs.
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { verifyItems } from '../src/core/quote.js';
import { gemini } from '../src/server/extract.js';
import { HIDDEN } from '../src/ui/hidden.js';

it('finds the requests hidden in small talk', async () => {
  const llm = gemini(readFileSync('../.secrets/gemini_key', 'utf8').trim());
  const runs = await Promise.all([1, 2, 3].map(async () => verifyItems(await llm.extract(HIDDEN, 'Chapter 4'), HIDDEN)));
  writeFileSync('eval/hidden-runs.json', JSON.stringify(runs.map((r) => ({ kept: r.kept.map(({ task, quote }) => ({ task, quote })), rejected: r.rejected })), null, 1));
  for (const r of runs) expect(r.kept.length).toBeGreaterThanOrEqual(4);
});
