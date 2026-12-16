import { describe, expect, it } from 'vitest';
import { decode, encode } from '../src/core/metaCodec.js';
import { threadStatus } from '../src/core/threadState.js';
import type { Extractor } from '../src/server/extract.js';
import { approveAndSend, draftFollowUp, followUpText } from '../src/server/followup.js';
import type { Message } from '../src/server/mail.js';
import { processMessage, sourceOf, syncOnce, toggleItem } from '../src/server/process.js';
import { FakeMail, sha } from './fakeMail.js';

const people = { student: 'aditya@student.example', supervisors: ['rivera@uni.example'], agent: 'margin@homingbox.net' };
const cfg = { inboxId: 'ib1', people, consumer: 'test' };

const BODY = `Thanks for chapter 2. Please move the related-work table to an appendix.
The RFID read range in section 3.2 needs a measured number, not the datasheet value.`;

let n = 0;
const message = (extra: Partial<Message> = {}): Message => ({
  id: `m${++n}`, inbox_id: 'ib1', thread_id: 't1', direction: 'inbound', from: 'rivera@uni.example', to: [people.student], cc: [people.agent],
  subject: 'Chapter 2', text: BODY, extracted_text: BODY, created_at: '2026-12-10T03:00:00Z', labels: [], ...extra,
});

/** A model that returns two real requests and one it made up. */
const llm: Extractor = {
  async extract() {
    return [
      { task: 'Move related-work table to appendix', quote: 'Please move the related-work table to an appendix.' },
      { task: 'Measure the RFID read range', quote: 'The RFID read range in section 3.2 needs a measured number' },
      { task: 'Add a user study', quote: 'Add a user study with ten participants' },
    ];
  },
};

describe('sourceOf', () => {
  it('reads supervisor replies and student forwards, and nothing else', () => {
    expect(sourceOf(message(), people)).toMatchObject({ via: 'reply' });
    expect(sourceOf(message({ from: people.student, to: [people.agent], cc: [], extracted_text: null }), people)).toMatchObject({ via: 'forward' });
    expect(sourceOf(message({ from: people.student, to: ['rivera@uni.example'] }), people)).toEqual({ skip: 'not_from_supervisor' });
    expect(sourceOf(message({ direction: 'outbound' }), people)).toEqual({ skip: 'outbound' });
    expect(sourceOf(message({ auto_reply: true }), people)).toEqual({ skip: 'auto_reply' });
    expect(sourceOf(message({ labels: ['ai:auto-reply'] }), people)).toEqual({ skip: 'auto_reply' });
    expect(sourceOf(message({ from: 'stranger@x.example' }), people)).toEqual({ skip: 'not_from_supervisor' });
  });
});

describe('processMessage', () => {
  it('stores only quoted requests in thread metadata and labels the thread', async () => {
    const api = new FakeMail();
    const m = message();
    api.addMessage(m);
    expect(await processMessage(api, llm, cfg, m)).toEqual({ kind: 'done', added: 2, rejected: 1 });
    const items = decode(api.threads.get('t1')!.metadata);
    expect(items.map((i) => i.task)).toEqual(expect.arrayContaining(['Move related-work table to appendix', 'Measure the RFID read range']));
    expect(items).toHaveLength(2);
    expect(api.threads.get('t1')!.labels).toContain('margin:requests');
  });

  it('is idempotent when a message is delivered twice', async () => {
    const api = new FakeMail();
    const m = message();
    api.addMessage(m);
    await processMessage(api, llm, cfg, m);
    const before = structuredClone(api.threads.get('t1')!.metadata);
    expect(await processMessage(api, llm, cfg, m)).toMatchObject({ added: 0 });
    expect(api.threads.get('t1')!.metadata).toEqual(before);
  });

  it('survives a second writer racing on the same thread', async () => {
    const api = new FakeMail();
    const m = message();
    api.addMessage(m);
    // A second writer read the thread before us (empty checklist) and writes right after us: our items are lost
    // until processMessage reads back, notices, and writes again.
    let overwrites = 0;
    api.afterNextWrite = () => {
      overwrites++;
      api.threads.get('t1')!.metadata = encode([]);
    };
    await processMessage(api, llm, cfg, m);
    expect(overwrites).toBe(1);
    expect(decode(api.threads.get('t1')!.metadata)).toHaveLength(2);
  });
});

