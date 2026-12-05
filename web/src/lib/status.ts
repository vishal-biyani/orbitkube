import type { AppState, Contact, Interval, Plan, SatSeries } from '../api';

export type Connectivity = 'InContact' | 'ExpectedBlackout' | 'ContactMissed';

export interface SatStatus {
  satId: string;
  connectivity: Connectivity;
  inEclipse: boolean;
  contact: Contact | null; // current ok contact
  missed: Contact | null; // current/most recent missed contact (if governing)
  nextContact: Contact | null; // next ok contact (aos > now)
  telemetryAgeMin: number | null; // since last ok contact LOS (0 while in contact)
  socPct: number | null;
  tempC: number | null;
  payloadW: number | null;
}

interface Index {
  contactsBySat: Map<string, Contact[]>;
}

const indexCache = new WeakMap<AppState, Index>();

export function indexState(st: AppState): Index {
  let idx = indexCache.get(st);
  if (idx) return idx;
  const contactsBySat = new Map<string, Contact[]>();
  for (const c of st.contacts) {
    const arr = contactsBySat.get(c.satId) ?? [];
    arr.push(c);
    contactsBySat.set(c.satId, arr);
  }
  contactsBySat.forEach((arr) => arr.sort((a, b) => a.aosMin - b.aosMin));
  idx = { contactsBySat };
  indexCache.set(st, idx);
  return idx;
}

export function inIntervals(ivs: Interval[] | undefined, t: number): boolean {
  if (!ivs) return false;
  for (const [a, b] of ivs) if (t >= a && t < b) return true;
  return false;
}

/** Linear interpolation into a 1-min series. */
export function sampleSeries(arr: number[] | undefined, t: number): number | null {
  if (!arr || arr.length === 0) return null;
  const i = Math.max(0, Math.min(arr.length - 1, t));
  const i0 = Math.floor(i);
  const i1 = Math.min(arr.length - 1, i0 + 1);
  const f = i - i0;
  return arr[i0] * (1 - f) + arr[i1] * f;
}

export function satStatus(st: AppState, satId: string, now: number, plan?: Plan | null): SatStatus {
  const contacts = indexState(st).contactsBySat.get(satId) ?? [];
  let current: Contact | null = null;
  let lastStarted: Contact | null = null;
  let lastOkLos: number | null = null;
  let next: Contact | null = null;
  for (const c of contacts) {
    if (c.aosMin <= now) {
      lastStarted = c;
      if (c.status === 'ok') {
        if (now < c.losMin) current = c;
        else lastOkLos = Math.max(lastOkLos ?? -Infinity, c.losMin);
      }
    } else if (c.status === 'ok' && !next) {
      next = c;
    }
  }
  let connectivity: Connectivity = 'ExpectedBlackout';
  let missed: Contact | null = null;
  if (current) connectivity = 'InContact';
  else if (lastStarted && lastStarted.status === 'missed') {
    connectivity = 'ContactMissed';
    missed = lastStarted;
  }
  const series: SatSeries | undefined = (plan ?? st.activePlan)?.series?.[satId];
  return {
    satId,
    connectivity,
    inEclipse: inIntervals(st.eclipses[satId], now),
    contact: current,
    missed,
    nextContact: next,
    telemetryAgeMin: current ? 0 : lastOkLos !== null ? now - lastOkLos : null,
    socPct: sampleSeries(series?.socPct, now),
    tempC: sampleSeries(series?.tempC, now),
    payloadW: sampleSeries(series?.payloadW, now),
  };
}

export function fleetStatus(st: AppState, now: number): SatStatus[] {
  return st.satellites.map((s) => satStatus(st, s.id, now));
}

/** Plan lifecycle on a given sat at `now`. */
export function planStateOnSat(plan: Plan, satId: string, now: number): 'proposed' | 'awaiting' | 'active' {
  if (plan.state === 'proposed') return 'proposed';
  const up = plan.uplinkMin?.[satId];
  if (up !== undefined && up !== null && now < up) return 'awaiting';
  return 'active';
}

/** Whether the plan is a replan whose freeze interval is meaningful. */
export function hasFreeze(plan: Plan): boolean {
  return plan.state === 'proposed' || plan.seq > 1;
}
