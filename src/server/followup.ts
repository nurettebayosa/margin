// Follow-ups are written from a fixed template, not by a model: the student's thread never leaves for an LLM
// to write them, and the wording stays polite and predictable. The student edits the draft before approving it.

import type { ChecklistItem } from '../core/checklist.js';
import type { ThreadStatus } from '../core/threadState.js';
import type { MailApi } from './mail.js';

export interface FollowUpInput {
  supervisorName: string;
  studentName: string;
  subject: string;
  /** Local date of the email being followed up, YYYY-MM-DD. */
  askedOn: string;
  status: Extract<ThreadStatus, { state: 'waiting_supervisor' }>;
  /** Requests the student has finished since the supervisor wrote: shows progress, not pressure. */
  doneItems: ChecklistItem[];
}

function longDate(d: string): string {
  return new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
}

export function followUpText(i: FollowUpInput): string {
  const lines = [`Dear ${i.supervisorName},`, ''];
  if (i.status.followUps === 0) {
    lines.push(`I hope you are well. I am following up on my email of ${longDate(i.askedOn)} about "${i.subject}".`);
  } else {
    lines.push(`I am writing once more about my email of ${longDate(i.askedOn)} about "${i.subject}", in case it was missed.`);
  }
  if (i.doneItems.length) {
    lines.push('', 'Since your last comments I have:');
    for (const it of i.doneItems.slice(0, 5)) lines.push(`- ${it.task.replace(/\.$/, '')}.`);
  }
  lines.push('', 'Whenever you have a moment, I would be grateful for your feedback. I am also happy to come to your office hours if that is easier.', '', 'Kind regards,', i.studentName);
  return lines.join('\n');
}

/**
 * Creates the follow-up as an Agentboxd draft. Nothing is sent: the student reviews it in Margin and approves.
 * The idempotency key ties the draft to the email it follows up, so pressing the button twice makes one draft.
 */
export async function draftFollowUp(api: MailApi, inboxId: string, threadId: string, i: FollowUpInput) {
  if (i.status.advice !== 'follow_up') throw new Error(`no follow-up now: ${i.status.advice}`);
  const existing = await api.listDrafts(inboxId, threadId);
  if (existing.length) return existing[0]!;
  return api.createDraft(
    inboxId,
    { reply_to_message_id: i.status.askId, text: followUpText(i), reply_all: true, metadata: { margin: 'follow-up' } },
    `followup-${i.status.askId}`,
  );
}

/** Sends only the exact text the student saw: Agentboxd refuses with 409 if the draft changed since. */
export function approveAndSend(api: MailApi, inboxId: string, draftId: string, reviewedSha256: string) {
  return api.sendDraft(inboxId, draftId, reviewedSha256);
}
