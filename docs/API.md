# OrbitKube Iteration 1 — REST API contract

Base: `http://localhost:8080/api`. All times are **minutes since scenario epoch** (float or int), `epoch` is an ISO-8601 UTC string. Horizon = 1440 min. JSON, camelCase.

The **client owns the sim clock** (`nowMin`). Server state is time-independent except where `nowMin` is passed. Events are precomputed for the whole horizon; the client shows those with `tMin <= nowMin`.

## GET /api/state
```jsonc
{
  "epoch": "2026-12-05T00:00:00Z",
  "horizonMin": 1440,
  "modelVersion": "ok-twin-0.1",
  "sessionNote": "In-memory demo session; restarting the server resets it.",
  "satellites": [{
    "id": "sar-1", "name": "SAR-1",
    "labels": {"sensor": "sar", "payload.arch": "arm64-jetson", "orbit": "SSO 18:00"},
    "orbit": {"altKm": 560, "incDeg": 97.6, "periodMin": 95.8, "betaDeg": 61.2, "eclipsePct": 0.0},
    "tle": ["1 ...", "2 ..."], "tleAgeDays": 0.0,
    "power": {"solarW": 120, "busW": 45, "batteryWh": 300, "initSocPct": 80, "reservePct": 30, "payloadMaxW": 40},
    "thermal": {"envSunC": 28, "envEclipseC": 5, "cPerW": 1.6, "tauMin": 25, "warnC": 70, "maxC": 85, "marginC": 3, "initC": 20},
    "downlink": {"rateMbps": 50, "storageMB": 32000}
  }],
  "stations": [{"id": "sval", "name": "Svalbard", "code": "SVAL", "lat": 78.23, "lon": 15.39, "altM": 500, "minElevDeg": 10}],
  "eclipses": {"sar-1": [[12.0, 47.0], [107.0, 142.0]]},          // [startMin, endMin] eclipse intervals per sat
  "contacts": [{"id": "c-0007", "satId": "sar-1", "stationId": "sval", "aosMin": 33, "losMin": 41, "maxElevDeg": 47.2,
                "status": "ok" | "missed", "capacityMB": 2625}],
  "jobs": [OrbitalJob],
  "activePlan": Plan,
  "proposal": Plan | null,
  "proposalReason": "Replan after SAR-1 @ TROL 05:27–05:34 missed" | "",
  "diff": PlanDiff | null,          // proposal vs activePlan, only when proposal != null
  "approvals": [{"seq": 2, "atMin": 312.5, "summary": "Replan after missed pass SAR-1 @ SVAL"}],
  "disruptions": [{"id": "d-1", "atMin": 300, "type": "missContact" | "stationOutage", "detail": "SAR-1 @ SVAL 05:12–05:20 missed", "contactIds": ["c-0007"]}]
}
```

### OrbitalJob
```jsonc
{
  "name": "sar-vessel-detect-v4", "state": "active" | "pending", "colorIndex": 0,
  "spec": {
    "selector": {"matchLabels": {"sensor": "sar"}},
    "artifact": {"baseImage": "preinstalled/sar-runtime:1.2", "deltaUri": "s3://models/vessel-v4.2.zst"},
    "workload": {"runtimeMinutes": 12, "runs": 8, "everyMinutes": 180, "releaseAfterMinutes": 0, "priority": 80, "powerWatts": 25, "outputMB": 1200, "checkpointable": true},
    "constraints": {"sunlightOnly": true, "maxBoardTempC": 72, "dutyCycle": "4m/10m", "maxPowerWatts": 25},
    "resilience": {"checkpointIntervalSec": 60, "onUncorrectableECC": "RollbackAndRetry", "maxRetries": 3},
    "downlink": {"priority": "P1", "maxAgeHours": 6, "onGroundArrival": {"triggerK8sJob": "ground-gpu-fusion-pipeline"}}
  },
  "yaml": "apiVersion: orbitkube.io/v1alpha1\nkind: OrbitalJob\n...",
  "placedRuns": 7, "totalRuns": 8
}
```
Run `i` is released at `releaseAfterMinutes + i*everyMinutes`. Duty cycle `"Am/Wm"`: run executes A minutes active then W−A idle, repeating, until `runtimeMinutes` of active time accrue (so wall-clock span ≥ runtime). Omitted = continuous.

