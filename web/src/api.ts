// Types mirror docs/API.md exactly. All times are minutes since scenario epoch.

export type Interval = [number, number];

export interface SatOrbit {
  altKm: number;
  incDeg: number;
  periodMin: number;
  betaDeg: number;
  eclipsePct: number;
}

export interface SatPower {
  solarW: number;
  busW: number;
  batteryWh: number;
  initSocPct: number;
  reservePct: number;
  payloadMaxW: number;
}

export interface SatThermal {
  envSunC: number;
  envEclipseC: number;
  cPerW: number;
  tauMin: number;
  warnC: number;
  maxC: number;
  marginC: number;
  initC: number;
}

export interface Satellite {
  id: string;
  name: string;
  labels: Record<string, string>;
  orbit: SatOrbit;
  tle: string[];
  tleAgeDays: number;
  power: SatPower;
  thermal: SatThermal;
  downlink: { rateMbps: number; storageMB: number };
}

export interface Station {
  id: string;
  name: string;
  code: string;
  lat: number;
  lon: number;
  altM: number;
  minElevDeg: number;
}

export type ContactStatus = 'ok' | 'missed';

export interface Contact {
  id: string;
  satId: string;
  stationId: string;
  aosMin: number;
  losMin: number;
  maxElevDeg: number;
  status: ContactStatus;
  capacityMB: number;
}

export interface JobSpec {
  selector: { matchLabels: Record<string, string> };
  artifact?: { baseImage?: string; deltaUri?: string };
  workload: {
    runtimeMinutes: number;
    runs: number;
    everyMinutes: number;
    releaseAfterMinutes: number;
    priority: number;
    powerWatts: number;
    outputMB: number;
    checkpointable?: boolean;
  };
  constraints?: {
    sunlightOnly?: boolean;
    maxBoardTempC?: number;
    dutyCycle?: string;
    maxPowerWatts?: number;
  };
  resilience?: Record<string, unknown>;
  downlink?: {
    priority?: string;
    maxAgeHours?: number;
    onGroundArrival?: { triggerK8sJob?: string };
  };
}

export interface OrbitalJob {
  name: string;
  state: 'active' | 'pending';
  colorIndex: number;
  spec: JobSpec;
  yaml: string;
  placedRuns: number;
  totalRuns: number;
}

export type TraceConstraint =
  | 'selector'
  | 'release'
  | 'uplink'
  | 'overlap'
  | 'sunlight'
  | 'power'
  | 'dutyCycle'
  | 'energy'
  | 'thermal'
  | 'storage'
  | 'downlink'
  | string;

export interface TraceItem {
  constraint: TraceConstraint;
  ok: boolean;
  detail: string;
}

export interface Run {
  id: string;
  jobName: string;
  runIndex: number;
  satId: string;
  colorIndex: number;
  startMin: number;
  endMin: number;
  activeSegments: Interval[];
  powerW: number;
  outputMB: number;
  deadlineMin: number;
  deliveredMin: number | null;
  late: boolean;
  frozen: boolean;
  trace: TraceItem[];
}

export interface Downlink {
  runId: string;
  contactId: string;
  satId: string;
  stationId: string;
  startMin: number;
  endMin: number;
  mb: number;
}

export interface Unplaced {
  jobName: string;
  runIndex: number;
  reason: string;
  binding: string;
}

export interface SatSeries {
  socPct: number[];
  tempC: number[];
  payloadW: number[];
}

export interface ManifestSlot {
  type: 'run' | 'downlink';
  startMin: number;
  endMin: number;
  ref: string;
}

export interface Manifest {
  satId: string;
  seq: number;
  validFromMin: number;
  validUntilMin: number;
  sha256?: string;
  modelVersion?: string;
  slots: ManifestSlot[];
}

export interface Violation {
  satId: string;
  runId: string;
  constraint: string;
  detail: string;
}

