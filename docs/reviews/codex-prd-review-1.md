**Verdict:** [PRD.md](/Users/vishalb/work/orbitkube/docs/PRD.md) sensibly defers flight deployment, but F1–F3 currently deliver a scheduling demonstrator. They do not yet validate [Product.md](/Users/vishalb/work/orbitkube/Product.md)’s strongest promise: recovering from disruptions while delivering useful orbital results to ground. The main weakness is an underspecified feasibility contract disguised by precise performance targets.

**1. Feasibility and technical errors**

- **F1’s eclipse acceptance criterion is incorrect as a general requirement.** A circular 500 km orbit has roughly a 94.6-minute period, but eclipse fraction depends on beta angle; it can be zero. The stated 35–40% describes particular geometries. Use dated orbit fixtures covering low/high beta and eclipse transitions. [NASA thermal guide](https://ntrs.nasa.gov/api/citations/20230013900/downloads/NASA%20Thermal%20Control%20Engineering%20Guidebook%20v4.pdf)
- **“SGP4 accuracy fine for scheduling” is unsupported.** SGP4 propagates orbital state; eclipse and visibility require additional geometry, reference-frame transformations, and time conventions. Accuracy requirements must follow contact margins and operator tolerances, not a generic “km-level” assertion or three-day warning. Also correct Product.md’s implication that OEM ephemerides are propagated through SGP4. [CelesTrak validation guidance](https://celestrak.org/software/tutorials/sgp4.php)
- **144,000 bins does not establish scheduler tractability or quality.** Jobs compete across time, energy, thermal history, and shared stations. Greedy placement is reasonable, but rejection means “this heuristic found no placement,” not necessarily “infeasible.” Benchmark defined job counts and contention.
- **Power is not energy.** An instantaneous watt cap cannot enforce reserved battery SoC. Sunlight does not guarantee available payload power.
- **Inherited guarantees need correction.** Exact-offset resumption cannot guarantee zero retransmission when acknowledgements are lost. Arbitrary workloads cannot guarantee checkpoint recovery after every power cut. Container chaos tests cannot validate board power-loss behavior. Treat binary size and restart time as measured targets with explicit runtime exclusions.

**2. Is F1–F3 the right first slice?**

The timeline, constraint explanations, and operator guardrails are valuable. The 3D globe is lower priority than proving a planning decision an ops lead would trust.

Iteration 1 should replay **one operator’s representative workload and booked contacts**, inject a missed pass, show which deliveries become late, generate a revised plan, and obtain operator approval for export. Include a small simulated result-to-ground webhook from F6. Otherwise, both disruption recovery and hybrid ground–orbit value remain deferred despite being central promises.

Cut the globe, general-purpose time scrubbing, and hash chaining first. Retain signed exports if they serve a concrete review workflow. Add plan comparison, locked commitments, approval history, and import/export through an operator-compatible file format. Standalone operation is sensible; preserve a versioned schema without requiring Kubernetes immediately.

Success should measure planning time saved, delivered-before-deadline results, and operator acceptance against their current plan. Five-minute comprehension and zero model-defined violations do not establish operational value.

**3. Scheduler contract gaps**

- **Workload:** Specify execution duration or conservative runtime estimate per hardware class, CPU/GPU/RAM/storage needs, input availability, artifact readiness, dependencies, release time, priority, and whether pauses/checkpoints are supported. Product.md’s YAML lacks enough information to schedule execution.
- **Constraint semantics:** Define rolling versus fixed duty-cycle windows, aggregate versus per-job limits, concurrency, startup peaks, safety margins, and conservative treatment of sub-minute boundaries.
- **Energy and thermal:** Track battery energy with generation, bus loads, efficiency, and reserves. Define thermal state initialization, board-to-bus conduction, boundary conditions, uncertainty margins, and carryover between planning horizons. A calibrated RC approximation is useful for simulation; editable parameters alone do not establish credibility.
- **Downlink:** Require output-byte estimates, net throughput over time, acquisition overhead, existing backlog, station reservations, shared-antenna contention, and onboard storage. Visibility is not booked capacity. Define whether the deadline means last byte received or verified result available on ground.
- **Execution:** Separate proposed, approved, transmitted, acknowledged, and active manifests. A ground replan cannot replace an onboard schedule during blackout. Define supersession, expiry, cancellation, and frozen execution intervals.
- **Determinism:** Include thermal/battery initial state, contact reservations, model versions, prior commitments, sequence counter, and signing identity in the input snapshot. Specify stable ordering, tie-breakers, canonical serialization, time rounding, and numerical tolerances. Scrubbing must not rewind anti-replay state.

**4. Tech stack**

Go plus React/TypeScript is appropriate. Pin and validate `go-satellite` against independent reference vectors before adoption. Keep the scheduler independent of HTTP and Kubernetes.

In-memory state suits disposable demos; durable plan versions, approvals, and sequence counters need persistence. SQLite would suffice initially.

Model satellites as custom resources, not ordinary kubelet Nodes. Kubernetes Node heartbeat semantics otherwise introduce unwanted failure handling. Track connectivity, spacecraft mode, and telemetry freshness separately rather than one mutually exclusive health enum. [Kubernetes Node behavior](https://kubernetes.io/docs/concepts/architecture/nodes/)

**5. Top five PRD changes, ranked**

1. **Complete the scheduling schema and semantics**, including runtime, energy, thermal state, output volume, booked capacity, and independent validation.
2. **Replace globe-first scope with an operator replay and missed-pass recovery workflow**, including approval and ground-result handoff.
3. **Define manifest delivery and activation semantics**, especially replanning during blackout.
4. **Replace generic physics checks with reference fixtures and tolerances**, and benchmark schedule quality alongside latency.
5. **Add durable audit state and measurable customer outcomes**; explicitly defer flight reliability claims until hardware testing.
