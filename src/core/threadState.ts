import { addressOf } from './address.js';
import { nthWorkingDayAfter, workingDaysSince } from './workdays.js';

export interface ThreadMsg {
  id: string;
  direction: 'inbound' | 'outbound';
  from: string;
  to: string[];
  cc: string[];
  /** ISO time, UTC. */
  at: string;
  /** Out-of-office and other automatic replies: never count as an answer. */
  autoReply?: boolean;
}

export interface People {
  student: string;
  supervisors: string[];
  /** The agent's own inbox address. */
  agent: string;
}

export interface Policy {
  timeZone: string;
  /** Working days to wait before a follow-up is suggested. */
  waitDays: number;
  /** After this many follow-ups with no answer, suggest asking in person instead of writing again. */
  maxFollowUps: number;
  holidays?: ReadonlySet<string>;
}

export type ThreadStatus =
  | { state: 'idle' }
  | { state: 'waiting_student'; since: string; replyId: string }
  | {
      state: 'waiting_supervisor';
      since: string;
      askId: string;
      /** Follow-ups already sent since the supervisor last wrote. */
      followUps: number;
      workingDaysWaited: number;
      /** Local date on which a follow-up becomes polite. */
      followUpOn: string;
      advice: 'wait' | 'follow_up' | 'ask_in_person';
    };

const norm = addressOf;

export function threadStatus(msgs: ThreadMsg[], people: People, policy: Policy, nowIso: string): ThreadStatus {
  const sup = new Set(people.supervisors.map(norm));
  const student = norm(people.student);
  const agent = norm(people.agent);

  let last: { kind: 'ask' | 'reply'; msg: ThreadMsg } | null = null;
  let asksSinceReply = 0;
  let firstAskSinceReply: ThreadMsg | null = null;

  const ordered = [...msgs].sort((a, b) => a.at.localeCompare(b.at));
  for (const m of ordered) {
    if (m.autoReply) continue;
    const from = norm(m.from);
    const recipients = [...m.to, ...m.cc].map(norm);
    if (sup.has(from)) {
      last = { kind: 'reply', msg: m };
      asksSinceReply = 0;
      firstAskSinceReply = null;
      continue;
    }
    const fromStudentSide = from === student || (from === agent && m.direction === 'outbound');
    if (fromStudentSide && recipients.some((r) => sup.has(r))) {
      last = { kind: 'ask', msg: m };
      if (asksSinceReply === 0) firstAskSinceReply = m;
      asksSinceReply++;
    }
  }

  if (!last) return { state: 'idle' };
  if (last.kind === 'reply') return { state: 'waiting_student', since: last.msg.at, replyId: last.msg.id };

  const holidays = policy.holidays ?? new Set<string>();
  const since = firstAskSinceReply!.at;
  const followUps = asksSinceReply - 1;
  // Count from the latest ask: a follow-up restarts the polite wait.
  const waited = workingDaysSince(last.msg.at, nowIso, policy.timeZone, holidays);
  const followUpOn = nthWorkingDayAfter(last.msg.at, policy.waitDays, policy.timeZone, holidays);
  const advice = waited < policy.waitDays ? 'wait' : followUps >= policy.maxFollowUps ? 'ask_in_person' : 'follow_up';
  return { state: 'waiting_supervisor', since, askId: last.msg.id, followUps, workingDaysWaited: waited, followUpOn, advice };
}
