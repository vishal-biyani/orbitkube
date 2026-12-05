// Package checker independently verifies a plan against the modeled
// constraints. It deliberately does not reuse scheduler code: it re-derives
// occupancy, duty cycles, downlink usage, storage, energy and thermal from
// the plan's runs and downlinks alone.
package checker

import (
	"fmt"
	"math"
	"sort"

	"orbitkube/internal/model"
)

const tol = 1e-6

type Input struct {
	Sats     []model.Satellite
	SunAt    map[string][]bool // sunlit at each minute sample 0..H
	Contacts []model.Contact
	Jobs     map[string]model.Job
	Plan     *model.Plan
}

func Check(in Input) []model.Violation {
	var v []model.Violation
	add := func(sat, run, c, f string, a ...any) {
		v = append(v, model.Violation{SatID: sat, RunID: run, Constraint: c, Detail: fmt.Sprintf(f, a...)})
	}
	H := model.HorizonMin
	contacts := map[string]model.Contact{}
	for _, c := range in.Contacts {
		contacts[c.ID] = c
	}
	for _, sat := range in.Sats {
		sun := in.SunAt[sat.ID]
		var runs []model.Run
		for _, r := range in.Plan.Runs {
			if r.SatID == sat.ID {
				runs = append(runs, r)
			}
		}
		sort.Slice(runs, func(i, j int) bool { return runs[i].StartMin < runs[j].StartMin })
		load := make([]float64, H)
		limit := make([]float64, H)
		for m := range limit {
			limit[m] = sat.Thermal.WarnC - sat.Thermal.MarginC
		}
		jobAct := map[string][]int{}
		for i, r := range runs {
			if i > 0 && r.StartMin < runs[i-1].EndMin-tol {
				add(sat.ID, r.ID, "overlap", "starts T+%.0f before %s ends T+%.0f", r.StartMin, runs[i-1].ID, runs[i-1].EndMin)
			}
			if !r.Frozen && r.StartMin < in.Plan.UplinkMin[sat.ID]-tol && r.StartMin >= in.Plan.CreatedAtMin {
				add(sat.ID, r.ID, "uplink", "new run starts before plan reaches satellite")
			}
			if r.StartMin < r.ReleaseMin-tol {
				add(sat.ID, r.ID, "release", "starts before release")
			}
			isNew := r.StartMin >= in.Plan.UplinkMin[sat.ID]-tol
			job, ok := in.Jobs[r.JobName]
			if isNew {
				if !ok {
					add(sat.ID, r.ID, "selector", "new run for unknown job %s", r.JobName)
				} else {
					sp := job.Spec
					A, W, _ := sp.Duty()
					if !sp.Matches(sat) {
						add(sat.ID, r.ID, "selector", "satellite does not match job selector")
					}
					if r.SunlightOnly != sp.Constraints.SunlightOnly || r.PowerW != sp.Workload.PowerWatts ||
						r.TempLimitC != sp.TempLimit() || r.DutyActive != A || r.DutyWindow != W ||
						r.ReleaseMin != float64(sp.Release(r.RunIndex)) || r.OutputMB != sp.Workload.OutputMB ||
						math.Abs(r.DeadlineMin-(r.EndMin+sp.Downlink.MaxAgeHours*60)) > tol {
						add(sat.ID, r.ID, "spec", "run metadata does not match job spec")
					}
				}
			}
			activeTotal := 0.0
			for _, sg := range r.ActiveSegments {
				if sg[0] < r.StartMin-tol || sg[1] > r.EndMin+tol {
					add(sat.ID, r.ID, "dutyCycle", "active segment outside run span")
				}
				if r.DutyActive > 0 && sg[1]-sg[0] > float64(r.DutyActive)+tol {
					add(sat.ID, r.ID, "dutyCycle", "segment %.0f min > %d min active budget", sg[1]-sg[0], r.DutyActive)
				}
				activeTotal += sg[1] - sg[0]
				for m := int(sg[0]); m < int(sg[1]); m++ {
					if r.SunlightOnly && !(sun[m] && sun[m+1]) {
						add(sat.ID, r.ID, "sunlight", "active in eclipse at T+%d", m)
						break
					}
				}
				for m := int(sg[0]); m < int(sg[1]); m++ {
					load[m] += r.PowerW
					jobAct[r.JobName] = append(jobAct[r.JobName], m)
					if r.TempLimitC > 0 && r.TempLimitC < limit[m] {
						limit[m] = r.TempLimitC
					}
				}
			}
			if ok && math.Abs(activeTotal-float64(job.Spec.Workload.RuntimeMinutes)) > tol && isNew {
				add(sat.ID, r.ID, "runtime", "active %.0f min ≠ runtime %d", activeTotal, job.Spec.Workload.RuntimeMinutes)
			}
			if r.PowerW > sat.Power.PayloadMaxW+tol {
				add(sat.ID, r.ID, "power", "%.0f W > payload cap %.0f W", r.PowerW, sat.Power.PayloadMaxW)
			}
			if !r.Late && r.DeliveredMin != nil && *r.DeliveredMin > r.DeadlineMin+tol {
				add(sat.ID, r.ID, "downlink", "delivered after deadline but not flagged late")
			}
			if isNew && r.Late {
				add(sat.ID, r.ID, "downlink", "newly placed run misses its downlink deadline")
			}
		}
		for _, m := range load {
			if m > sat.Power.PayloadMaxW+tol {
				add(sat.ID, "", "power", "aggregate payload load %.0f W > cap", m)
				break
			}
		}
		// rolling duty cycle per job
		for name, mins := range jobAct {
			var A, W int
			for _, r := range runs {
				if r.JobName == name {
					A, W = r.DutyActive, r.DutyWindow
					break
				}
			}
			if A == 0 {
				continue
			}
			act := make([]int, H+1)
			for _, m := range mins {
				act[m+1] = 1
			}
			for i := 1; i <= H; i++ {
				act[i] += act[i-1]
			}
			for s := 0; s+W <= H; s++ {
				if act[s+W]-act[s] > A {
					add(sat.ID, "", "dutyCycle", "job %s exceeds %dm/%dm in window at T+%d", name, A, W, s)
					break
				}
			}
		}
		// independent energy/thermal integration
		soc := sat.Power.BatteryWh * sat.Power.InitSocPct / 100
		temp := sat.Thermal.InitC
		reserve := sat.Power.BatteryWh * sat.Power.ReservePct / 100
		k := 1 - math.Exp(-1/sat.Thermal.TauMin)
		socBad, tempBad := false, false
		for m := 0; m < H; m++ {
			f := 0.0
			if sun[m] {
				f += .5
			}
			if sun[m+1] {
				f += .5
			}
			gen := f*sat.Power.SolarW - sat.Power.BusW - load[m]
			if gen > 0 {
				gen *= 0.92
			}
			prevT := temp
			soc = math.Max(0, math.Min(sat.Power.BatteryWh, soc+gen/60))
			env := sat.Thermal.EnvEclipseC + f*(sat.Thermal.EnvSunC-sat.Thermal.EnvEclipseC)
			temp += (env + sat.Thermal.CPerW*load[m] - temp) * k
			if !socBad && soc < reserve-tol {
				add(sat.ID, "", "energy", "SoC %.1f%% below reserve at T+%d", 100*soc/sat.Power.BatteryWh, m+1)
				socBad = true
			}
			if !tempBad && math.Max(prevT, temp) > limit[m]+tol {
				add(sat.ID, "", "thermal", "board %.1f °C > limit %.1f °C at T+%d", math.Max(prevT, temp), limit[m], m)
				tempBad = true
			}
		}
		// downlinks
		type iv struct{ a, b float64 }
		perContact := map[string][]iv{}
		perRun := map[string]float64{}
		runByID := map[string]model.Run{}
		for _, r := range runs {
			runByID[r.ID] = r
		}
		type sev struct{ t, d float64 }
		var store []sev
		for _, r := range runs {
			store = append(store, sev{r.EndMin, r.OutputMB})
		}
		for _, d := range in.Plan.Downlinks {
			if d.SatID != sat.ID {
				continue
			}
			c, ok := contacts[d.ContactID]
			r := runByID[d.RunID]
			if !ok || c.SatID != sat.ID {
				add(sat.ID, d.RunID, "downlink", "unknown contact %s", d.ContactID)
				continue
			}
			if c.Status != "ok" && d.StartMin >= in.Plan.CreatedAtMin {
				add(sat.ID, d.RunID, "downlink", "allocated on missed contact %s", c.ID)
			}
			if d.StartMin < c.AOSMin+model.AcquisitionOverheadMin-tol || d.EndMin > c.LOSMin+tol {
				add(sat.ID, d.RunID, "downlink", "allocation outside usable contact window")
			}
			if d.StartMin < r.EndMin-tol {
				add(sat.ID, d.RunID, "downlink", "downlink before output exists")
			}
			if (d.EndMin-d.StartMin)*sat.Downlink.MBPerMin()+0.5 < d.MB {
				add(sat.ID, d.RunID, "downlink", "%.0f MB exceeds link rate", d.MB)
			}
			perContact[d.ContactID] = append(perContact[d.ContactID], iv{d.StartMin, d.EndMin})
			perRun[d.RunID] += d.MB
			store = append(store, sev{d.EndMin, -d.MB})
		}
		for cid, ivs := range perContact {
			sort.Slice(ivs, func(i, j int) bool { return ivs[i].a < ivs[j].a })
			for i := 1; i < len(ivs); i++ {
				if ivs[i].a < ivs[i-1].b-tol {
					add(sat.ID, "", "downlink", "overlapping allocations in contact %s", cid)
					break
				}
			}
		}
		for id, mb := range perRun {
			if mb > runByID[id].OutputMB+0.5 {
				add(sat.ID, id, "downlink", "downlinked %.0f MB > output %.0f MB", mb, runByID[id].OutputMB)
			}
		}
		lastEnd := map[string]float64{}
		for _, d := range in.Plan.Downlinks {
			if d.SatID == sat.ID && d.EndMin > lastEnd[d.RunID] {
				lastEnd[d.RunID] = d.EndMin
			}
		}
		for _, r := range runs {
			if r.DeliveredMin == nil || r.OutputMB <= 0 {
				continue
			}
			if perRun[r.ID] < r.OutputMB-0.5 {
				add(sat.ID, r.ID, "downlink", "marked delivered but only %.0f of %.0f MB downlinked", perRun[r.ID], r.OutputMB)
			} else if math.Abs(*r.DeliveredMin-lastEnd[r.ID]) > tol {
				add(sat.ID, r.ID, "downlink", "delivery time T+%.1f ≠ last-byte time T+%.1f", *r.DeliveredMin, lastEnd[r.ID])
			}
		}
		sort.Slice(store, func(i, j int) bool {
			if store[i].t != store[j].t {
				return store[i].t < store[j].t
			}
			return store[i].d > store[j].d
		})
		lvl := 0.0
		for _, e := range store {
			lvl += e.d
			if lvl > sat.Downlink.StorageMB+0.5 {
				add(sat.ID, "", "storage", "onboard backlog %.0f MB > %.0f MB", lvl, sat.Downlink.StorageMB)
				break
			}
		}
	}
	if v == nil {
		v = []model.Violation{}
	}
	return v
}