describe('syncOnce', () => {
  it('acks processed mail and gives failed mail back with a delay', async () => {
    const api = new FakeMail();
    api.addMessage(message({ id: 'ok' }));
    api.addMessage(message({ id: 'bad', thread_id: 't2', subject: 'model fails on this one' }));
    const flaky: Extractor = {
      async extract(text, subject) {
        if (subject === 'model fails on this one') throw new Error('model down');
        return llm.extract(text, subject);
      },
    };
    const log = await syncOnce(api, flaky, cfg, 1);
    expect(log.find((l) => l.id === 'ok')!.outcome).toMatchObject({ kind: 'done' });
    expect(log.find((l) => l.id === 'bad')!.outcome).toMatchObject({ kind: 'error' });
    expect(api.acked.has('ok')).toBe(true);
    expect(api.nacked).toEqual([{ id: 'bad', delay: 60 }]);
  });
});

describe('toggleItem', () => {
  it('marks an item done in the stored checklist', async () => {
    const api = new FakeMail();
    const m = message();
    api.addMessage(m);
    await processMessage(api, llm, cfg, m);
    const [first] = decode(api.threads.get('t1')!.metadata);
    const items = await toggleItem(api, 't1', first!.id, 'done', '2026-12-11T03:00:00Z');
    expect(items.find((i) => i.id === first!.id)).toMatchObject({ status: 'done', doneAt: '2026-12-11T03:00:00Z' });
  });
});

describe('follow-up drafts', () => {
  const policy = { timeZone: 'Asia/Jakarta', waitDays: 3, maxFollowUps: 2 };

  function waitingThread() {
    const api = new FakeMail();
    api.addMessage(message({ id: 'ask', from: people.student, to: ['rivera@uni.example'], cc: [people.agent], created_at: '2026-12-11T03:00:00Z' }));
    const t = api.threads.get('t1')!;
    const status = threadStatus(t.messages.map((m) => ({ ...m, at: m.created_at })), people, policy, '2026-12-16T03:00:00Z');
    if (status.state !== 'waiting_supervisor') throw new Error('expected waiting');
    return { api, status };
  }

  it('writes a polite note that names the date and finished work', () => {
    const { status } = waitingThread();
    const text = followUpText({
      supervisorName: 'Dr. Rivera', studentName: 'Aditya', subject: 'Chapter 2', askedOn: '2026-12-11', status,
      doneItems: [{ id: 'a', task: 'Moved the table to the appendix', quote: '', messageId: 'm', askedAt: '', status: 'done' }],
    });
    expect(text).toContain('my email of 11 December about "Chapter 2"');
    expect(text).toContain('- Moved the table to the appendix.');
    expect(text.endsWith('Aditya')).toBe(true);
  });

  it('makes one draft, sends nothing until approved, and refuses a draft changed after review', async () => {
    const { api, status } = waitingThread();
    const input = { supervisorName: 'Dr. Rivera', studentName: 'Aditya', subject: 'Chapter 2', askedOn: '2026-12-11', status, doneItems: [] };
    const d1 = await draftFollowUp(api, 'ib1', 't1', input);
    const d2 = await draftFollowUp(api, 'ib1', 't1', input);
    expect(d2.id).toBe(d1.id);
    expect(api.sent).toEqual([]);

    const reviewed = d1.content_sha256;
    api.editDraft(d1.id, 'changed by someone else');
    await expect(approveAndSend(api, 'ib1', d1.id, reviewed)).rejects.toMatchObject({ status: 409 });
    expect(api.sent).toEqual([]);

    await approveAndSend(api, 'ib1', d1.id, sha('changed by someone else'));
    expect(api.sent).toHaveLength(1);
  });

  it('refuses to draft before the polite wait is over', async () => {
    const { api, status } = waitingThread();
    await expect(draftFollowUp(api, 'ib1', 't1', {
      supervisorName: 'x', studentName: 'y', subject: 'z', askedOn: '2026-12-11', status: { ...status, advice: 'wait' }, doneItems: [],
    })).rejects.toThrow(/no follow-up now/);
  });
});
