import './style.css';
import type { ChecklistItem } from '../core/checklist.js';
import { verifyItems, type Rejected } from '../core/quote.js';
import { followUpText } from '../server/followup.js';
import type { ThreadView } from '../server/app.js';
import { HIDDEN, HIDDEN_SAVED, score, sentences } from './hidden.js';

interface State {
  owner: boolean;
  publicDemo: boolean;
  agentAddress?: string;
  studentName?: string;
  timeZone?: string;
  threads: ThreadView[];
}

interface StageItem {
  n: number;
  task: string;
  quote: string;
  id?: string;
  done?: boolean;
  rejected?: Rejected['reason'];
  /** In the home page's game: whether the reader had marked this request. */
  caught?: boolean;
}

const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel)!;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

let state: State = { owner: false, publicDemo: true, threads: [] };
let openThread: string | null = null;

async function api<T>(path: string, init: RequestInit = {}): Promise<{ ok: boolean; status: number; body: T }> {
  let res: Response;
  // Offline or no answer in 40 s comes back as status 0, so every caller can say so instead of waiting for ever.
  try { res = await fetch(`/api${path}`, { credentials: 'same-origin', signal: AbortSignal.timeout(40_000), ...init, headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}) } }); }
  catch { return { ok: false, status: 0, body: null as T }; }
  let body: unknown = null;
  try { body = await res.json(); } catch { /* empty */ }
  return { ok: res.ok, status: res.status, body: body as T };
}

/* ---------- The stage: email text with highlighted quotes, tasks in the margin, wires between ---------- */

function renderStage(stage: HTMLElement, text: string, items: StageItem[], opts: { checkable?: boolean; onToggle?: (it: StageItem, done: boolean) => void } = {}) {
  const textEl = $('.mail-text', stage);
  const list = $('.tasks', stage);

  // Locate each kept quote in the text; overlapping quotes share the first highlight.
  const spans: { start: number; end: number; ns: number[] }[] = [];
  for (const it of items) {
    if (it.rejected) continue;
    const hit = verifyItems([{ task: it.task || '-', quote: it.quote }], text).kept[0];
    if (!hit) continue;
    const overlap = spans.find((s) => hit.start < s.end && hit.end > s.start);
    if (overlap) overlap.ns.push(it.n);
    else spans.push({ start: hit.start, end: hit.end, ns: [it.n] });
  }
  spans.sort((a, b) => a.start - b.start);
  let html = '';
  let at = 0;
  for (const s of spans) {
    const done = s.ns.every((n) => items.find((i) => i.n === n)?.done);
    html += esc(text.slice(at, s.start));
    html += `<span class="q${done ? ' done' : ''}" data-n="${s.ns.join(' ')}">${esc(text.slice(s.start, s.end))}<sup>${s.ns.join(',')}</sup></span>`;
    at = s.end;
  }
  html += esc(text.slice(at));
  textEl.innerHTML = html;

  list.innerHTML = items
    .map((it, i) => {
      const cls = ['task', 'enter', it.rejected ? 'rejected' : '', it.done ? 'is-done' : '', it.caught === false ? 'missed' : ''].join(' ');
      const lead = it.rejected
        ? `<span class="n" aria-hidden="true">✕</span>`
        : opts.checkable !== undefined && it.id
          ? `<input type="checkbox" class="check" data-id="${it.id}" ${it.done ? 'checked' : ''} ${opts.checkable ? '' : 'disabled title="Only the inbox owner can tick tasks"'} aria-label="Done: ${esc(it.task)}">`
          : `<span class="n">${it.n}</span>`;
      const why = it.rejected
        ? `<span class="why">${it.rejected === 'not_in_source' ? 'Removed: this quote is not in the email' : `Removed: ${it.rejected.replace(/_/g, ' ')}`}</span>`
        : it.caught === undefined ? '' : `<span class="why ${it.caught ? 'caught' : ''}">${it.caught ? 'You caught this' : 'You missed this'}</span>`;
      return `<li class="${cls}" data-n="${it.n}" style="animation-delay:${i * 70}ms">${lead}<div><div class="t">${esc(it.task)}</div><blockquote>${esc(it.quote)}</blockquote>${why}</div></li>`;
    })
    .join('');

  list.querySelectorAll<HTMLInputElement>('.check').forEach((box) =>
    box.addEventListener('change', () => {
      const it = items.find((x) => x.id === box.dataset.id);
      if (it && opts.onToggle) opts.onToggle(it, box.checked);
    }),
  );

  // Hovering a task lights its sentence and wire, and the other way round.
  const light = (n: string | null) => {
    stage.querySelectorAll('.on').forEach((e) => e.classList.remove('on'));
    if (!n) return;
    stage.querySelectorAll(`.task[data-n="${n}"], .wires path[data-n="${n}"]`).forEach((e) => e.classList.add('on'));
    stage.querySelectorAll<HTMLElement>('.q').forEach((q) => { if (q.dataset.n?.split(' ').includes(n)) q.classList.add('on'); });
  };
  stage.querySelectorAll<HTMLElement>('.task, .q').forEach((el) => {
    el.addEventListener('mouseenter', () => light(el.dataset.n!.split(' ')[0]!));
    el.addEventListener('mouseleave', () => light(null));
    el.addEventListener('focusin', () => light(el.dataset.n!.split(' ')[0]!));
  });

  // Cards slide in; measure only once they have stopped, or the wires end inside the cards.
  const svg = stage.querySelector<SVGSVGElement>('.wires');
  svg?.classList.remove('shown');
  const cards = [...list.querySelectorAll('.task')];
  let pending = cards.length;
  const settle = () => { drawWires(stage); svg?.classList.add('shown'); };
  if (!pending) settle();
  cards.forEach((c) => c.addEventListener('animationend', () => { if (--pending === 0) settle(); }, { once: true }));
  setTimeout(() => { if (pending > 0) { pending = 0; settle(); } }, 1500);
}

