import type { Env, Supervisor } from './app.js';

/** Reads Margin's settings from environment variables, and names every one that is missing or malformed. */
export function readEnv(e: Record<string, string | undefined>): { env: Env; apiKey: string; geminiKey: string } {
  const missing: string[] = [];
  const need = (k: string) => {
    const v = e[k]?.trim();
    if (!v) missing.push(k);
    return v ?? '';
  };
  const apiKey = need('AGENTBOXD_API_KEY');
  const geminiKey = need('GEMINI_API_KEY');
  let supervisors: Supervisor[] = [];
  try {
    supervisors = JSON.parse(need('SUPERVISORS') || '[]') as Supervisor[];
    if (!Array.isArray(supervisors) || supervisors.some((s) => !s?.email || !s?.name)) throw new Error();
  } catch {
    missing.push('SUPERVISORS (JSON: [{"email","name"}])');
  }
  const env: Env = {
    inboxId: need('AGENTBOXD_INBOX_ID'),
    agentAddress: need('AGENT_ADDRESS'),
    studentEmail: need('STUDENT_EMAIL'),
    studentName: need('STUDENT_NAME'),
    supervisors,
    policy: {
      timeZone: e.TIME_ZONE?.trim() || 'Asia/Jakarta',
      waitDays: Number(e.WAIT_DAYS ?? 3) || 3,
      maxFollowUps: Number(e.MAX_FOLLOW_UPS ?? 2) || 2,
      holidays: new Set((e.HOLIDAYS ?? '').split(',').map((s) => s.trim()).filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s))),
    },
    passcode: e.OWNER_PASSCODE?.trim() ?? '',
    sessionSecret: e.SESSION_SECRET?.trim() ?? '',
    webhookSecrets: [e.WEBHOOK_SECRET, e.WEBHOOK_SECRET_OLD].map((s) => s?.trim() ?? '').filter(Boolean),
    cronSecret: e.CRON_SECRET?.trim() ?? '',
    publicDemo: e.PUBLIC_DEMO === 'true',
    queueSince: /^\d{4}-\d{2}-\d{2}T/.test(e.QUEUE_SINCE ?? '') ? e.QUEUE_SINCE!.trim() : undefined,
  };
  if (env.passcode && env.sessionSecret.length < 32) missing.push('SESSION_SECRET (at least 32 characters)');
  if (missing.length) throw new Error(`Margin is not configured: ${missing.join(', ')}`);
  return { env, apiKey, geminiKey };
}
