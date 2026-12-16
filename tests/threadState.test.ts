import { describe, expect, it } from 'vitest';
import { threadStatus, type ThreadMsg } from '../src/core/threadState.js';
import { localDate, nthWorkingDayAfter, workingDaysSince } from '../src/core/workdays.js';

const people = { student: 'aditya@student.example', supervisors: ['rivera@uni.example', 'chen@uni.example'], agent: 'margin@homingbox.net' };
const policy = { timeZone: 'Asia/Jakarta', waitDays: 3, maxFollowUps: 2 };

let n = 0;
const msg = (from: string, at: string, extra: Partial<ThreadMsg> = {}): ThreadMsg => ({
  id: `m${++n}`,
  direction: from === people.agent ? 'outbound' : 'inbound',
  from,
  to: from === people.student || from === people.agent ? ['rivera@uni.example'] : [people.student],
  cc: [people.agent],
  at,
  ...extra,
});

describe('working days', () => {
  it('uses the local date, not UTC', () => {
    // 18:30 UTC Friday is 01:30 Saturday in Jakarta.
    expect(localDate('2026-12-11T18:30:00Z', 'Asia/Jakarta')).toBe('2026-12-12');
  });

  it('skips the weekend and holidays', () => {
    // Sent Friday 11 Dec (Jakarta). Mon 14, Tue 15 are working days; Wed 16 is a holiday here.
    const holidays = new Set(['2026-12-16']);
    expect(workingDaysSince('2026-12-11T03:00:00Z', '2026-12-14T10:00:00Z', 'Asia/Jakarta', holidays)).toBe(1);
    expect(nthWorkingDayAfter('2026-12-11T03:00:00Z', 3, 'Asia/Jakarta', holidays)).toBe('2026-12-17');
  });

  it('refuses n < 1', () => {
    expect(() => nthWorkingDayAfter('2026-12-11T03:00:00Z', 0, 'Asia/Jakarta')).toThrow(RangeError);
  });
});

describe('threadStatus', () => {
  it('is idle with no exchange with a supervisor', () => {
    expect(threadStatus([], people, policy, '2026-12-14T03:00:00Z')).toEqual({ state: 'idle' });
  });

  it('waits after the student writes, then suggests a follow-up on the third working day', () => {
    const t = [msg(people.student, '2026-12-11T03:00:00Z')]; // Fri
    const mon = threadStatus(t, people, policy, '2026-12-14T03:00:00Z');
    expect(mon).toMatchObject({ state: 'waiting_supervisor', advice: 'wait', workingDaysWaited: 1, followUpOn: '2026-12-16' });
    const wed = threadStatus(t, people, policy, '2026-12-16T03:00:00Z');
    expect(wed).toMatchObject({ advice: 'follow_up', workingDaysWaited: 3 });
  });

  it('ignores an out-of-office reply', () => {
    const t = [msg(people.student, '2026-12-11T03:00:00Z'), msg('rivera@uni.example', '2026-12-11T03:01:00Z', { autoReply: true })];
    expect(threadStatus(t, people, policy, '2026-12-16T03:00:00Z').state).toBe('waiting_supervisor');
  });

  it('a supervisor answer puts the ball with the student', () => {
    const t = [msg(people.student, '2026-12-11T03:00:00Z'), msg('chen@uni.example', '2026-12-12T03:00:00Z')];
    expect(threadStatus(t, people, policy, '2026-12-16T03:00:00Z')).toMatchObject({ state: 'waiting_student' });
  });

  it('counts follow-ups and stops suggesting email after the limit', () => {
    const t = [
      msg(people.student, '2026-12-01T03:00:00Z'),
      msg(people.agent, '2026-12-04T03:00:00Z'),
      msg(people.agent, '2026-12-09T03:00:00Z'),
    ];
    const s = threadStatus(t, people, policy, '2026-12-14T03:00:00Z');
    expect(s).toMatchObject({ state: 'waiting_supervisor', followUps: 2, advice: 'ask_in_person', since: '2026-12-01T03:00:00Z' });
  });

  it('does not count mail between the student and the agent only', () => {
    const t = [msg(people.student, '2026-12-11T03:00:00Z', { to: [people.agent], cc: [] })];
    expect(threadStatus(t, people, policy, '2026-12-16T03:00:00Z').state).toBe('idle');
  });
});
