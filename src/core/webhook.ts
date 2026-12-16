import { createHmac, timingSafeEqual } from 'node:crypto';

// Agentboxd signs each webhook POST: X-Mailroom-Signature = hex(HMAC-SHA256(secret, "<timestamp>.<raw body>")).
// Verify against the raw body, before parsing it, and refuse timestamps more than 5 minutes off.

export const TOLERANCE_S = 300;

export type VerifyResult = { ok: true } | { ok: false; reason: 'missing' | 'stale' | 'bad_signature' };

export function sign(secret: string, timestamp: string, rawBody: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
}

export function verifyWebhook(
  secrets: string[],
  signature: string | null | undefined,
  timestamp: string | null | undefined,
  rawBody: string,
  nowS: number = Math.floor(Date.now() / 1000),
): VerifyResult {
  if (!signature || !timestamp || !/^\d+$/.test(timestamp) || !/^[0-9a-f]{64}$/i.test(signature)) return { ok: false, reason: 'missing' };
  if (Math.abs(nowS - Number(timestamp)) > TOLERANCE_S) return { ok: false, reason: 'stale' };
  const got = Buffer.from(signature.toLowerCase(), 'hex');
  // Two secrets are accepted while one is being rotated.
  for (const secret of secrets.filter(Boolean)) {
    const want = Buffer.from(sign(secret, timestamp, rawBody), 'hex');
    if (want.length === got.length && timingSafeEqual(want, got)) return { ok: true };
  }
  return { ok: false, reason: 'bad_signature' };
}