function drawWires(stage: HTMLElement) {
  const svg = stage.querySelector<SVGSVGElement>('.wires');
  if (!svg) return;
  const box = stage.getBoundingClientRect();
  if (box.width < 760) { svg.innerHTML = ''; return; }
  const parts: string[] = [];
  stage.querySelectorAll<HTMLElement>('.task:not(.rejected)').forEach((task) => {
    const n = task.dataset.n!;
    const q = [...stage.querySelectorAll<HTMLElement>('.q')].find((e) => e.dataset.n?.split(' ').includes(n));
    if (!q) return;
    const rects = q.getClientRects();
    const last = rects[rects.length - 1];
    if (!last) return;
    const tr = task.getBoundingClientRect();
    const pane = q.closest('.pane')!.getBoundingClientRect();
    const x1 = pane.right - box.left;
    const y1 = last.top + last.height / 2 - box.top;
    const x2 = tr.left - box.left;
    const y2 = tr.top + 22 - box.top;
    const mid = Math.max(x1 + 24, (x1 + x2) / 2);
    parts.push(`<path data-n="${n}" d="M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}"/><circle cx="${x1}" cy="${y1}" r="3.5"/>`);
  });
  svg.innerHTML = parts.join('');
}

function stageMarkup(label: string, right = '') {
  return `<div class="stage">
    <div class="pane mail"><div class="pane-bar"><span class="pane-label">${esc(label)}</span></div><div class="mail-text"></div></div>
    <div class="pane margin"><div class="pane-bar"><span class="pane-label">Margin</span><span class="mono count">${esc(right)}</span></div><ol class="tasks"></ol></div>
    <svg class="wires" aria-hidden="true"></svg></div>`;
}

/* ---------- Try it ---------- */

