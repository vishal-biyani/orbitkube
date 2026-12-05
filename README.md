# OrbitKube — Iteration 1 MVP (digital twin mission console)

A ground control plane that schedules compute jobs on satellite payload computers. It models orbits, eclipses, ground passes, battery energy, board temperature and downlink capacity, and handles missed passes with a replan you can review, sign and approve.

Vision: [`Product.md`](Product.md) · Requirements: [`docs/PRD.md`](docs/PRD.md) · UX: [`docs/UX.md`](docs/UX.md) · API: [`docs/API.md`](docs/API.md) · Codex reviews: [`docs/reviews/`](docs/reviews)

## Run it

```bash
make dev        # API on :8080 + console on http://localhost:5173
# or
make run        # builds the UI, then serves UI + API from one binary on http://localhost:8080
make test       # backend tests
```
Requires Go ≥ 1.22 and Node ≥ 20.

## What's in Iteration 1

| Feature | What you can do |
|---|---|
| **F1 Twin & propagator** | 10-sat seeded fleet (SSO 10:30, dawn-dusk SAR, 53° RF, cubesats) and 6 ground stations at a fixed epoch (2026-12-05 00:00Z). SGP4 → sun/eclipse (beta-aware), ground tracks, contacts (AOS/LOS, elevation mask, one antenna per station). |
| **F2 Scheduler** | `OrbitalJob` YAML (CRD-shaped). Constraints: selector, release, sunlight-only, duty cycle, power cap, battery reserve, board temperature, onboard storage, and a downlink deadline met from booked contact capacity. Every run has a constraint trace; every rejection names the constraint that blocked it. |
| **F3 Disruption & replan** | Miss a pass or take a station down. The replan freezes execution until the next good uplink, keeps undelivered output as backlog, and shows a diff (moved/late/dropped). Approve → Ed25519-signed with a sequence number. Ground arrival fires the job's `onGroundArrival` trigger (simulated). |
| **F4 Mission console** | Fleet timeline (eclipse bands, contacts, duty-cycled runs, downlinks, frozen region), 3D globe, satellite drawer (SoC / temp / power vs limits, signed manifest), YAML job composer, disruption panel, event log. |

**Correctness:** an independent checker re-verifies every plan with its own code path. Tests cover an SGP4 reference vector (Vallado case 00005), eclipse fraction at low and high beta, the end-to-end gate scenario, determinism (same input gives the same bytes and signature), and a randomized property test (random jobs + random missed contacts → 0 violations).

## Try this demo script
1. Watch the fleet run at 60×. Gold bands are sunlight, dark stripes are eclipse, cyan pills are ground passes.
2. **Jobs → New → `onboard-llm-summarize` → Submit.** Its runs are rejected because they would overheat the board. Uncomment `dutyCycle: "10m/15m"` and resubmit: they now fit, drawn as striped (duty-cycled) blocks. Approve.
3. **Disruptions → Station outage (SVAL, 4 h)** or **Miss next pass (SAR-1)**. Check the diff, then click **Approve & sign**. A violet hatch marks the frozen interval until the new plan is uplinked.
4. Open the Events tab to see ground arrivals trigger the ground jobs.

## Honest limits (see PRD §2)
Energy and thermal values come from simplified, uncalibrated models and are labeled *predicted*. The scheduler is greedy: a rejection means "no placement found", not "proven infeasible". State lives in memory, so restarting resets the session. Transport, Kubernetes CRDs/controller and the onboard agent come in Iterations 2–3.

## License
Copyright 2026 Vishal Biyani. Licensed under the [Apache License 2.0](LICENSE).

The globe textures come from [three-globe](https://github.com/vasturiano/three-globe) by Vasco Asturiano and are not covered by that license; see [`web/public/textures/CREDITS.md`](web/public/textures/CREDITS.md).
