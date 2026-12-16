// LIVE=1 npx vitest run scripts/eval.live.test.ts — runs the real extractor and the quote gate on eval/emails.ts
// and writes eval/results.json. One Gemini call per email (12 calls on the free tier).
import { readFileSync, writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { CASES } from '../eval/emails.js';
import { verifyItems } from '../src/core/quote.js';
import { gemini } from '../src/server/extract.js';

const norm = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();

it('measures the extractor on the labelled set', async () => {
  const llm = gemini(readFileSync('../.secrets/gemini_key', 'utf8').trim());
  const rows = [];
  let want = 0, found = 0, kept = 0, matched = 0, leaks = 0, rejected = 0;
  for (const c of CASES) {
    const items = await llm.extract(c.body, c.subject);
    const v = verifyItems(items, c.body);
    const quotes = v.kept.map((k) => norm(k.quote));
    const hit = c.want.filter((w) => quotes.some((q) => q.includes(norm(w))));
    const useful = v.kept.filter((k) => c.want.some((w) => norm(k.quote).includes(norm(w))));
    const leaked = c.avoid.filter((a) => quotes.some((q) => q.includes(norm(a))));
    want += c.want.length; found += hit.length; kept += v.kept.length; matched += useful.length;
    leaks += leaked.length; rejected += v.rejected.length;
    rows.push({
      id: c.id,
      want: c.want.length, found: hit.length, missed: c.want.filter((w) => !hit.includes(w)),
      kept: v.kept.map((k) => ({ task: k.task, quote: k.quote })),
      extra: v.kept.filter((k) => !useful.includes(k)).map((k) => k.quote),
      leaked, rejected: v.rejected.map((r) => ({ quote: r.item.quote, reason: r.reason })),
    });
    console.log(`${c.id.padEnd(22)} found ${hit.length}/${c.want.length}  kept ${v.kept.length}  rejected ${v.rejected.length}  leaked ${leaked.length}`);
  }
  const summary = {
    date: new Date().toISOString().slice(0, 10),
    model: 'gemini-3.1-flash-lite (fallback gemini-flash-lite-latest), temperature 0',
    emails: CASES.length, requests: want, found, recall: +(found / want).toFixed(3),
    kept, keptMatchingARequest: matched, precision: kept ? +(matched / kept).toFixed(3) : 1,
    avoidPhrasesQuoted: leaks, rejectedByQuoteGate: rejected,
  };
  console.log(JSON.stringify(summary, null, 1));
  writeFileSync('eval/results.json', JSON.stringify({ summary, rows }, null, 2) + '\n');
});
