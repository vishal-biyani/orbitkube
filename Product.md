### MVP Product Spec: Hybrid Ground–Orbit Compute Control Plane *(Working Title: OrbitKube)*

**One-line thesis:** A Kubernetes-native control plane that schedules and observes workloads across **existing Linux-capable satellite payloads** and **terrestrial GPU clusters** as a single federated fabric—handling eclipses, thermal duty cycles, intermittent ground passes, and radiation faults automatically.

---

### 1. MVP Scope & Non-Goals

* **Target hardware (MVP):**
  * **Primary:** Existing satellites with an isolated **Linux payload computer** (e.g., ARM/x86 boards, NVIDIA Jetson, Xilinx Zynq, [Unibap SpaceCloud](https://www.unibap.com/), or [Loft Orbital](https://www.loftorbital.com/) hosted payloads).
  * **Secondary (Ground-Adapter Mode):** Legacy/RTOS satellites controlled solely via existing ground Mission Control System (MCS) tasking APIs (zero onboard software).
  * **Ground compute:** Any standard CNCF Kubernetes GPU cluster (EKS/GKE/bare-metal).
* **Explicit non-goals for MVP:**
  * Zero touch on the spacecraft **bus computer** (ADCS, propulsion, EPS).
  * No synchronous multi-satellite distributed LLM training or optical inter-satellite laser mesh routing.
  * No pushing multi-GB OCI container images over RF uplinks (pre-staged base runtimes + tiny deltas/Wasm/model weights only).

---

### 2. Layered System Architecture

```mermaid
flowchart TB
    subgraph L1["Layer 1: Developer & Mission API (Ground)"]
        CRD["K8s CRDs (SatelliteNode, OrbitalJob, PassWindow)"]
        OBS["Unified Telemetry & Fleet UI (Thermal, Power, SEU, Pass Lag)"]
    end

    subgraph L2["Layer 2: Spatio-Temporal Control Plane (Ground Brain)"]
        PROP["Orbital Propagator (SGP4 / TLE: Sunlight, Eclipse, Passes)"]
        SCHED["Constraint Scheduler (Power, Thermal, Contact Bin-Packing)"]
        PACK["Delta Packager & Cryptographic Signer (Ed25519)"]
        FED["Ground GPU Handoff Controller (K8s Batch/Ray Trigger)"]
    end

    subgraph L3["Layer 3: Disruption-Tolerant Transport Bridge"]
        QUEUE["Store-and-Forward Bundle Queue (Resume-on-Drop)"]
        GS["Ground Station / MCS Adapters (AWS GS, KSAT, Operator API)"]
    end

    subgraph L4["Layer 4: Onboard Autonomous Agent (Satellite Payload Linux)"]
        EXEC["Crash-Only Schedule Executor (<5 MB Static Go/Rust)"]
        GOV["Local Thermal & Power Duty-Cycle Governor"]
        SEU["HBM/ECC Watchdog & Checkpoint Manager"]
        BUS["Read-Only Bus Telemetry Bridge (CAN / SpaceWire / cFS)"]
    end

    L1 --> L2
    SCHED --> PACK --> QUEUE --> GS
    GS <-->|"Intermittent RF/Optical Passes"| EXEC
    GS -->|"Downlinked Results"| FED
    EXEC <--> GOV
    EXEC <--> SEU
    BUS --> GOV
    EXEC -->|"Compressed Telemetry"| GS --> OBS
```

---

### 3. Layer-by-Layer Features & Basic Requirements

#### Layer 1: Developer & Mission API (Ground)
* **Features:**
  * Custom K8s CRDs: `SatelliteNode` (orbit TLE, thermal/power envelope, payload hardware), `OrbitalJob` (workload + constraints + ground fallback), `ContactWindow` (scheduled ground passes).
  * Fleet observability dashboard: per-satellite thermal curve, eclipse timeline, queue lag, ECC/SEU error rate, and job completion SLA.
* **Requirements:**
  * 100% compatible with standard `kubectl` / GitOps workflows on the ground.
  * Multi-tenant RBAC separating **Mission Ops** (sets hard power/thermal guardrails) from **Payload Developers** (submits jobs).

#### Layer 2: Spatio-Temporal Control Plane (Ground Brain)
* **Features:**
  * **Orbital Propagator:** Ingests TLE/ephemeris updates (e.g., Space-Track / operator OEM files) via SGP4 to compute 72-hour sunlight, eclipse, and ground-station visibility windows.
  * **Constraint Scheduler:** Compiles `OrbitalJob` specs into deterministic, time-tagged **24-hour execution manifests** per satellite, respecting peak power, thermal soak/cool-down ratios, and downlink deadlines.
  * **Delta Packager:** Diffs model weights, Wasm modules, or config layers (binary patch / zstd) and signs every uplink bundle (`Ed25519`).
  * **Ground GPU Federation:** Automatically triggers downstream terrestrial GPU jobs (e.g., heavy post-processing, training updates, alert pipelines) the moment orbital outputs land in object storage.
* **Requirements:**
  * Re-scheduling latency `< 5s` for a 100-satellite constellation when a pass is missed or cloud cover blocks an optical ground station.
  * **Zero-eviction on disconnect:** Never treat an 80-minute orbital blackout as a dead K8s node; distinguish *expected blackout* from *missed contact anomaly*.

#### Layer 3: Disruption-Tolerant Transport Bridge
* **Features:**
  * Store-and-forward uplink/downlink queue with priority lanes (`P0` emergency kill/config, `P1` schedules & telemetry, `P2` model weights & payload artifacts).
  * Pluggable adapters for operator MCS APIs, [AWS Ground Station](https://aws.amazon.com/ground-station/), [KSAT](https://www.ksat.no/), or direct CCSDS/IP-over-RF framing.
* **Requirements:**
  * **Chunked resume-on-drop:** A 50 MB weight delta interrupted mid-pass must resume from the exact byte offset on the next pass (90 min later) with zero retransmitted chunks.
  * **Uplink budget cap:** Schedule + control metadata overhead `< 100 KB` per satellite per day.

#### Layer 4: Onboard Autonomous Payload Agent (Orbit)
* **Features:**
  * **Crash-Only Schedule Executor:** Runs the signed 24-hour manifest autonomously without ground contact; supports pre-staged OCI containers (`containerd`/crun) or Wasm/native binaries.
  * **Local Thermal & Power Governor:** Polls board thermals & power draw at 1 Hz; dynamically throttles, pauses, or duty-cycles workloads if temperature approaches `T_warn` and hard-kills at `T_max` before bus safety limits trip.
  * **ECC / SEU Watchdog & Checkpointer:** Monitors Linux EDAC / GPU ECC (`Xid`) counters; triggers periodic state checkpointing to non-volatile flash and automatically restarts/rolls back a job on uncorrectable memory errors.
  * **Read-Only Telemetry Adapter:** Ingests bus state (battery SoC, eclipse flag, safe-mode signal) via a pluggable driver (UDP/REST, [NASA cFS](https://github.com/nasa/cFS), [F Prime](https://github.com/nasa/fprime), CAN/SpaceWire).
* **Requirements:**
  * **Footprint:** Single static binary `< 5 MB` (Go or Rust), `< 32 MB` RAM overhead, `< 2%` CPU idle.
  * **Zero-brick / crash-only safety:** Must survive sudden power-cuts/watchdog reboots at any millisecond, boot back into a known-good state in `< 5s`, and **default to idle** (yielding all power) if its manifest expires or bus enters safe mode.
  * **Strict security:** Refuses to execute any manifest or delta lacking a valid ground-control signature and monotonic sequence counter (anti-replay).

---

### 4. Concrete Developer UX (Example `OrbitalJob` Spec)

This illustrates the core abstraction—borrowing K8s ergonomics while exposing physical orbital constraints as first-class primitives:

```yaml
apiVersion: orbitkube.io/v1alpha1
kind: OrbitalJob
metadata:
  name: sar-vessel-detect-v4
spec:
  selector:
    matchLabels:
      payload.arch: arm64-jetson
      sensor: sar
  artifact:
    baseImage: preinstalled/sar-runtime:1.2   # already on flash
    deltaUri: s3://models/vessel-v4.2.zst     # 4.2 MB signed patch
  constraints:
    sunlightOnly: true                        # pause during eclipse
    maxBoardTempC: 72                         # local governor pauses >72C
    dutyCycle: "4m/10m"                       # max 4m active per 10m window
    maxPowerWatts: 25
  resilience:
    checkpointIntervalSec: 60                 # resume after watchdog reboot
    onUncorrectableECC: RollbackAndRetry      # handle HBM/DRAM SEU
    maxRetries: 3
  downlink:
    priority: P1
    maxAgeHours: 6
    onGroundArrival:
      triggerK8sJob: ground-gpu-fusion-pipeline  # federated handoff
```

---

### 5. Non-Functional Verification & 16-Week MVP Roadmap

| Phase | Timeline | Deliverable | Hard Exit Gate |
| :--- | :--- | :--- | :--- |
| **Phase 1: Digital Twin** | Weeks 1–6 | Ground control plane (L1–L2) + 50-sat SGP4/thermal/eclipse simulator + real ground GPU cluster federation. | Schedule 500 mixed jobs across simulated blackouts & thermal caps with `< 5s` reschedule time; demo live to 5 constellation ops leads. |
| **Phase 2: FlatSat Agent** | Weeks 7–12 | `< 5 MB` onboard agent (L4) + transport bridge (L3) running on an actual ARM/Jetson Linux dev board (FlatSat) with synthetic RF link drops & thermal/power throttling. | **72-hour chaos soak test:** 100 random hard power cuts, 30% packet loss, simulated ECC bit-flips, and thermal spikes—**0 bricked states, 100% job resumption**. |
| **Phase 3: In-Orbit Pilot** | Weeks 13–16 | Deploy on **1 existing hosted Linux payload in orbit** (e.g., [Loft Orbital](https://www.loftorbital.com/) / [Unibap](https://www.unibap.com/) slot or 1 EO startup partner) + 1 Ground-Adapter integration for a legacy fleet. | End-to-end live run: uplink signed delta → run duty-cycled inference in LEO → downlink summary → auto-trigger ground GPU job. |

* **Team needed:** 3–4 engineers (2 Go/K8s distributed-systems engineers, 1 embedded Linux/Rust/flight-SW engineer, 1 fractional orbital-mechanics/mission-ops advisor).