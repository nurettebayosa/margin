/** The home page's email: four requests, none of them phrased as one. Dr. Elena Rivera and Aditya are made up. */
export const HIDDEN = `Hi Aditya,

I read chapter 4 on the train. You have come a long way since October, and the gate works nicely in the video. I was left wondering what happens when two tags pass at once. The literature review is in good shape now, so leave it alone.

Figure 4 would make more sense if I knew what the axes were. I liked the cost table.

Dr. Sato will be your second examiner. She is strict about ethics forms, and I don't think I have seen yours. I'm travelling from the 14th, so a full draft would need to reach me before then.

Best,
Elena`;

/** Gemini's answer for HIDDEN on 1 Jan 2027, the same in three runs (eval/hidden-runs.json). */
export const HIDDEN_SAVED = [
  { task: 'Explain what happens when two tags pass at once.', quote: 'I was left wondering what happens when two tags pass at once' },
  { task: 'Label the axes in Figure 4.', quote: 'Figure 4 would make more sense if I knew what the axes were' },
  { task: 'Submit your ethics form.', quote: "She is strict about ethics forms, and I don't think I have seen yours" },
  { task: 'Send a full draft before the 14th.', quote: 'a full draft would need to reach me before then' },
];

export interface Span { start: number; end: number }

/** The sentences of an email. Greetings and sign-offs, which end without a full stop, are left out. */
export function sentences(text: string): Span[] {
  const out: Span[] = [];
  for (const m of text.matchAll(/(?=\S)(?:\b(?:Dr|Prof|Mr|Ms|Mrs)\.|[^.!?\n])+[.!?]/g)) out.push({ start: m.index, end: m.index + m[0].length });
  return out;
}

/** Which requests the reader marked, and which marked sentences ask for nothing. */
export function score(picked: Span[], asks: Span[]): { caught: boolean[]; extra: Span[] } {
  const touch = (a: Span, b: Span) => a.start < b.end && a.end > b.start;
  return { caught: asks.map((a) => picked.some((p) => touch(p, a))), extra: picked.filter((p) => !asks.some((a) => touch(p, a))) };
}
