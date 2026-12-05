# OrbitKube Mission Console — UX & UI Design (Iteration 1)

## Design principles
1. **Time is the primary axis.** Everything an ops lead decides is "what happens when". The fleet timeline is the hero; the globe gives spatial intuition.
2. **Physics made visible.** Eclipse, contact, battery and temperature are drawn, not tabulated. Limits are always drawn next to predictions.
3. **Every decision explains itself.** Click any job block → constraint trace. Click any rejection → the binding constraint.
4. **Calm by default, loud on anomaly.** Neutral palette; color reserved for state (contact, warn, violation, frozen).
5. **Predicted vs. actual is always labeled.**

## Visual language
| Token | Value | Use |
|---|---|---|
| bg-0 / bg-1 / bg-2 | `#070b14` / `#0d1424` / `#141d33` | canvas / panels / raised |
| line | `#22304f` | dividers, grid |
| text / muted | `#e6edf7` / `#8193b2` | |
| accent-cyan | `#38d6ff` | contacts, selection, links |
| sun | `#ffc857` | sunlit band |
| eclipse | `#1b2440` w/ stripe | eclipse band |
| ok-green | `#3ddc97` | nominal, delivered |
| warn-amber | `#ffb020` | approaching limit, late |
| alarm-red | `#ff5c7a` | violation, contact missed |
| frozen | `#9b7bff` hatch | frozen (pre-uplink) interval |
| job palette | 8 distinct hues, desaturated | job blocks |
Type: Inter for UI, JetBrains Mono for numbers/time/YAML. Tabular numerals everywhere time appears.

## Layout (desktop ≥ 1280px)
```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ◉ OrbitKube   ▸ 2026-12-05 14:32:07Z  [⏸][1×][60×][600×]  ● 3 in contact     │
│                                       ◐ 4 eclipse  ⚠ 1 missed   Plan #7 ✔    │
├──────────┬───────────────────────────────────────────────┬───────────────────┤
│ FLEET    │            3D GLOBE (terminator, tracks,      │ [Sat][Jobs]       │
│ ▸ EO-1 ☀ │             stations, contact beams)           │ [Disrupt][Events] │
│   ▮▮▮▯ 71%│                                               │                   │
│ ▸ EO-2 ◐ │                                               │  context panel    │
│ ▸ SAR-1 📡│                                               │  (drawer)         │
│ ...      ├───────────────────────────────────────────────┤                   │
│          │ FLEET TIMELINE  [6h][12h][24h]   ← now │       │                   │
│          │ EO-1 ▓▓░░▓▓░░ ▌▌  ███ job  ▒▒ dl          │                   │
│          │ EO-2 ...                                      │                   │
└──────────┴───────────────────────────────────────────────┴───────────────────┘
```
- Left rail (220px): satellite list — name, orbit tag, sun/eclipse icon, contact icon, SoC bar, temp; status color dot. Click selects (syncs globe, timeline, drawer).
- Center: globe (top ~45%) and timeline (bottom ~55%), resizable split.
- Right drawer (380px): tabbed context panel.

## Key views

### Fleet timeline (hero)
- One row per satellite (~44px): background band = sunlit (soft gold) / eclipse (dark striped).
- Sub-lane top: contact windows as cyan pills (station code inside when wide enough); missed contacts red with ✕.
- Main lane: job runs as rounded blocks in job color; downlink allocations as cyan hatched blocks on the contact pill.
- Thin sparkline overlay for SoC (bottom of row).
- Frozen interval (between now and next uplink after replan) shaded violet hatch.
- Now cursor: vertical line with time label; draggable to scrub (view-only).
- Hover → tooltip; click block → drawer shows job trace.

### Globe
- Dark earth texture, night side darker with terminator; satellites as glowing points colored by status, label on hover/select; orbit ground track (past dim, next orbit bright) for selected sat; ground stations as cyan diamonds with mask ring; active contact = animated beam sat→station.

### Satellite drawer
- Header: name, orbit (alt/inc/β), status chips (connectivity / mode / telemetry age).
- Charts (24h, now-cursor): **Battery SoC %** with reserve line; **Board temp °C** with warn & max lines; **payload power W** with cap.
- Manifest card: seq #, validFrom/Until, Ed25519 key id, signature (truncated), state (Proposed/Approved/Uplinked/Active), list of slots.
- Next contacts list.

### Jobs tab
- List of OrbitalJobs: status (Placed n/m runs, Partially placed, Rejected), priority, selector.
- "+ New job" opens YAML composer prefilled from template; Submit → result card with per-run placement and constraint trace: ✔ sunlit, ✔ SoC ≥ 30% (min 41%), ✔ temp ≤ 67 °C (peak 61 °C), ✔ downlink by +2h10m via SVALBARD; or ✕ "no slot: battery reserve binding on all candidate windows".

### Disruptions tab
- Buttons: "Miss next pass" (pick sat or station), "Station outage (N h)".
- After injection: alert banner; proposed replan card — counts (moved / late / dropped), diff table per job (before → after delivery time, SLA impact color), frozen-until time; [Approve & sign] [Discard].
- Approval history list.

### Events tab
- Chronological log: AOS/LOS, run start/end, ground arrivals → webhook fired, anomalies, approvals.

## Interaction flows
1. **First look (30s):** console opens at demo epoch playing at 60×; satellites move, contacts flash, timeline scrolls. Top bar summary explains state at a glance.
2. **Submit job:** Jobs → New → template "SAR vessel detect" → Submit → blocks appear on timeline (animate in) → click block → trace.
3. **Missed pass:** Disruptions → Miss next pass on SAR-1 → red ✕ on timeline, status ContactMissed → replan diff → Approve → plan seq increments, frozen band visible until next good contact.
4. **Ground handoff:** as sim time passes a downlink end, event "GroundArrival vessel-detect run 3 → triggered ground-gpu-fusion-pipeline".

## Responsive
< 1100px: drawer becomes overlay; < 800px: globe collapses to a small card, timeline full width.
