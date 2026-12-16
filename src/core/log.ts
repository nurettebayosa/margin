// The supervision log a student attaches to the thesis: one row per supervisor email or meeting,
// what was asked, and what is still open. Dates are local to the student.

import type { ChecklistItem } from './checklist.js';
import { localDate } from './workdays.js';

export interface LogThread {
  subject: string;
  supervisor: string;
  items: ChecklistItem[];
}

export interface LogRow {
  date: string;
  supervisor: string;
  subject: string;
  asked: string[];
  open: number;
  done: number;
}

export function logRows(threads: LogThread[], timeZone: string): LogRow[] {
  const rows: LogRow[] = [];
  for (const t of threads) {
    const byMessage = new Map<string, ChecklistItem[]>();
    for (const it of t.items) byMessage.set(it.messageId, [...(byMessage.get(it.messageId) ?? []), it]);
    for (const items of byMessage.values()) {
      rows.push({
        date: localDate(items[0]!.askedAt, timeZone),
        supervisor: t.supervisor,
        subject: t.subject,
        asked: items.map((i) => i.task),
        open: items.filter((i) => i.status === 'open').length,
        done: items.filter((i) => i.status === 'done').length,
      });
    }
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date) || a.subject.localeCompare(b.subject));
}

function csvCell(v: string | number): string {
  const s = String(v);
  // A leading = + - @ would run as a formula in a spreadsheet.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(rows: LogRow[]): string {
  const head = ['Date', 'Supervisor', 'Subject', 'Requests', 'Open', 'Done'];
  const lines = rows.map((r) => [r.date, r.supervisor, r.subject, r.asked.join('; '), r.open, r.done].map(csvCell).join(','));
  return [head.join(','), ...lines].join('\r\n') + '\r\n';
}
