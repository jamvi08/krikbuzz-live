/** null when absent, so callers can tell "no since" from "since 0". */
export function parseSince(raw: string | null | undefined): number | null | 'invalid' {
  if (raw === null || raw === undefined || raw === '') return null;
  if (!/^\d{1,9}$/.test(raw)) return 'invalid';
  return Number(raw);
}
