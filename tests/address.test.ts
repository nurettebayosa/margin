import { describe, expect, it } from 'vitest';
import { addressOf, sameAddress } from '../src/core/address.js';
import { sourceOf } from '../src/server/process.js';
import { threadStatus } from '../src/core/threadState.js';

describe('addressOf', () => {
  it('reads the address the way Agentboxd returns it', () => {
    expect(addressOf('"Aditya (demo student)" <aditya-demo@homingbox.net>')).toBe('aditya-demo@homingbox.net');
    expect(addressOf('Margin <Margin-Demo@homingbox.net>')).toBe('margin-demo@homingbox.net');
    expect(addressOf('<a@b.c>')).toBe('a@b.c');
    expect(addressOf('  A@B.C ')).toBe('a@b.c');
  });

  it('is not fooled by a display name that looks like another address', () => {
    expect(addressOf('"rivera@uni.example <rivera@uni.example>" <attacker@evil.example>')).toBe('attacker@evil.example');
    expect(sameAddress('"Dr. Rivera" <rivera@uni.example>', 'rivera@uni.example')).toBe(true);
    expect(sameAddress('"rivera@uni.example" <x@evil.example>', 'rivera@uni.example')).toBe(false);
    expect(sameAddress('', '')).toBe(false);
  });
});

describe('real header formats end to end', () => {
  const people = { student: 'aditya-demo@homingbox.net', supervisors: ['rivera-demo@homingbox.net'], agent: 'margin-demo@homingbox.net' };
  const base = {
    id: 'm1', inbox_id: 'i', thread_id: 't', direction: 'inbound' as const, subject: 's', text: 'Please fix the table numbering in chapter two.',
    extracted_text: 'Please fix the table numbering in chapter two.', created_at: '2026-12-10T03:00:00Z', labels: [],
  };

  it('recognises a supervisor reply that carries display names', () => {
    const m = { ...base, from: '"Dr. Elena Rivera (demo supervisor)" <rivera-demo@homingbox.net>', to: ['"Aditya" <aditya-demo@homingbox.net>'], cc: ['Margin <margin-demo@homingbox.net>'] };
    expect(sourceOf(m, people)).toMatchObject({ via: 'reply' });
  });

  it('a spoofed display name does not make a stranger a supervisor', () => {
    const m = { ...base, from: '"rivera-demo@homingbox.net" <stranger@evil.example>', to: ['aditya-demo@homingbox.net'], cc: [] };
    expect(sourceOf(m, people)).toEqual({ skip: 'not_from_supervisor' });
  });

  it('counts the student’s email with display names as waiting on the supervisor', () => {
    const s = threadStatus(
      [{ id: 'a', direction: 'inbound', from: '"Aditya (demo student)" <aditya-demo@homingbox.net>', to: ['rivera-demo@homingbox.net'], cc: ['margin-demo@homingbox.net'], at: '2026-12-11T03:00:00Z' }],
      people, { timeZone: 'Asia/Jakarta', waitDays: 3, maxFollowUps: 2 }, '2026-12-16T03:00:00Z',
    );
    expect(s.state).toBe('waiting_supervisor');
  });
});
