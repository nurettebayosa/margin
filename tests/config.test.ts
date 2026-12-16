import { describe, expect, it } from 'vitest';
import { readEnv } from '../src/server/config.js';

const full = {
  AGENTBOXD_API_KEY: 'mr_x', GEMINI_API_KEY: 'g', AGENTBOXD_INBOX_ID: 'ib', AGENT_ADDRESS: 'a@homingbox.net',
  STUDENT_EMAIL: 's@x', STUDENT_NAME: 'S', SUPERVISORS: '[{"email":"r@u","name":"Dr. R"}]',
  OWNER_PASSCODE: 'p', SESSION_SECRET: 'x'.repeat(32), HOLIDAYS: '2026-12-25, nope',
};

describe('readEnv', () => {
  it('reads a full configuration with defaults', () => {
    const { env } = readEnv(full);
    expect(env.policy).toMatchObject({ timeZone: 'Asia/Jakarta', waitDays: 3, maxFollowUps: 2 });
    expect([...env.policy.holidays!]).toEqual(['2026-12-25']);
    expect(env.supervisors[0]!.name).toBe('Dr. R');
  });

  it('names everything missing or malformed', () => {
    expect(() => readEnv({ ...full, GEMINI_API_KEY: '', SUPERVISORS: '[{"email":"r@u"}]', SESSION_SECRET: 'short' })).toThrow(
      /GEMINI_API_KEY.*SUPERVISORS.*SESSION_SECRET/,
    );
  });
});
