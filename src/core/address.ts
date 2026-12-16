// Agentboxd returns addresses as they appear in the headers, display name included:
//   "Aditya (demo student)" <aditya-demo@homingbox.net>   or   Margin <margin-demo@homingbox.net>
// Every comparison in Margin goes through addressOf, so a display name never decides who wrote an email.

/** The bare, lower-cased address of a header value such as `Name <a@b.c>`, `<a@b.c>` or `a@b.c`. */
export function addressOf(value: string): string {
  const v = value.trim();
  // The address is the last <...> outside quotes: a display name may itself contain < or @.
  let inQuote = false;
  let lastOpen = -1;
  let lastClose = -1;
  for (let i = 0; i < v.length; i++) {
    const ch = v[i];
    if (ch === '\\' && inQuote) { i++; continue; }
    if (ch === '"') inQuote = !inQuote;
    else if (!inQuote && ch === '<') lastOpen = i;
    else if (!inQuote && ch === '>' && lastOpen >= 0) lastClose = i;
  }
  const bare = lastOpen >= 0 && lastClose > lastOpen ? v.slice(lastOpen + 1, lastClose) : v;
  return bare.trim().toLowerCase();
}

export function sameAddress(a: string, b: string): boolean {
  const x = addressOf(a);
  return x !== '' && x === addressOf(b);
}
