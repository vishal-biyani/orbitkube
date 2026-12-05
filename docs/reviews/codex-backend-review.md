Found 11 correctness issues, ranked by severity. Validation was static: `go test ./...` could not create its build directory under the read-only sandbox.

1. **P1 — Failed uplinks preserve execution that never reached the satellite.** [server.go:349](/Users/vishalb/work/orbitkube/backend/internal/server/server.go:349), [scheduler.go:127](/Users/vishalb/work/orbitkube/backend/internal/scheduler/scheduler.go:127). Approve plan B before its uplink, then miss that contact. The next replan uses B as `Prev` and freezes B’s runs before the replacement uplink, although the satellite still has plan A. **Fix:** retain per-satellite active and pending manifests; advance active state only after a successful uplink.

2. **P1 — Disruptions erase already completed deliveries.** [scheduler.go:143](/Users/vishalb/work/orbitkube/backend/internal/scheduler/scheduler.go:143). If an outage is injected during a contact after one allocation completed, the entire contact becomes missed and all its previous allocations are discarded. Delivered output becomes backlog again, moving its arrival and potentially triggering another handoff. **Fix:** preserve acknowledged bytes and completed arrivals before disruption time; fail only the remaining transmission.

3. **P1 — Last-byte arrival can precede an actual transmission.** [scheduler.go:375](/Users/vishalb/work/orbitkube/backend/internal/scheduler/scheduler.go:375). Contacts are traversed by AOS, rather than available interval time. With overlapping contacts at different stations, the first contact might only have capacity at minute 25, while the second has capacity at 16. A split allocation can finish its traversal at 17 and report delivery then, despite another chunk ending at 26. **Fix:** merge available intervals chronologically and compute delivery as the maximum allocation end.

4. **P1 — Checker trusts scheduler-supplied constraints.** [checker.go:57](/Users/vishalb/work/orbitkube/backend/internal/checker/checker.go:57). Change a sunlight-only run’s `SunlightOnly` to false, lower `PowerW`, or relax its release/thermal/duty metadata: the checker evaluates those altered values. It also never verifies selector matching. **Fix:** derive constraints, workload and deadlines from the authoritative job revision; retain original revisions for frozen runs.

5. **P1 — Checker accepts fictitious deliveries.** [checker.go:209](/Users/vishalb/work/orbitkube/backend/internal/checker/checker.go:209). Remove every downlink from a delivered 1,000 MB run while retaining `DeliveredMin`. Provided storage remains below capacity, no violation is reported: only excess transmitted bytes are checked. **Fix:** reconcile generated, transmitted and remaining bytes for every run, and independently derive last-byte arrival and deadline compliance.

6. **P1 — Approval signs plans with known violations.** [server.go:346](/Users/vishalb/work/orbitkube/backend/internal/server/server.go:346). A missed pass can leave frozen runs generating more backlog than onboard storage permits. The checker reports the overflow, but approval still signs and installs that plan. **Fix:** block approval of constraint-violating proposals and expose unavoidable frozen violations explicitly for operator resolution.

7. **P2 — Small undelivered outputs become successful arrivals.** [scheduler.go:152](/Users/vishalb/work/orbitkube/backend/internal/scheduler/scheduler.go:152). A frozen run producing 0.4 MB whose contact fails has no delivered bytes, but the `> 0.5` test treats it as complete. `lastDownlinkEnd` substitutes run end, generating an arrival without a transmission. **Fix:** use exact byte accounting or a numerical tolerance that cannot swallow valid output.

8. **P2 — Contact capacity violates conservative minute rounding.** [model.go:89](/Users/vishalb/work/orbitkube/backend/internal/model/model.go:89). A contact spanning 10.2–14.8 yields a usable interval of 11.2–14.8. PRD §10 requires inward contact rounding plus acquisition overhead, yielding 12–14. Jobs can therefore be accepted using capacity the contract excludes. **Fix:** centralize rounding and use the same usable window for capacity, allocation and independent validation.

9. **P2 — Ground-station geometry uses a spherical observer.** [orbit.go:181](/Users/vishalb/work/orbitkube/backend/internal/orbit/orbit.go:181). The dependency’s `ECIToLookAngles` calls `LLAToECI`, which places stations on a 6378.137 km sphere. Geodetic coordinates such as Svalbard’s consequently place the observer roughly 20 km incorrectly, shifting elevation-mask crossings and booked windows. **Fix:** compute the station’s ellipsoidal ECEF position and geodetic ENU look angles.

10. **P2 — Satellite tie-break violates the specified ordering.** [scheduler.go:77](/Users/vishalb/work/orbitkube/backend/internal/scheduler/scheduler.go:77). Two equally feasible satellites with IDs `a`, `b` and names `Zulu`, `Alpha` select Zulu. PRD §10 requires satellite-name ordering. **Fix:** sort by name, with ID as a final tie-break.

11. **P2 — Discarding an update deletes the existing job.** [server.go:243](/Users/vishalb/work/orbitkube/backend/internal/server/server.go:243), [server.go:362](/Users/vishalb/work/orbitkube/backend/internal/server/server.go:362). Updating an active job replaces it with a pending version; discard then removes that version without restoring the original. Subsequent replans drop the original job’s unfrozen runs. **Fix:** maintain separate committed and proposed job snapshots and restore committed definitions on discard.
---
## Triage (Claude)
| # | Decision |
|---|---|
| 1 | **Deferred → Iteration 2.** Needs per-satellite active vs pending manifests; documented in PRD §10 as a known limitation. |
| 2 | **Fixed.** Disruptions only affect contacts that have not started yet (AOS ≥ now); regression test added. |
| 3 | **Fixed.** Delivery = max allocation end across split downlinks. |
| 4 | **Fixed.** Checker re-derives selector/sunlight/power/thermal/duty/release/output/deadline from the job spec for every new run. |
| 5 | **Fixed.** Checker reconciles delivered runs: bytes downlinked == output, and delivery time == last-byte time. |
| 6 | **Fixed.** Approve returns 409 and refuses to sign any plan with checker violations. |
| 7 | **Fixed.** Tolerance 0.05 MB. |
| 8 | **Fixed.** Usable window = ceil(AOS)+1 min … floor(LOS), shared by capacity, allocation and checker. |
| 9 | **Fixed.** Ground stations placed on the WGS-84 ellipsoid; elevation measured from the geodetic horizon. |
| 10 | **Fixed.** Tie-break by satellite name, then ID. |
| 11 | **Fixed.** Committed job snapshot restored on discard; regression test added. |
