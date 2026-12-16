// Every checklist item must quote the supervisor's own words. A model may paraphrase or invent a
// request; this module keeps an item only if its quote really occurs in the email, and says where.

export interface CandidateItem {
  /** What the student has to do, in the student's words. */
  task: string;
  /** The supervisor's sentence the task comes from, copied from the email. */
  quote: string;
}

export interface VerifiedItem extends CandidateItem {
  /** Where the quote sits in the source text (original indices, end exclusive). */
  start: number;
  end: number;
}

export type RejectReason = 'empty' | 'too_short' | 'not_in_source' | 'duplicate';

export interface Rejected {
  item: CandidateItem;
  reason: RejectReason;
}

const MIN_QUOTE = 8;

const FOLD: Record<string, string> = {
  '‘': "'", '’': "'", '‚': "'", '′': "'",
  '“': '"', '”': '"', '„': '"', '″': '"',
  '–': '-', '—': '-', '−': '-',
  '…': '...',
};

/**
 * Folds typography, case and whitespace so a quote copied by a model still matches the email.
 * Returns the folded text and, for each folded character, the index of the original character.
 */
export function fold(text: string): { s: string; map: number[] } {
  let s = '';
  const map: number[] = [];
  let lastSpace = true; // drops leading whitespace
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (/\s/.test(ch) || ch === ' ' || ch === '>') {
      // '>' is the quote marker of plain-text replies; treat it like whitespace
      if (!lastSpace) { s += ' '; map.push(i); lastSpace = true; }
      continue;
    }
    const rep = (FOLD[ch] ?? ch).toLowerCase();
    for (const r of rep) { s += r; map.push(i); }
    lastSpace = false;
  }
  if (s.endsWith(' ')) { s = s.slice(0, -1); map.pop(); }
  return { s, map };
}

/** Trims punctuation a model tends to add or drop around a quoted sentence. */
function core(folded: string): string {
  return folded.replace(/^["'\s]+|["'.,;:!?\s]+$/g, '');
}

export function verifyItems(items: CandidateItem[], source: string): { kept: VerifiedItem[]; rejected: Rejected[] } {
  const src = fold(source);
  const kept: VerifiedItem[] = [];
  const rejected: Rejected[] = [];
  const seen = new Set<string>();

  for (const item of items) {
    const q = core(fold(item.quote ?? '').s);
    if (!q || !item.task?.trim()) { rejected.push({ item, reason: 'empty' }); continue; }
    if (q.length < MIN_QUOTE) { rejected.push({ item, reason: 'too_short' }); continue; }
    if (seen.has(q)) { rejected.push({ item, reason: 'duplicate' }); continue; }
    const at = src.s.indexOf(q);
    if (at < 0) { rejected.push({ item, reason: 'not_in_source' }); continue; }
    seen.add(q);
    const start = src.map[at]!;
    const end = src.map[at + q.length - 1]! + 1;
    kept.push({ task: item.task.trim(), quote: source.slice(start, end), start, end });
  }
  return { kept, rejected };
}

/** A short, stable id for a quote, so the same request repeated in a later email is one item. */
export function quoteId(quote: string): string {
  const q = core(fold(quote).s);
  let h = 0x811c9dc5; // FNV-1a, 32 bit
  for (let i = 0; i < q.length; i++) {
    h ^= q.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