function setupTry() {
  const stage = $('#try-stage');
  const ta = $<HTMLTextAreaElement>('#try-text');
  const render = $('#try-render');
  const run = $<HTMLButtonElement>('#try-run');
  const reset = $<HTMLButtonElement>('#try-reset');
  const empty = $('#try-empty');
  const count = $('#try-count');
  const guess = $('#try-guess');
  const say = $('#guess-say');
  const check = $<HTMLButtonElement>('#guess-check');
  ta.value = HIDDEN;

  // The page opens as a small game: mark the sentences that ask for something, then compare with
  // a saved real run of the extractor. "Use your own email" switches to the live model.
  const all = sentences(HIDDEN);
  const picked = new Set<number>();
  const play = () => {
    picked.clear();
    stage.dataset.mode = 'guess';
    ta.hidden = true; render.hidden = false; reset.hidden = false; empty.hidden = true; guess.hidden = false;
    $('.tasks', stage).innerHTML = ''; $('.wires', stage).innerHTML = '';
    count.textContent = '';
    say.textContent = '';
    $('#try-note').hidden = true; $('#guess-again').hidden = true;
    let html = '', at = 0;
    all.forEach((s, i) => {
      html += esc(HIDDEN.slice(at, s.start)) + `<span class="s" role="checkbox" tabindex="0" aria-checked="false" data-i="${i}">${esc(HIDDEN.slice(s.start, s.end))}</span>`;
      at = s.end;
    });
    render.innerHTML = html + esc(HIDDEN.slice(at));
    render.querySelectorAll<HTMLElement>('.s').forEach((el) => {
      const toggle = () => {
        const i = Number(el.dataset.i);
        if (!picked.delete(i)) picked.add(i);
        el.setAttribute('aria-checked', String(picked.has(i)));
        count.textContent = picked.size ? `${picked.size} marked` : '';
        say.textContent = '';
      };
      el.addEventListener('click', toggle);
      el.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggle(); } });
    });
  };
  const reveal = (played: boolean) => {
    const asks = verifyItems(HIDDEN_SAVED, HIDDEN).kept;
    const r = score([...picked].map((i) => all[i]!), asks);
    const n = r.caught.filter(Boolean).length;
    stage.dataset.mode = 'read';
    guess.hidden = true;
    count.textContent = played ? `You caught ${n} of ${asks.length}` : `${asks.length} found`;
    renderStage(stage, HIDDEN, asks.map((k, i) => ({ n: i + 1, task: k.task, quote: k.quote, ...(played ? { caught: r.caught[i]! } : {}) })));
    const extra = r.extra.length ? ` You also marked ${r.extra.length === 1 ? 'a sentence that asks' : `${r.extra.length} sentences that ask`} for nothing.` : '';
    $('#try-note-text').textContent = `${played ? extra : ''} Margin’s answers are a saved run of Gemini on this made-up email.`.trim();
    $('#try-note').hidden = false; $('#guess-again').hidden = false;
  };
  check.addEventListener('click', () => {
    if (!picked.size) { say.textContent = 'Mark at least one sentence in the email first.'; $('.s', render).focus(); return; }
    reveal(true);
    count.focus();
  });
  $('#guess-show').addEventListener('click', () => { reveal(false); count.focus(); });
  $('#guess-again').addEventListener('click', () => { play(); $('.s', render).focus(); });
  play();

  const edit = () => {
    stage.dataset.mode = 'edit'; guess.hidden = true;
    ta.hidden = false; render.hidden = true; reset.hidden = true; empty.hidden = false;
    $('.tasks', stage).innerHTML = ''; count.textContent = '';
    $('.wires', stage).innerHTML = '';
    $('#try-note').hidden = true;
    ta.focus();
  };
  reset.addEventListener('click', edit);

  run.addEventListener('click', async () => {
    const text = ta.value.trim();
    if (!text) { empty.querySelector('p')!.textContent = 'Paste an email first, then press the button.'; ta.focus(); return; }
    run.disabled = true; run.textContent = 'Reading…';
    const r = await api<{ kept: { task: string; quote: string }[]; rejected: Rejected[]; error?: string }>('/try', { method: 'POST', body: JSON.stringify({ text }) });
    run.disabled = false; run.textContent = 'Find the requests';
    if (!r.ok) {
      const msg = r.status === 429 ? 'Too many tries from here. Wait a few minutes.' : r.status === 413 ? 'That email is too long for the demo (6,000 characters).' : r.status === 0 ? 'No answer. Check your connection, then try again.' : 'The model did not answer. Try again in a moment.';
      empty.querySelector('p')!.textContent = msg;
      return;
    }
    const items: StageItem[] = [
      ...r.body.kept.map((k, i) => ({ n: i + 1, task: k.task, quote: k.quote })),
      ...r.body.rejected.map((x, i) => ({ n: 100 + i, task: x.item.task ?? '', quote: x.item.quote ?? '', rejected: x.reason })),
    ];
    stage.dataset.mode = 'read';
    ta.hidden = true; render.hidden = false; reset.hidden = false; empty.hidden = true;
    const nRej = r.body.rejected.length;
    count.textContent = `${r.body.kept.length} found${nRej ? ` · ${nRej} removed` : ''}`;
    if (!items.length) { empty.hidden = false; empty.querySelector('p')!.textContent = 'No requests in this email.'; }
    renderStage(stage, ta.value.trim(), items);
  });
}

