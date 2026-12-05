const pad = (n: number) => String(n).padStart(2, '0');

export function epochMs(epoch: string): number {
  return Date.parse(epoch);
}

export function utcAt(epoch: string, min: number): Date {
  return new Date(epochMs(epoch) + min * 60000);
}

/** "14:32:07" */
export function hms(epoch: string, min: number): string {
  const d = utcAt(epoch, min);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

/** "14:32" */
export function hm(epoch: string, min: number): string {
  const d = utcAt(epoch, min);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** Like hm() but shows 24:00 for end-of-horizon instead of wrapping to 00:00. */
export function hmEnd(epoch: string, min: number): string {
  if (min >= 1440 && Math.abs(min - 1440) < 0.01) return '24:00';
  return hm(epoch, min);
}

/** "2026-12-05" */
export function ymd(epoch: string, min: number): string {
  const d = utcAt(epoch, min);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Duration in minutes → "2h 10m" / "12m" / "45s" */
export function dur(min: number): string {
  const sign = min < 0 ? '−' : '';
  const a = Math.abs(min);
  if (a < 1) return `${sign}${Math.round(a * 60)}s`;
  const h = Math.floor(a / 60);
  const m = Math.round(a - h * 60);
  if (h === 0) return `${sign}${m}m`;
  return `${sign}${h}h ${pad(m)}m`;
}

/** Relative to now: "in 12m" / "8m ago" */
export function rel(min: number, now: number): string {
  const d = min - now;
  if (Math.abs(d) < 0.5) return 'now';
  return d > 0 ? `in ${dur(d)}` : `${dur(-d)} ago`;
}

export function trunc(s: string | null | undefined, head = 8, tail = 6): string {
  if (!s) return '—';
  if (s.length <= head + tail + 1) return s;
  return `${s.slice(0, head)}…${s.slice(-tail)}`;
}