### Plan
```jsonc
{
  "seq": 3, "state": "proposed" | "approved",
  "createdAtMin": 300,                     // freeze reference (nowMin when computed)
  "approvedAtMin": 312.5 | null,
  "uplinkMin": {"sar-1": 341.0, ...},      // first good contact AOS >= createdAtMin; plan Active on that sat from here
  "keyId": "ed25519:3f9a1c0b",
  "sha256": "…", "signature": "…base64…" | null,   // signature only once approved
  "runs": [Run],
  "downlinks": [Downlink],
  "unplaced": [{"jobName": "...", "runIndex": 4, "reason": "battery reserve (30%) binding on all candidate windows", "binding": "energy"}],
  "series": {"sar-1": {"socPct": [80.0, ...1441 values], "tempC": [...1441], "payloadW": [...1441]}},
  "manifests": {"sar-1": {"satId": "sar-1", "seq": 3, "validFromMin": 341, "validUntilMin": 1440, "sha256": "…", "slots": [{"type": "run"|"downlink", "startMin":..., "endMin":..., "ref": "run id"}]}},
  "violations": [{"satId": "sar-1", "runId": "...", "constraint": "thermal", "detail": "..."}],   // from independent checker; should be []
  "events": [Event],
  "stats": {"placed": 30, "unplaced": 2, "late": 1, "delivered": 27, "computeMs": 84}
}
```

### Run
```jsonc
{
  "id": "sar-vessel-detect-v4#3", "jobName": "sar-vessel-detect-v4", "runIndex": 3, "satId": "sar-1", "colorIndex": 0,
  "startMin": 540, "endMin": 568,
  "activeSegments": [[540, 544], [550, 554], [560, 564]],   // when actually computing (duty cycle)
  "powerW": 25, "outputMB": 1200,
  "deadlineMin": 928, "deliveredMin": 601.0 | null, "late": false,
  "frozen": false,                          // kept from the previous plan (executes before uplink)
  "trace": [{"constraint": "sunlight", "ok": true, "detail": "all 12 active minutes sunlit"}, ...]
}
```
Trace constraint keys: `selector`, `release`, `uplink`, `overlap`, `sunlight`, `power`, `dutyCycle`, `energy`, `thermal`, `storage`, `downlink`.

### Downlink
`{"runId": "...", "contactId": "c-0007", "satId": "sar-1", "stationId": "sval", "startMin": 601, "endMin": 603.2, "mb": 1200}` (a run's output can be split across several downlinks.)

### Event
`{"tMin": 601.0, "type": "AOS"|"LOS"|"CONTACT_MISSED"|"RUN_START"|"RUN_END"|"GROUND_ARRIVAL"|"WEBHOOK"|"PLAN_UPLINKED", "satId": "sar-1", "text": "Ground arrival sar-vessel-detect-v4#3 via SVAL → triggered ground-gpu-fusion-pipeline"}`
Plus approvals/disruptions in their own arrays.

### PlanDiff
```jsonc
{
  "fromSeq": 2, "toSeq": 3,
  "counts": {"moved": 3, "late": 1, "dropped": 0, "added": 0, "unchanged": 25},
  "items": [{"runId": "...", "kind": "moved"|"late"|"dropped"|"added", "before": {"satId":"","startMin":0,"deliveredMin":0}|null,
             "after": {...}|null, "deliveryDeltaMin": 94.0}]
}
```

## GET /api/tracks
`{"stepMin": 1, "tracks": {"sar-1": [[lat, lon, altKm], ... 1441 entries]}}` — sub-satellite point every minute from epoch.

## POST /api/jobs
Body: `{"yaml": "<OrbitalJob YAML>", "nowMin": 123.4}` → creates a `pending` job and a new proposal. Returns full state (same as GET /api/state). 400 `{"error": "..."}` on invalid YAML.

## DELETE /api/jobs/{name}?nowMin=…
Removes job, creates proposal. Returns state.

## POST /api/disruptions
`{"type": "missNextPass", "satId": "sar-1", "nowMin": 300}` — marks the next (or current) ok contact of that sat as missed.
`{"type": "stationOutage", "stationId": "sval", "hours": 4, "nowMin": 300}` — marks all contacts at that station overlapping [now, now+hours] missed.
Creates a proposal (replan). Returns state.

## POST /api/plan/approve  `{"nowMin": 312.5}` → proposal becomes active (signed, seq increments). Returns state.
## POST /api/plan/discard → drops proposal, deletes `pending` jobs. Returns state.
## POST /api/reset → fresh demo session. Returns state.
## GET /api/verify → `{"seq": 2, "keyId": "ed25519:…", "valid": true}` (Ed25519 signature check of the active plan)
## GET /api/templates → `[{"name": "...", "description": "...", "yaml": "..."}]` job templates for the composer.