export type EventType =
  | 'AOS'
  | 'LOS'
  | 'CONTACT_MISSED'
  | 'RUN_START'
  | 'RUN_END'
  | 'GROUND_ARRIVAL'
  | 'WEBHOOK'
  | 'PLAN_UPLINKED';

export interface PlanEvent {
  tMin: number;
  type: EventType | string;
  satId: string;
  text: string;
}

export interface Plan {
  seq: number;
  state: 'proposed' | 'approved';
  createdAtMin: number;
  approvedAtMin: number | null;
  uplinkMin: Record<string, number>;
  keyId: string;
  sha256: string;
  signature: string | null;
  runs: Run[];
  downlinks: Downlink[];
  unplaced: Unplaced[];
  series: Record<string, SatSeries>;
  manifests: Record<string, Manifest>;
  violations: Violation[];
  events: PlanEvent[];
  stats: { placed: number; unplaced: number; late: number; delivered: number; computeMs: number };
}

export interface DiffEndpoint {
  satId: string;
  startMin: number;
  deliveredMin: number | null;
}

export interface DiffItem {
  runId: string;
  kind: 'moved' | 'late' | 'dropped' | 'added';
  before: DiffEndpoint | null;
  after: DiffEndpoint | null;
  deliveryDeltaMin: number | null;
}

export interface PlanDiff {
  fromSeq: number;
  toSeq: number;
  counts: { moved: number; late: number; dropped: number; added: number; unchanged: number };
  items: DiffItem[];
}

export interface Approval {
  seq: number;
  atMin: number;
  summary: string;
}

export interface Disruption {
  id: string;
  atMin: number;
  type: 'missContact' | 'stationOutage' | string;
  detail: string;
  contactIds: string[];
}

export interface AppState {
  epoch: string;
  horizonMin: number;
  modelVersion: string;
  sessionNote: string;
  satellites: Satellite[];
  stations: Station[];
  eclipses: Record<string, Interval[]>;
  contacts: Contact[];
  jobs: OrbitalJob[];
  activePlan: Plan;
  proposal: Plan | null;
  diff: PlanDiff | null;
  proposalReason?: string;
  approvals: Approval[];
  disruptions: Disruption[];
}

export interface TracksResponse {
  stepMin: number;
  tracks: Record<string, [number, number, number][]>;
}

export interface VerifyResult {
  seq: number;
  keyId: string;
  valid: boolean;
}

export interface JobTemplate {
  name: string;
  description: string;
  yaml: string;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (!res.ok) {
    const msg =
      parsed && typeof parsed === 'object' && 'error' in parsed
        ? String((parsed as { error: unknown }).error)
        : text || res.statusText;
    throw new ApiError(msg, res.status);
  }
  return parsed as T;
}

export const api = {
  state: () => request<AppState>('GET', '/state'),
  tracks: () => request<TracksResponse>('GET', '/tracks'),
  verify: () => request<VerifyResult>('GET', '/verify'),
  templates: () => request<JobTemplate[]>('GET', '/templates'),
  submitJob: (yaml: string, nowMin: number) => request<AppState>('POST', '/jobs', { yaml, nowMin }),
  deleteJob: (name: string, nowMin: number) =>
    request<AppState>('DELETE', `/jobs/${encodeURIComponent(name)}?nowMin=${nowMin.toFixed(2)}`),
  missNextPass: (satId: string, nowMin: number) =>
    request<AppState>('POST', '/disruptions', { type: 'missNextPass', satId, nowMin }),
  stationOutage: (stationId: string, hours: number, nowMin: number) =>
    request<AppState>('POST', '/disruptions', { type: 'stationOutage', stationId, hours, nowMin }),
  approve: (nowMin: number) => request<AppState>('POST', '/plan/approve', { nowMin }),
  discard: () => request<AppState>('POST', '/plan/discard'),
  reset: () => request<AppState>('POST', '/reset'),
};