/* ---------- Demo inbox ---------- */

const ICON = {
  you: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  wait: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 8v4.5l3 2"/></svg>',
  due: '<svg viewBox="0 0 24 24"><path d="M4 7l8 6 8-6"/><rect x="4" y="5" width="16" height="14" rx="2"/></svg>',
  person: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="3.5"/><path d="M5 20c1-4 4-6 7-6s6 2 7 6"/></svg>',
};

function day(iso: string, withWeekday = false) {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T12:00:00Z`) : new Date(iso);
  const tz = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? 'UTC' : state.timeZone;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(withWeekday ? { weekday: 'short' } : {}), timeZone: tz });
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

function sentence(t: ThreadView): { cls: keyof typeof ICON; say: string } {
  const who = t.supervisor?.name ?? 'Your supervisor';
  const s = t.status;
  if (s.state === 'waiting_student') {
    const left = t.progress.total - t.progress.done;
    return { cls: 'you', say: left ? `${who} replied on ${day(s.since)}. ${plural(left, 'request')} left for you.` : `${who} replied on ${day(s.since)}. Everything is done: time to write back.` };
  }
  if (s.state === 'waiting_supervisor') {
    if (s.advice === 'ask_in_person') return { cls: 'person', say: `No reply after ${plural(s.followUps, 'follow-up')}. Better to ask ${who} in person.` };
    if (s.advice === 'follow_up') return { cls: 'due', say: `No reply from ${who} for ${plural(s.workingDaysWaited, 'working day')}. A polite follow-up is due.` };
    return { cls: 'wait', say: `You wrote to ${who} ${s.workingDaysWaited ? `${plural(s.workingDaysWaited, 'working day')} ago` : 'today'}. Give it until ${day(s.followUpOn, true)}.` };
  }
  return { cls: 'wait', say: 'Nothing to do.' };
}

function renderThreads() {
  const ul = $('#threads');
  if (!state.publicDemo && !state.owner) {
    ul.innerHTML = '<li class="note">This inbox is private. Sign in as its owner to see it.</li>';
    return;
  }
  if (!state.threads.length) {
    ul.innerHTML = '<li class="note">No supervision threads yet. CC the agent on an email to your supervisor.</li>';
    return;
  }
  ul.innerHTML = state.threads
    .map((t) => {
      const { cls, say } = sentence(t);
      const p = t.progress;
      const bar = p.total ? `<span class="bar" aria-hidden="true"><i style="width:${(100 * p.done) / p.total}%"></i></span><span>${p.done} of ${p.total} done</span>` : '';
      return `<li class="thread${openThread === t.id ? ' active' : ''}">
        <span class="st ${cls}" aria-hidden="true">${ICON[cls]}</span>
        <div><div class="subject">${esc(t.subject)}</div><div class="say">${esc(say)}</div><div class="meta">${bar}</div></div>
        <button type="button" class="btn small open" data-id="${t.id}" aria-expanded="${openThread === t.id}">${openThread === t.id ? 'Close' : 'Open'}</button>
      </li>`;
    })
    .join('');
  ul.querySelectorAll<HTMLButtonElement>('.open').forEach((b) =>
    b.addEventListener('click', () => {
      openThread = openThread === b.dataset.id ? null : b.dataset.id!;
      renderThreads();
      renderThreadView();
      if (openThread) $('#thread-view').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }),
  );
}

function renderThreadView() {
  const view = $('#thread-view');
  const t = state.threads.find((x) => x.id === openThread);
  if (!t) { view.hidden = true; view.innerHTML = ''; return; }
  view.hidden = false;
  const parts: string[] = [];

  const s = t.status;
  if (s.state === 'waiting_supervisor' && s.advice !== 'wait') parts.push(followUpMarkup(t));

  const bySource = new Map<string, ChecklistItem[]>();
  for (const it of t.items) bySource.set(it.messageId, [...(bySource.get(it.messageId) ?? []), it]);
  const ids = [...bySource.keys()];
  ids.forEach((mid, i) => {
    const src = t.sources[mid];
    const label = src ? `${t.supervisor?.name ?? src.from} · ${day(src.at)}` : 'Earlier email';
    const its = bySource.get(mid)!;
    parts.push(`<div data-src="${i}">${stageMarkup(label, `${its.filter((x) => x.status === 'done').length} of ${its.length} done`)}</div>`);
  });
  if (!ids.length && !parts.length) parts.push(`<p class="note">${esc(emptyThreadText(t))}</p>`);
  view.innerHTML = parts.join('');

  ids.forEach((mid, i) => {
    const holder = $(`[data-src="${i}"] .stage`, view);
    const src = t.sources[mid];
    const text = src?.text ?? '';
    // Number tasks in reading order, so 1 is the first thing the supervisor asked for.
    const pos = (q: string) => verifyItems([{ task: '-', quote: q }], text).kept[0]?.start ?? Number.MAX_SAFE_INTEGER;
    const ordered = [...bySource.get(mid)!].sort((a, b) => pos(a.quote) - pos(b.quote));
    const items: StageItem[] = ordered.map((it, k) => ({ n: k + 1, id: it.id, task: it.task, quote: it.quote, done: it.status === 'done' }));
    renderStage(holder, text || items.map((x) => x.quote).join('\n\n'), items, {
      checkable: state.owner,
      onToggle: async (it, done) => {
        const r = await api<{ items: ChecklistItem[] }>('/items', { method: 'POST', body: JSON.stringify({ threadId: t.id, itemId: it.id, status: done ? 'done' : 'open' }) });
        if (r.ok) { t.items = r.body.items; t.progress = { done: r.body.items.filter((x) => x.status === 'done').length, total: r.body.items.length }; renderThreads(); renderThreadView(); }
      },
    });
  });
  wireFollowUp(t);
}

/** What a thread with no stored requests says: who is waiting on whom, and when Margin will step in. */
function emptyThreadText(t: ThreadView): string {
  const who = t.supervisor?.name ?? 'Your supervisor';
  const s = t.status;
  if (s.state === 'waiting_supervisor') {
    return `You wrote on ${day(s.since, true)}. ${who} has not replied yet: ${plural(s.workingDaysWaited, 'working day')} so far. `
      + `If there is still no reply, Margin drafts a polite follow-up on ${day(s.followUpOn, true)}, and sends it only after you approve it.`;
  }
  if (s.state === 'waiting_student') return `${who} replied on ${day(s.since, true)}. Nothing in that reply was a request.`;
  return 'No requests stored on this thread yet.';
}

function followUpMarkup(t: ThreadView): string {
  const s = t.status;
  if (s.state !== 'waiting_supervisor') return '';
  if (s.advice === 'ask_in_person') {
    return `<div class="draft"><h3>Ask in person</h3><p class="fine">${plural(s.followUps, 'follow-up')} already went unanswered. Another email is unlikely to help: go to office hours, or ask the department office when ${esc(t.supervisor?.name ?? 'your supervisor')} is in.</p></div>`;
  }
  if (t.draft) {
    return `<div class="draft" data-draft="${t.draft.id}" data-sha="${t.draft.content_sha256}"><h3>Follow-up draft, waiting for you</h3><pre>${esc(t.draft.text ?? "")}</pre>
      <div class="row"><button type="button" class="btn primary" data-act="send">Approve and send this text</button><button type="button" class="btn" data-act="cancel">Discard</button></div>
      <p class="fine">Sent only if the draft is exactly the text above (checked by its SHA-256 on Agentboxd).</p></div>`;
  }
  const preview = followUpText({
    supervisorName: t.supervisor?.name ?? 'Professor',
    studentName: state.studentName ?? 'Student',
    subject: t.subject.replace(/^re:\s*/i, ''),
    askedOn: new Date(s.since).toLocaleDateString('en-CA', { timeZone: state.timeZone }),
    status: s,
    doneItems: t.items.filter((i) => i.status === 'done'),
  });
  return `<div class="draft"><h3>A polite follow-up, ready to review</h3><pre>${esc(preview)}</pre>
    <div class="row"><button type="button" class="btn warn" data-act="draft" ${state.owner ? '' : 'disabled'}>Put it in drafts</button>
    ${state.owner ? '' : '<span class="fine">Only the inbox owner can create and send it.</span>'}</div>
    <p class="fine">Written from a fixed template, not by a model. Nothing is sent until you approve it.</p></div>`;
}

function wireFollowUp(t: ThreadView) {
  const view = $('#thread-view');
  view.querySelectorAll<HTMLButtonElement>('[data-act]').forEach((b) =>
    b.addEventListener('click', async () => {
      b.disabled = true;
      const box = b.closest<HTMLElement>('.draft')!;
      if (b.dataset.act === 'draft') {
        const r = await api<{ draft: ThreadView['draft'] }>('/followup', { method: 'POST', body: JSON.stringify({ threadId: t.id }) });
        if (r.ok) { t.draft = r.body.draft; renderThreadView(); } else b.disabled = false;
      } else if (b.dataset.act === 'send') {
        const r = await api('/drafts/send', { method: 'POST', body: JSON.stringify({ draftId: box.dataset.draft, sha256: box.dataset.sha }) });
        box.innerHTML = r.ok ? '<p class="ok">Sent. Margin starts counting again from today.</p>' : r.status === 409 ? '<p class="error">The draft changed after you read it, so nothing was sent. Reload to review the new text.</p>' : '<p class="error">Not sent. Try again.</p>';
        if (r.ok) setTimeout(load, 1500);
      } else if (b.dataset.act === 'cancel') {
        const r = await api('/drafts/cancel', { method: 'POST', body: JSON.stringify({ draftId: box.dataset.draft }) });
        if (r.ok) { t.draft = null; renderThreadView(); } else b.disabled = false;
      }
    }),
  );
}

/* ---------- Header, sign in, load ---------- */

function renderWho() {
  const who = $('#who');
  const addr = state.agentAddress ? `<span class="chip" title="The agent's inbox"><span class="dot"></span>${esc(state.agentAddress)}</span>` : '';
  who.innerHTML = state.owner
    ? `${addr}<button type="button" class="btn small" id="sync-btn">Check mail now</button>`
    : `${addr}<button type="button" class="btn small" id="sign-in-btn">Sign in</button>`;
  document.getElementById('sign-in-btn')?.addEventListener('click', openSignIn);
  const sync = document.getElementById('sync-btn') as HTMLButtonElement | null;
  sync?.addEventListener('click', async () => {
    sync.disabled = true; sync.textContent = 'Checking…';
    const r = await api<{ log: unknown[] }>('/sync', { method: 'POST' });
    sync.textContent = r.ok ? `${r.body.log.length} new` : 'Try again';
    setTimeout(load, 900);
  });
}

function openSignIn(e?: Event) {
  e?.preventDefault();
  const dlg = $<HTMLDialogElement>('#sign-in');
  $('#sign-in-error').hidden = true;
  dlg.showModal();
}

function setupSignIn() {
  const dlg = $<HTMLDialogElement>('#sign-in');
  $('#sign-in-link').addEventListener('click', openSignIn);
  $('#sign-in-cancel').addEventListener('click', () => dlg.close());
  $<HTMLFormElement>('#sign-in-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $<HTMLButtonElement>('#sign-in-form button[type=submit]');
    btn.disabled = true; btn.textContent = 'Signing in…';
    const r = await api('/session', { method: 'POST', body: JSON.stringify({ passcode: $<HTMLInputElement>('#passcode').value }) });
    if (r.ok) { await load(); dlg.close(); btn.disabled = false; btn.textContent = 'Sign in'; return; }
    btn.disabled = false; btn.textContent = 'Sign in';
    const err = $('#sign-in-error');
    err.textContent = r.status === 429 ? 'Too many attempts. Wait ten minutes.' : 'That passcode is not right.';
    err.hidden = false;
  });
}

async function load() {
  const r = await api<State>('/state');
  if (!r.ok) {
    $('#threads').innerHTML = `<li class="note">${r.status === 503 ? 'The server is not configured yet.' : 'Could not read the inbox right now.'}</li>`;
    return;
  }
  state = r.body;
  renderWho();
  renderThreads();
  renderThreadView();
}

let raf = 0;
window.addEventListener('resize', () => {
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(() => document.querySelectorAll<HTMLElement>('.stage').forEach(drawWires));
});

setupTry();
setupSignIn();
void document.fonts.ready.then(() => document.querySelectorAll<HTMLElement>('.stage').forEach(drawWires));
void load();
