# Margin

**Your supervisor just asked you for four things. Can you spot them?**

> "I was left wondering what happens when two tags pass at once. The literature review is in good shape now, so leave it alone. Figure 4 would make more sense if I knew what the axes were."

Two of those sentences are work, and neither looks like a request. The [live page](https://margin-thesis.vercel.app) opens with the whole email: mark the requests yourself, then compare with Margin.

![The home page after a try: two of four requests caught, each task tied to its sentence](docs/find.png)

Margin is an email agent for final-year students writing a thesis or final project. You CC its address on
emails to your supervisor. Margin then does three things:

- It turns each reply into tasks, and ties every task to the exact sentence it came from.
- It counts the working days you have been waiting for an answer.
- When the polite wait is over, it drafts a follow-up. Nothing is sent until you approve that exact text.

Live demo: **https://margin-thesis.vercel.app** (the demo inbox and its people are made up)

Demo video (1:49): **https://youtu.be/mcUzsbhQnGI**

![Email on the left with highlighted quotes, tasks in the margin joined to them by thin lines](docs/stage.jpg)

## For judges: where each criterion lives

| Criterion | Where to look |
|---|---|
| Real problem | [Who it is for, and the problem](#who-it-is-for-and-the-problem): thesis feedback lost across long email threads, and not knowing when a follow-up is polite |
| The build | [How it works](#how-it-works), [Privacy](#privacy) and [Tests](#tests): 58 unit tests on a fake inbox with Agentboxd's semantics, safeguards checked by breaking them, and a live run through the real APIs |
| Originality | Every task quotes the sentence it came from, and a quote gate removes any task whose quote is not in the email word for word ([How often the quote gate removes something](#how-often-the-quote-gate-removes-something)) |
| The demo | The 1:49 video and [Try it](#try-it): paste any feedback on the live page, no account |

**Try it in one minute:** open https://margin-thesis.vercel.app, tap the sentences you think are requests, and press *Check my answer*. Then press *Use your own email* and paste any feedback for a live run.

## Who it is for, and the problem

Feedback on a thesis arrives as email: long, mixed with other news, often spread over several replies.
Students lose requests in those threads. Then they wait for an answer and cannot tell whether a follow-up
is polite yet or rude. Margin keeps the requests and the waiting in one place, and it never puts words in the
supervisor's mouth.

## Try it

- **On the page, no account:** find the four requests in a made-up email, then compare with a saved Gemini run (three runs gave the same four, `eval/hidden-runs.json`). Press *Use your own email*,
  paste any feedback (up to 6,000 characters), and Margin runs the model live. A task whose quote is not in the
  email is shown struck through with "Removed: this quote is not in the email". Nothing you paste is stored.
- **The demo inbox:** a real Agentboxd inbox with a made-up student (Aditya) and supervisors (Dr. Rivera,
  Dr. Chen). Open a thread to see the email, its tasks and the status in one sentence. Ticking tasks and
  sending follow-ups need the owner's passcode.

![Each task in the margin is joined by a thin line to the sentence it quotes in the email](docs/quotes.png)

## How it works

1. **Intake.** Margin's address is an [Agentboxd](https://agentboxd.com) inbox. A signed webhook wakes the
   server, which takes new mail from Agentboxd's claim/ack queue. Delivery is at least once, so every step is
   idempotent. A message that fails is handed back with a growing delay. Mail that Agentboxd's injection check
   holds back never reaches Margin.
2. **Requests, with receipts.** Gemini (`gemini-3.1-flash-lite`; after 9 s without an answer the next model is asked: `gemini-3.5-flash-lite`, then `gemini-flash-lite-latest`)
   proposes tasks, each with a quote. `verifyItems` (`src/core/quote.ts`) keeps a task only when its quote is in
   the email, character for character after folding quotes, dashes, case and spacing. Invented or paraphrased
   quotes are dropped.
3. **No database.** The checklist is stored in the email thread's own metadata on Agentboxd
   (`src/core/metaCodec.ts`, chunked under 1,000-character values). Delete the thread and the data is gone.
   Agentboxd merges metadata per key, so two writers could undo each other. Margin reads the checklist back
   after every write and writes again if its items are missing (`updateChecklist`).
4. **Waiting, counted fairly.** `threadStatus` (`src/core/threadState.ts`) counts working days in the student's
   time zone and skips holidays. It ignores out-of-office replies, both the `auto_reply` flag and the
   `ai:auto-reply` label. It also compares bare addresses, so a display name such as
   `"rivera@uni.example" <x@evil.example>` cannot pass as the supervisor.
5. **Follow-ups you approve.** The follow-up is written from a fixed template (`src/server/followup.ts`), not by
   a model, so the thread is not sent to an LLM to write it. It becomes an Agentboxd draft. *Approve* sends it
   with `expected_content_sha256`: if the draft changed after you read it, Agentboxd refuses with 409 and
   nothing is sent. After `MAX_FOLLOW_UPS` unanswered follow-ups, Margin stops suggesting email and suggests
   asking in person.
6. **Supervision log.** `GET /api/log.csv` exports every request with its date, for a logbook or report. Cells
   are escaped against spreadsheet formula injection.

## Privacy

- Only two kinds of email text reach Gemini: what you paste in "Try it", and supervisor messages sent to the
  agent. Gemini's free tier may use prompts to improve Google's products. For real student mail, use a paid
  key or another provider behind the `Extractor` interface (`src/server/extract.ts`).
- Agentboxd stores the mail (hosted in France). Its own AI processing setting decides whether it categorises
  mail with a model. Margin does not use Agentboxd's `draft-reply`, which sends mail to DeepSeek.
- A real inbox is visible only to its owner. Only an inbox explicitly marked `PUBLIC_DEMO=true` is shown to
  visitors, and only use that for made-up people.
- Sign-in and "Try it" are rate-limited per IP: 10 sign-ins and 8 runs per 10 minutes. The counters live in
  the function's memory, so each warm instance counts on its own. That is enough for a demo; a shared store
  (or Vercel's firewall rules) is the next step before real use.
- Visitors of a public demo share one inbox view for 30 seconds per warm function, so a wave of visits does not
  read the inbox each time. The owner always reads fresh.
- Known limits before real use: the owner cookie is a signature of the passcode that lasts 30 days, not a random
  session with a server-side expiry, so rotate `SESSION_SECRET` to sign everyone out. Margin trusts the From
  address of a supervisor's email; checking that it really came from them (SPF, DKIM) is left to Agentboxd's
  screening.

## Run it yourself

Requirements: Node 22.12 or newer, an Agentboxd workspace (free plan, no card), a Gemini API key.

```bash
git clone https://github.com/nurettebayosa/margin && cd margin
npm install
npm test            # 58 unit tests, no network
npm run build       # type-check + production build
```

1. In Agentboxd, create an inbox for the agent (for example `margin-yourname@homingbox.net`) and an API key.
   *Send & read* access is enough.
2. Set these environment variables (on Vercel: Project → Settings → Environment Variables):

| Variable | Example | Notes |
|---|---|---|
| `AGENTBOXD_API_KEY` | `mr_…` | |
| `AGENTBOXD_INBOX_ID` | `c81ca992-…` | The agent's inbox |
| `AGENT_ADDRESS` | `margin-yourname@homingbox.net` | |
| `STUDENT_EMAIL`, `STUDENT_NAME` | `you@student.example`, `Aditya` | |
| `SUPERVISORS` | `[{"email":"rivera@uni.example","name":"Dr. Rivera"}]` | JSON |
| `GEMINI_API_KEY` | | |
| `OWNER_PASSCODE` | a long passphrase | Unlocks ticking and sending |
| `SESSION_SECRET` | 64 random hex characters | Signs the owner cookie |
| `WEBHOOK_SECRET` | from Agentboxd | `WEBHOOK_SECRET_OLD` during rotation |
| `CRON_SECRET` | random | Lets a scheduler call `POST /api/sync` |
| `TIME_ZONE`, `WAIT_DAYS`, `MAX_FOLLOW_UPS`, `HOLIDAYS` | `Asia/Jakarta`, `3`, `2`, `2026-12-25,2027-01-01` | Optional |
| `QUEUE_SINCE` | `2026-12-01T00:00:00Z` | Optional: read mail from before the first sync |
| `PUBLIC_DEMO` | `true` | Only for a demo inbox with made-up people |

3. Deploy (`npx vercel deploy --prod`). Missing or malformed settings are named in a 503 response.
4. In Agentboxd, add a webhook to `https://<your-app>/api/webhook` for `message.received` and
   `message.enriched`. The webhook only wakes Margin; the claim queue decides what gets processed. Without
   webhooks (they need a claimed workspace), sign in and use the sync, or let a scheduler call `/api/sync` with
   `Authorization: Bearer $CRON_SECRET`.

Local development: put the same settings in `../.secrets/dev.env`, the Agentboxd key in
`../.secrets/agentboxd_setup_key` and the Gemini key in `../.secrets/gemini_key`. Keep these outside the
repository. Then run `npm run dev`, which serves `/api` from the same router against the real inbox.
`LIVE=1 npx vitest run scripts/` runs the live tests against Agentboxd and Gemini.

## Tests

58 unit tests in 10 files. They run against a fake inbox with Agentboxd's semantics: merged metadata, leases,
and drafts guarded by a hash. Several safeguards were checked by breaking them on purpose, and each break
turns a test red:

- the quote check;
- the out-of-office skip;
- the read-back after a racing writer;
- the owner gate;
- the public-demo privacy gate.

The live tests in `scripts/` use the real APIs. On 16 Dec 2026, a real supervisor reply sent through
Agentboxd became two quoted tasks in the thread's metadata. Gemini also found 4 of the 4 requests in the
sample email, including the implicit one ("Figure 4 has no axis labels").

## How often the extractor misses

`eval/emails.ts` holds 12 made-up supervisor emails with 24 labelled requests. The set includes a thanks-only
email, an injection attempt, the supervisor's own plans, an out-of-office text, an Indonesian email and a long
mixed one. `LIVE=1 npx vitest run scripts/eval.live.test.ts` runs Gemini and the quote gate on each email and
writes `eval/results.json`.

| Run (16 Dec 2026) | Requests found | Tasks kept that match a request | Unwanted text quoted |
|---|---|---|---|
| 1: first prompt (`eval/results-run1.json`) | 20 of 24 | 20 of 21 | 0 |
| 2: prompt now counts questions and indirect deadlines | 24 of 24 | 24 of 24 | 0 |

Read these numbers with care:

- One author wrote both the emails and the labels, and the set is small.
- Run 2's prompt was changed after seeing run 1's misses (two supervisor questions and "the faculty wants
  the final PDF by 15 January"), on the same set.
- One run-1 miss was a grading slip: the quote dropped an opening quotation mark. The label was fixed.

Treat this as a smoke test, not a benchmark.

### How often the quote gate removes something

Rarely, so far. In the 45 tasks Gemini proposed across both eval runs, plus two runs on 17 Dec 2026 through
the live "Try it" (an indirect English email and an Indonesian one: 10 tasks), the gate removed nothing. Every
quote was in the email word for word, the Indonesian ones included, while the tasks themselves came out in
English. The gate is there for the run where that slips. `tests/quote.test.ts` feeds it the mistakes it exists
for, on that Indonesian email: a translated quote, a paraphrase, two sentences merged into one quote, an
invented request and a changed date. It removes all five and keeps the four real quotes.

What the gate cannot catch: a task worded more strongly than its quote. In the English live run, "please
sort that out" (about citations) became the task "Fix the formatting and consistency of your citations". The
quote is real, so the task stays; the quote under it is what lets you see the stretch.

## Limits

- The eval is a smoke test: 12 emails and 24 requests, all written and labelled by one author, and run 2's prompt was tuned after seeing run 1.
- The quote gate cannot catch a task worded more strongly than its quote; the quote under each task is there so you can see the stretch.
- The demo uses Gemini's free tier, which may use prompts to improve Google's products. For real student mail, use a paid key or swap the `Extractor`.
- The demo's student and supervisors are made up; the inbox behind them is real.

<img src="docs/phone.png" alt="Margin on a phone: the thread, its tasks and the waiting status" width="640">

## Layout

```
src/core/     pure logic: quote check, checklist, working days, thread status, metadata codec, webhook signature, CSV log, addresses
src/server/   Agentboxd client, Gemini extractor, queue processing, follow-ups, the /api router, settings
src/ui/       the page (TypeScript, no framework)
api/index.ts  the Vercel function: every /api route goes to src/server/app.ts
tests/        unit tests and the fake inbox
scripts/      live tests (LIVE=1)
eval/         labelled made-up emails for the extractor, and the results of each run
```

## Credits and disclosure

Everything here was made during Syntax Hacks 2026 (from 14 Dec 2026).

- **Services:** [Agentboxd](https://agentboxd.com) (email inbox, claim/ack queue, drafts, webhooks) and
  [Google Gemini API](https://ai.google.dev) (task extraction).
- **Libraries:** [Vite](https://vite.dev), [TypeScript](https://www.typescriptlang.org),
  [Vitest](https://vitest.dev), and [Atkinson Hyperlegible Next and Mono](https://www.brailleinstitute.org/freefont/)
  by the Braille Institute (SIL Open Font License, via Fontsource).
- **AI tools:** the code, tests and docs were written with **Claude Code** (Anthropic) as the coding agent,
  directed and reviewed by the author. Gemini runs inside the product, as described above. No images or video
  were generated by AI.

MIT licence: see [LICENSE](LICENSE).
