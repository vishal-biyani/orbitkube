# OrbitKube — Product Requirements (v0.2)

Source vision: `Product.md` (full 4-layer system, 16-week roadmap).
This PRD narrows that vision to **what we can build, demo and validate first**.
v0.2 incorporates Codex review #1 (`docs/reviews/codex-prd-review-1.md`); changes are summarized in §9.

## 1. Problem & users

Operators of EO / comms constellations increasingly fly Linux payload computers (Jetson, Zynq, Unibap). Running workloads on them today is bespoke: hand-built command sequences, spreadsheets of pass times, manual power/thermal budgeting, and no link to the ground pipelines that consume the outputs.

| Persona | Job to be done | Pain today |
|---|---|---|
| **Mission Ops lead** | Keep the spacecraft safe; set guardrails; approve what flies | Every payload job is a manual safety review; no single view of eclipse/pass/energy/thermal state; replanning after a missed pass is a fire drill |
| **Payload developer** | Ship a model to orbit and get results to ground on time | No "kubectl apply" equivalent; can't predict when results land |
| **Ground data/ML engineer** | Run heavy post-processing when orbital results arrive | Polls downlink buckets; no event trigger |

## 2. Feasibility reality check

| Capability | MVP? | Notes / honest limits |
|---|---|---|
| SGP4 propagation from TLEs | **Yes** | SGP4 gives TEME state; eclipse & visibility need extra geometry (sun vector, cylindrical/conical shadow, TEME→ECEF via GMST, topocentric look angles). Validated against published SGP4 reference vectors. OEM ephemerides are *interpolated*, not SGP4-propagated (later). |
| Eclipse prediction | **Yes** | Eclipse fraction depends on **beta angle** — from ~38% (β≈0) down to 0% (dawn-dusk SSO / high β). Tests use fixtures for both regimes. |
| Constraint scheduler | **Yes (heuristic)** | Deterministic greedy over 1-min bins. A rejection means *"the heuristic found no placement"*, reported with the binding constraint — not proof of infeasibility. |
| Energy model | **Yes (simplified)** | Battery Wh state integrated per minute: solar gen (sunlit only) − bus load − payload load, with efficiency & min-SoC reserve. Sunlight ≠ available payload power. |
| Thermal model | **Simplified** | First-order RC board model, explicit initial state & parameters, safety margin. Labeled *predicted*; calibration from operator telemetry is Phase 2. |
| Downlink capacity | **Yes (simplified)** | Booked contacts × net rate − acquisition overhead, onboard storage cap, one satellite per antenna at a time. Visibility ≠ booked capacity. |
| Signed manifests (Ed25519) + monotonic seq | **Yes** | Std-lib crypto. |
| Chunked resume transport | Iteration 2, simulated | Guarantee = resume from last *acknowledged* offset; lost ACKs may cause bounded retransmission (corrects Product.md's "zero retransmit"). |
| Onboard agent, power-cut safety | Phase 2 | Container chaos tests can't validate board power-loss behaviour; hardware FlatSat required. No flight reliability claims in MVP. |
| In-orbit pilot in 16 weeks | **Stretch** | Partner integration/security reviews often take months. |

## 3. MVP slice — Iteration 1 (ship now)

Goal: a **digital-twin mission console** that proves to an ops lead that (a) the orbital/energy/thermal model is credible, (b) the plan respects their guardrails and explains itself, and (c) **a missed pass is handled automatically**, with a reviewable replan and results handed to ground.

### F1. Constellation Digital Twin & Propagator
- Seeded sample fleet: ~10 LEO sats across mixed geometries (SSO dawn-dusk, SSO 10:30, 53° inclined) at a **fixed reference epoch** (deterministic demo), plus 5 ground stations with elevation masks.
- Computes over a 24h horizon at 1-min resolution (positions at finer resolution for visuals): ground track, sunlit/eclipse intervals, beta angle, contact windows (AOS/LOS/max-el).
- Sim clock: play/pause, 1×–600×, scrub. Scrubbing is *view-only* and never mutates plan/sequence state.
- **Acceptance:** SGP4 output matches reference vectors (≤1 km); period of a 500 km sat 94–95 min; β≈0 orbit eclipse 33–40%; dawn-dusk SSO near 0% eclipse; 24h × 10 sats computed < 1 s.

### F2. Constraint Scheduler, Explainable Plans
- Inputs: `SatelliteNode`, `GroundStation`, `OrbitalJob` (YAML/JSON, CRD-shaped, versioned `orbitkube.io/v1alpha1`).
- `OrbitalJob` additions over Product.md: `workload.runtimeMinutes`, `workload.runs`, `workload.priority`, `workload.powerWatts`, `workload.outputMB`, `workload.checkpointable`, `workload.releaseAfterMinutes`.
- Constraints honored: selector match; `sunlightOnly`; `dutyCycle` (rolling window); per-job power + **satellite aggregate payload power cap**; **battery SoC ≥ reserve** throughout; predicted board temp ≤ `min(job.maxBoardTempC, sat.thermal.warnC − margin)`; **downlink deadline** = last byte of output on ground within `maxAgeHours` of run end, using booked contact capacity and onboard storage.
- Output per satellite: 24h time-tagged manifest (run slots, downlink allocations), predicted SoC & temperature curves, and a **constraint trace** per job (placed: why here; rejected: binding constraint).
- Determinism: canonical input snapshot (TLEs, epoch, initial SoC/temp, contacts, jobs, prior commitments, seq counter, key id) → byte-identical manifest. Stable ordering: priority desc, then name; earliest feasible slot wins.
- **Acceptance:** property test over random job sets finds 0 violations of modeled constraints; 10 sats < 300 ms; 100 sats × 200 jobs < 5 s.

### F3. Missed-Pass Disruption & Replan (pulled forward from F4)
- Inject: missed contact (station outage for a pass), station down for N hours.
- Node status is multi-dimensional: **connectivity** (`InContact | ExpectedBlackout | ContactMissed`), **spacecraft mode** (`Nominal | SafeMode`), **telemetry freshness**. Predicted LOS never marks a satellite unhealthy.
- Replan respects reality: a new plan cannot reach the satellite until its **next successful uplink contact**; execution before that is **frozen** to the active manifest.
- Plan diff view: moved/late/dropped deliveries, with SLA impact.
- Plan lifecycle: `Proposed → Approved (signed, seq+1) → Uplinked → Active → Superseded/Expired`. Ops approves replans (one click); approval history kept.
- Ground handoff (lite F6): when a downlink allocation completes in sim time, emit a `GroundArrival` event and fire the job's `onGroundArrival` webhook/K8s-job target (simulated log in Iteration 1).

### F4. Mission Console (visual UI)
- **Primary:** fleet timeline (Gantt) — per-sat sunlight/eclipse bands, contact windows, job runs, downlinks, frozen region, now-cursor; SoC & temperature sparklines.
- **Context:** 3D globe — sat positions, ground tracks, terminator, stations, live contact lines, colored by status.
- Satellite drawer: SoC & temp curves vs limits, manifest (seq, signature, validity), contacts list.
- Job composer: YAML editor + templates → scheduling result + constraint trace.
- Disruption panel: inject missed pass → see proposed replan diff → approve.
- Event log.

## 4. Later iterations
- **Iteration 2:** store-and-forward transport sim (P0/P1/P2 lanes, chunked resume, uplink budget ≤ 100 KB/sat/day); thermal spike/SEU/safe-mode injection; SQLite persistence for plan versions, approvals & seq counters; scheduler quality benchmark vs baseline.
- **Iteration 3:** K8s CRDs + controller (satellites as custom resources, **not** kubelet Nodes); real ground handoff into a kind cluster `Job`; RBAC Mission Ops vs Payload Dev; onboard agent prototype (static Go, signature + seq verification, crash-only state, governor).
- **Phase 2/3:** per Product.md (FlatSat soak, in-orbit pilot).

## 5. Domain rules (scheduler contract)
1. Satellites are custom resources; predicted LOS is expected, never a failure.
2. Ops guardrails (aggregate power, SoC reserve, `warnC` − margin) always override job constraints.
3. Every manifest has `validFrom`/`validUntil`; onboard agent idles after expiry.
4. A replan takes effect only from the next successful uplink; prior interval is frozen.
5. Downlink deadline = last byte on ground; uses booked capacity net of overhead and existing backlog.
6. Same snapshot ⇒ same bytes.

## 6. Tech decisions
- **Backend:** Go. Packages: `orbit` (SGP4 via `go-satellite`, sun vector, eclipse, look angles), `twin` (energy/thermal), `scheduler` (pure, no HTTP/K8s deps), `manifest` (canonical JSON + Ed25519), `api` (REST).
- **Frontend:** React + TypeScript + Vite; `globe.gl` for 3D; custom SVG/canvas timeline.
- **State:** in-memory with JSON snapshot for Iteration 1 (SQLite in Iteration 2).
- **Run:** `make dev` (API :8080, UI :5173); `make build` → single binary embedding UI.

## 7. Success metrics
- Demo: ops lead understands *why* each job was placed and what a missed pass costs, within 5 minutes.
- Missed-pass → approved replan in < 30 s of operator time.
- 0 modeled-constraint violations over 1,000 random job sets; perf targets met.
- Later (with design partners): planning hours saved/week; % results delivered before deadline vs current process.

## 8. Risks
- Thermal/energy credibility → explicit parameters, "predicted" labels, calibration in Phase 2.
- TLE staleness → show TLE age; warn > 3 days.
- Greedy heuristic quality → benchmark in Iteration 2.
- Scope creep into flight software before ground value is proven.

## 9. Changes from v0.1 (Codex review #1)
| Codex point | Decision |
|---|---|
| Eclipse 35–40% criterion wrong (beta angle) | **Accepted** — beta-aware fixtures. |
| SGP4 ≠ visibility; validate library | **Accepted** — reference vectors; explicit geometry pipeline. |
| Greedy rejection ≠ infeasible | **Accepted** — wording + binding-constraint trace. |
| Power ≠ energy | **Accepted** — battery Wh model with reserve. |
| Product.md overclaims (zero retransmit, flight safety via containers) | **Accepted** — corrected in §2. |
| Cut the globe; replay + missed-pass first | **Partially accepted** — missed-pass replan pulled into Iteration 1 and timeline made primary; globe kept as context view because visual situational awareness is an explicit product goal and cheap with globe.gl. |
| Add approvals, plan diff, locked commitments | **Accepted** (lite). Import of operator formats deferred. |
| Workload schema incomplete | **Accepted** — runtime, runs, power, output size, priority, release, checkpointable. |
| Downlink: booked capacity, storage, contention | **Accepted** (simplified). |
| Manifest delivery semantics during blackout | **Accepted** — frozen interval until next uplink. |
| Determinism input snapshot | **Accepted**. |
| Persistence (SQLite) | **Deferred** to Iteration 2; JSON snapshot now. |
| Satellites as CRs not Nodes; multi-dim status | **Accepted**. |

## 10. Iteration 1 implementation defaults (Codex review #2 → GO)
Codex review #2 (`docs/reviews/codex-prd-review-2.md`) gave **GO for a bounded digital-twin demo**. Defaults adopted:
- **Execution:** at most **one non-preemptive payload run per satellite at a time**; inputs/artifacts are pre-staged; checkpointing & job dependencies unsupported in Iteration 1 (`checkpointable` is parsed but ignored).
- **Duty cycle:** rolling window evaluated over the window length stated in `dutyCycle` (e.g. `4m/10m`); a run longer than the active budget is rejected with that reason.
- **Run distribution:** each run is placed independently on the earliest feasible (satellite, start) pair among matching satellites; tie-break by satellite name.
- **Time rounding:** 1-min bins; run starts/ends rounded *outward* (conservative); contact AOS rounded up, LOS rounded down; 1 min acquisition overhead per contact.
- **Lifecycle:** `Approved → Uplinked` at the start of the next successful contact; `Uplinked → Active` immediately (instant simulated ACK). If that uplink contact also fails, the plan stays `Approved/pending` and the frozen interval extends to the next successful contact.
- **Replan carry-over:** runs already started before the replan point complete as planned; generated-but-undownlinked output becomes **backlog** and is conserved; replan starts from simulated SoC/temperature at the freeze boundary.
- **Validation:** an **independent constraint checker** (separate code path from placement) verifies every manifest; one seeded end-to-end disruption fixture checks frozen execution, backlog conservation, late-delivery reporting, and exactly one GroundArrival per delivered run.
- **Determinism:** snapshot includes `modelVersion` and config; ties broken by (priority desc, job name, run index, satellite name, start time).
- **Implementation gate:** the seeded scenario (submit job → plan → miss pass → replan → approve → ground arrival) works end-to-end. Large-fleet perf and random property coverage are staged after.
- **Build order:** scheduler + checker → timeline + disruption UI → globe (visual goal, built after the core workflow passes).
- **State:** in-memory; server restart = fresh demo session (stated in UI).
- **Known limitation (Codex backend review #1):** if the uplink contact for an approved plan is later missed, the next replan treats that plan as already onboard. Fix in Iteration 2 by tracking active vs pending manifests per satellite.
