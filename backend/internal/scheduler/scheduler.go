// Package scheduler compiles OrbitalJobs into per-satellite, time-tagged
// execution plans. It is a deterministic greedy heuristic over 1-minute bins:
// a rejection means "the heuristic found no placement", reported together
// with the binding constraint — not a proof of infeasibility.
//
// It is pure: no HTTP, no Kubernetes, no wall clock (except computeMs stats).
package scheduler

import (
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"orbitkube/internal/model"
	"orbitkube/internal/orbit"
	"orbitkube/internal/twin"
)

const H = model.HorizonMin
const eps = 1e-9

type Input struct {
	Sats     []model.Satellite // any order; sorted internally by ID
	Stations []model.Station
	Eph      *orbit.Ephemeris
	Contacts []model.Contact // current contact list incl. status
	Jobs     []model.Job
	Prev     *model.Plan // currently active plan; nil = bootstrap
	NowMin   float64
	Seq      int
}

type freeIv struct{ a, b float64 }

type contactState struct {
	c    model.Contact
	free []freeIv
	rate float64
}

type satState struct {
	sat       model.Satellite
	eph       *orbit.SatEphem
	busy      []bool
	payloadW  []float64
	tempLimit []float64
	soc, temp []float64
	jobActive map[string][]bool
	storage   [][2]float64 // (t, deltaMB)
	contacts  []*contactState
	uplink    float64
}

type scheduler struct {
	in       Input
	sats     []*satState
	byID     map[string]*satState
	stations map[string]model.Station
	contacts map[string]model.Contact
	runs     []model.Run
	dls      []model.DownlinkAlloc
	unplaced []model.Unplaced
	// scratch
	scSoc, scTemp, scPay []float64
}

// Build computes a plan. The caller signs it and runs the independent checker.
func Build(in Input) *model.Plan {
	t0 := time.Now()
	s := &scheduler{in: in, byID: map[string]*satState{}, stations: map[string]model.Station{}, contacts: map[string]model.Contact{}}
	for _, st := range in.Stations {
		s.stations[st.ID] = st
	}
	sats := append([]model.Satellite(nil), in.Sats...)
	sort.Slice(sats, func(i, j int) bool {
		if sats[i].Name != sats[j].Name {
			return sats[i].Name < sats[j].Name
		}
		return sats[i].ID < sats[j].ID
	})
	for _, sat := range sats {
		ss := &satState{sat: sat, eph: in.Eph.Sats[sat.ID], busy: make([]bool, H), payloadW: make([]float64, H),
			tempLimit: make([]float64, H), jobActive: map[string][]bool{}}
		for m := range ss.tempLimit {
			ss.tempLimit[m] = sat.Thermal.GuardC()
		}
		s.sats = append(s.sats, ss)
		s.byID[sat.ID] = ss
	}
	for _, c := range in.Contacts {
		s.contacts[c.ID] = c
		ss := s.byID[c.SatID]
		if ss == nil || c.Status != "ok" {
			continue
		}
		u0, u1 := c.Usable()
		cs := &contactState{c: c, rate: ss.sat.Downlink.MBPerMin()}
		if u1 > u0 {
			cs.free = []freeIv{{u0, u1}}
		}
		ss.contacts = append(ss.contacts, cs)
	}
	for _, ss := range s.sats {
		sort.Slice(ss.contacts, func(i, j int) bool { return ss.contacts[i].c.AOSMin < ss.contacts[j].c.AOSMin })
	}
	s.scSoc, s.scTemp, s.scPay = make([]float64, H+1), make([]float64, H+1), make([]float64, H)

	plan := &model.Plan{Seq: in.Seq, State: "proposed", CreatedAtMin: in.NowMin, UplinkMin: map[string]float64{}}

	// 1. Uplink (freeze boundary) per satellite.
	for _, ss := range s.sats {
		if in.Prev == nil {
			ss.uplink = 0
		} else {
			ss.uplink = H
			for _, cs := range ss.contacts {
				if cs.c.AOSMin >= in.NowMin {
					ss.uplink = cs.c.AOSMin
					break
				}
			}
		}
		plan.UplinkMin[ss.sat.ID] = ss.uplink
	}

	// 2. Keep runs from the active plan that start before the uplink.
	kept := map[string]bool{}
	var backlog []int // indices into s.runs needing (re)downlink
	if in.Prev != nil {
		for _, r := range in.Prev.Runs {
			ss := s.byID[r.SatID]
			if ss == nil || r.StartMin >= ss.uplink {
				continue
			}
			r.Frozen = r.EndMin > in.NowMin
			r.DeliveredMin = nil
			r.Late = false
			kept[r.ID] = true
			s.commitRun(ss, r)
			s.runs = append(s.runs, r)
		}
		delivered := map[string]float64{}
		for _, d := range in.Prev.Downlinks {
			ss := s.byID[d.SatID]
			c, ok := s.contacts[d.ContactID]
			if !kept[d.RunID] || ss == nil || d.StartMin >= ss.uplink || !ok || c.Status != "ok" {
				continue
			}
			s.reserveDownlink(ss, d)
			ss.storage = append(ss.storage, [2]float64{d.EndMin, -d.MB})
			delivered[d.RunID] += d.MB
		}
		for i := range s.runs {
			r := &s.runs[i]
			if r.OutputMB-delivered[r.ID] > 0.05 {
				backlog = append(backlog, i)
			} else {
				r.DeliveredMin = lastDownlinkEnd(s.dls, r.ID, r.EndMin)
			}
		}
		// Backlog first: deliver ASAP after uplink, no deadline (may be late).
		sort.SliceStable(backlog, func(a, b int) bool {
			ra, rb := s.runs[backlog[a]], s.runs[backlog[b]]
			if ra.Priority != rb.Priority {
				return ra.Priority > rb.Priority
			}
			return ra.EndMin < rb.EndMin
		})
		for _, i := range backlog {
			r := &s.runs[i]
			ss := s.byID[r.SatID]
			rem := r.OutputMB - delivered[r.ID]
			allocs, end, ok := s.planDownlink(ss, rem, math.Max(r.EndMin, ss.uplink), H)
			for _, a := range allocs {
				a.RunID = r.ID
				s.reserveDownlink(ss, a)
			}
			if ok {
				d := lastDownlinkEnd(s.dls, r.ID, end)
				r.DeliveredMin = d
			}
			for _, a := range allocs {
				ss.storage = append(ss.storage, [2]float64{a.EndMin, -a.MB})
			}
		}
		for i := range s.runs {
			r := &s.runs[i]
			r.Late = r.DeliveredMin == nil || *r.DeliveredMin > r.DeadlineMin+eps
		}
	}

	// 3. Simulate energy/thermal with committed load.
	for _, ss := range s.sats {
		ss.soc, ss.temp = twin.Simulate(ss.sat, ss.eph.SunAt, ss.payloadW)
	}

	// 4. Place remaining runs greedily: priority desc, job name, run index.
	jobs := append([]model.Job(nil), in.Jobs...)
	sort.SliceStable(jobs, func(i, j int) bool {
		if jobs[i].Spec.Workload.Priority != jobs[j].Spec.Workload.Priority {
			return jobs[i].Spec.Workload.Priority > jobs[j].Spec.Workload.Priority
		}
		return jobs[i].Name < jobs[j].Name
	})
	for _, j := range jobs {
		for i := 0; i < j.Spec.Workload.Runs; i++ {
			id := fmt.Sprintf("%s#%d", j.Name, i)
			if kept[id] {
				continue
			}
			s.place(j, i, id)
		}
	}

	// 5. Assemble.
	sort.SliceStable(s.runs, func(i, j int) bool {
		if s.runs[i].StartMin != s.runs[j].StartMin {
			return s.runs[i].StartMin < s.runs[j].StartMin
		}
		return s.runs[i].SatID < s.runs[j].SatID
	})
	sort.SliceStable(s.dls, func(i, j int) bool {
		if s.dls[i].StartMin != s.dls[j].StartMin {
			return s.dls[i].StartMin < s.dls[j].StartMin
		}
		return s.dls[i].SatID < s.dls[j].SatID
	})
	plan.Runs = s.runs
	plan.Downlinks = s.dls
	plan.Unplaced = s.unplaced
	if plan.Runs == nil {
		plan.Runs = []model.Run{}
	}
	if plan.Downlinks == nil {
		plan.Downlinks = []model.DownlinkAlloc{}
	}
	if plan.Unplaced == nil {
		plan.Unplaced = []model.Unplaced{}
	}
	plan.Series = map[string]model.Series{}
	for _, ss := range s.sats {
		soc, temp := twin.Simulate(ss.sat, ss.eph.SunAt, ss.payloadW)
		ser := model.Series{SocPct: make([]float64, H+1), TempC: make([]float64, H+1), PayloadW: make([]float64, H+1)}
		for m := 0; m <= H; m++ {
			ser.SocPct[m] = r2(100 * soc[m] / ss.sat.Power.BatteryWh)
			ser.TempC[m] = r2(temp[m])
			if m < H {
				ser.PayloadW[m] = ss.payloadW[m]
			}
		}
		plan.Series[ss.sat.ID] = ser
	}
	plan.Manifests = s.manifests(plan)
	plan.Events = s.events(plan)
	for _, r := range plan.Runs {
		plan.Stats.Placed++
		if r.Late {
			plan.Stats.Late++
		} else {
			plan.Stats.Delivered++
		}
	}
	plan.Stats.Unplaced = len(plan.Unplaced)
	plan.Stats.ComputeMs = time.Since(t0).Milliseconds()
	plan.Violations = []model.Violation{}
	return plan
}

func r2(x float64) float64 { return math.Round(x*100) / 100 }

func lastDownlinkEnd(dls []model.DownlinkAlloc, runID string, def float64) *float64 {
	end := -1.0
	for _, d := range dls {
		if d.RunID == runID && d.EndMin > end {
			end = d.EndMin
		}
	}
	if end < 0 {
		end = def
	}
	return &end
}

// Segments of a run starting at s (duty cycle: A active, W window).
func Segments(start, runtime, A, W int) [][2]int {
	if A == 0 {
		return [][2]int{{start, start + runtime}}
	}
	var segs [][2]int
	t, rem := start, runtime
	for rem > 0 {
		a := A
		if rem < a {
			a = rem
		}
		segs = append(segs, [2]int{t, t + a})
		rem -= a
		t += W
	}
	return segs
}

func (s *scheduler) commitRun(ss *satState, r model.Run) {
	for m := int(r.StartMin); m < int(r.EndMin) && m < H; m++ {
		ss.busy[m] = true
	}
	act := ss.jobActive[r.JobName]
	if act == nil {
		act = make([]bool, H)
		ss.jobActive[r.JobName] = act
	}
	for _, sg := range r.ActiveSegments {
		for m := int(sg[0]); m < int(sg[1]) && m < H; m++ {
			ss.payloadW[m] += r.PowerW
			act[m] = true
			if r.TempLimitC > 0 && r.TempLimitC < ss.tempLimit[m] {
				ss.tempLimit[m] = r.TempLimitC
			}
		}
	}
	if r.OutputMB > 0 {
		ss.storage = append(ss.storage, [2]float64{r.EndMin, r.OutputMB})
	}
}

func (s *scheduler) reserveDownlink(ss *satState, d model.DownlinkAlloc) {
	for _, cs := range ss.contacts {
		if cs.c.ID != d.ContactID {
			continue
		}
		var nf []freeIv
		for _, f := range cs.free {
			if d.EndMin <= f.a+eps || d.StartMin >= f.b-eps {
				nf = append(nf, f)
				continue
			}
			if d.StartMin > f.a+eps {
				nf = append(nf, freeIv{f.a, d.StartMin})
			}
			if d.EndMin < f.b-eps {
				nf = append(nf, freeIv{d.EndMin, f.b})
			}
		}
		cs.free = nf
	}
	s.dls = append(s.dls, d)
}

// planDownlink finds earliest-fit allocations for mb starting >= t0 and
// finishing <= deadline, without mutating state.
func (s *scheduler) planDownlink(ss *satState, mb, t0, deadline float64) ([]model.DownlinkAlloc, float64, bool) {
	if mb <= 0 {
		return nil, t0, true
	}
	rem := mb
	maxEnd := 0.0
	var out []model.DownlinkAlloc
	for _, cs := range ss.contacts {
		if cs.c.LOSMin <= t0 || cs.c.AOSMin >= deadline {
			continue
		}
		for _, f := range cs.free {
			a := math.Max(f.a, t0)
			b := math.Min(f.b, deadline)
			if b-a < 1.0/60 {
				continue
			}
			cap := (b - a) * cs.rate
			take := math.Min(cap, rem)
			end := a + take/cs.rate
			end = math.Ceil(end*60-1e-6) / 60 // whole seconds, conservative
			if end > b {
				end = b
			}
			out = append(out, model.DownlinkAlloc{ContactID: cs.c.ID, SatID: ss.sat.ID, StationID: cs.c.StationID,
				StartMin: math.Round(a*600) / 600, EndMin: end, MB: math.Round(take*10) / 10})
			rem -= take
			maxEnd = math.Max(maxEnd, end)
			if rem <= 1e-6 {
				return out, maxEnd, true
			}
		}
	}
	return out, 0, false
}

const (
	stOverlap = iota + 1
	stSunlight
	stDuty
	stDownlink
	stStorage
	stEnergy
	stThermal
	stOK
)

var stageName = map[int]string{stOverlap: "overlap", stSunlight: "sunlight", stDuty: "dutyCycle", stDownlink: "downlink",
	stStorage: "storage", stEnergy: "energy", stThermal: "thermal"}

type candidate struct {
	ss       *satState
	start    int
	segs     [][2]int
	allocs   []model.DownlinkAlloc
	delivAt  float64
	minSoc   float64
	peakRun  float64
	peakAll  float64
	storePk  float64
	sunCount int
}

func (s *scheduler) place(j model.Job, idx int, id string) {
	w := j.Spec.Workload
	A, W, _ := j.Spec.Duty()
	release := j.Spec.Release(idx)
	maxAge := j.Spec.Downlink.MaxAgeHours * 60
	var matching []*satState
	for _, ss := range s.sats {
		if j.Spec.Matches(ss.sat) {
			matching = append(matching, ss)
		}
	}
	if len(matching) == 0 {
		s.unplaced = append(s.unplaced, model.Unplaced{JobName: j.Name, RunIndex: idx, Binding: "selector",
			Reason: fmt.Sprintf("selector %s matched no satellites", fmtLabels(j.Spec.Selector.MatchLabels))})
		return
	}
	segs0 := Segments(0, w.RuntimeMinutes, A, W)
	span := segs0[len(segs0)-1][1]
	powerCap := math.Inf(1)
	limit := j.Spec.TempLimit()
	best := 0
	bestDetail := ""
	tried := false
	var chosen *candidate
	for start := release; start+span <= H && chosen == nil; start++ {
		for _, ss := range matching {
			if float64(start) < ss.uplink-eps {
				continue
			}
			tried = true
			powerCap = math.Min(ss.sat.Power.PayloadMaxW, firstPos(j.Spec.Constraints.MaxPowerWatts, math.Inf(1)))
			if w.PowerWatts > ss.sat.Power.PayloadMaxW {
				if best < stOverlap {
					best, bestDetail = stOverlap, fmt.Sprintf("job power %.0f W exceeds %s payload cap %.0f W", w.PowerWatts, ss.sat.Name, ss.sat.Power.PayloadMaxW)
				}
				continue
			}
			c, stage, detail := s.evaluate(j, ss, start, A, W, release, maxAge, limit)
			if stage == stOK {
				chosen = c
				break
			}
			if stage > best || (stage == best && bestDetail == "") {
				best, bestDetail = stage, detail
			}
		}
	}
	_ = powerCap
	if chosen == nil {
		u := model.Unplaced{JobName: j.Name, RunIndex: idx}
		if !tried {
			u.Binding, u.Reason = "release", fmt.Sprintf("no start between release T+%s and horizon end after uplink", hm(float64(release)))
		} else {
			u.Binding = stageName[best]
			u.Reason = bestDetail
			if u.Binding == "" {
				u.Binding = "power"
			}
		}
		s.unplaced = append(s.unplaced, u)
		return
	}
	ss := chosen.ss
	r := model.Run{ID: id, JobName: j.Name, RunIndex: idx, SatID: ss.sat.ID, ColorIndex: j.ColorIndex,
		StartMin: float64(chosen.start), EndMin: float64(chosen.segs[len(chosen.segs)-1][1]),
		PowerW: w.PowerWatts, OutputMB: w.OutputMB, TempLimitC: limit, SunlightOnly: j.Spec.Constraints.SunlightOnly,
		DutyActive: A, DutyWindow: W, ReleaseMin: float64(release), Priority: w.Priority,
		Trigger: j.Spec.Downlink.OnGroundArrival.TriggerK8sJob}
	if r.Trigger == "" {
		r.Trigger = j.Spec.Downlink.OnGroundArrival.Webhook
	}
	for _, sg := range chosen.segs {
		r.ActiveSegments = append(r.ActiveSegments, [2]float64{float64(sg[0]), float64(sg[1])})
	}
	r.DeadlineMin = r.EndMin + maxAge
	d := chosen.delivAt
	r.DeliveredMin = &d
	s.commitRun(ss, r)
	for _, a := range chosen.allocs {
		a.RunID = id
		s.reserveDownlink(ss, a)
		ss.storage = append(ss.storage, [2]float64{a.EndMin, -a.MB})
	}
	twin.SimulateFrom(ss.sat, ss.eph.SunAt, ss.payloadW, ss.soc, ss.temp, chosen.start)

	// Trace
	nMatch := len(matching)
	tr := []model.TraceItem{
		{"selector", true, fmt.Sprintf("%s matched %d satellite(s); chose %s (earliest feasible start, tie → name)", fmtLabels(j.Spec.Selector.MatchLabels), nMatch, ss.sat.Name)},
		{"release", true, fmt.Sprintf("start T+%s ≥ release T+%s", hm(r.StartMin), hm(float64(release)))},
		{"uplink", true, fmt.Sprintf("start ≥ plan uplink on %s (T+%s)", ss.sat.Name, hm(ss.uplink))},
		{"overlap", true, "payload computer free for whole run span (1 run at a time)"},
	}
	if r.SunlightOnly {
		tr = append(tr, model.TraceItem{"sunlight", true, fmt.Sprintf("all %d active minutes fully sunlit", w.RuntimeMinutes)})
	} else {
		tr = append(tr, model.TraceItem{"sunlight", true, fmt.Sprintf("not required (%d of %d active min sunlit)", chosen.sunCount, w.RuntimeMinutes)})
	}
	tr = append(tr, model.TraceItem{"power", true, fmt.Sprintf("%.0f W ≤ cap %.0f W", w.PowerWatts, math.Min(ss.sat.Power.PayloadMaxW, firstPos(j.Spec.Constraints.MaxPowerWatts, math.Inf(1))))})
	if A > 0 {
		tr = append(tr, model.TraceItem{"dutyCycle", true, fmt.Sprintf("%dm/%dm → %d min compute over %d min wall clock", A, W, w.RuntimeMinutes, int(r.EndMin-r.StartMin))})
	} else {
		tr = append(tr, model.TraceItem{"dutyCycle", true, "continuous (no duty cycle)"})
	}
	tr = append(tr,
		model.TraceItem{"energy", true, fmt.Sprintf("min SoC %.1f%% ≥ reserve %.0f%%", chosen.minSoc, ss.sat.Power.ReservePct)},
		model.TraceItem{"thermal", true, fmt.Sprintf("peak board temp %.1f °C during run ≤ %.0f °C (guard %.0f °C)", chosen.peakRun, effLimit(limit, ss.sat.Thermal.GuardC()), ss.sat.Thermal.GuardC())},
		model.TraceItem{"storage", true, fmt.Sprintf("peak onboard backlog %.0f MB ≤ %.0f MB", chosen.storePk, ss.sat.Downlink.StorageMB)},
	)
	if w.OutputMB > 0 {
		var codes []string
		seen := map[string]bool{}
		for _, a := range chosen.allocs {
			cd := s.stations[a.StationID].Code
			if !seen[cd] {
				codes = append(codes, cd)
				seen[cd] = true
			}
		}
		tr = append(tr, model.TraceItem{"downlink", true, fmt.Sprintf("%.0f MB on ground T+%s via %s (deadline T+%s, %s ahead)",
			w.OutputMB, hm(d), strings.Join(codes, "+"), hm(r.DeadlineMin), hm(r.DeadlineMin-d))})
	} else {
		tr = append(tr, model.TraceItem{"downlink", true, "no output to downlink"})
	}
	r.Trace = tr
	s.runs = append(s.runs, r)
}

func effLimit(job, guard float64) float64 {
	if job > 0 && job < guard {
		return job
	}
	return guard
}

func firstPos(v, def float64) float64 {
	if v > 0 {
		return v
	}
	return def
}

func (s *scheduler) evaluate(j model.Job, ss *satState, start, A, W, release int, maxAge, limit float64) (*candidate, int, string) {
	w := j.Spec.Workload
	segs := Segments(start, w.RuntimeMinutes, A, W)
	end := segs[len(segs)-1][1]
	for m := start; m < end; m++ {
		if ss.busy[m] {
			return nil, stOverlap, fmt.Sprintf("payload computer busy in every window after release T+%s", hm(float64(release)))
		}
	}
	sun := 0
	for _, sg := range segs {
		for m := sg[0]; m < sg[1]; m++ {
			if ss.eph.SunlitBin(m) {
				sun++
			}
		}
	}
	if j.Spec.Constraints.SunlightOnly && sun < w.RuntimeMinutes {
		return nil, stSunlight, fmt.Sprintf("no free, fully sunlit window for %d active minutes", w.RuntimeMinutes)
	}
	if A > 0 {
		act := ss.jobActive[j.Name]
		if act != nil {
			lo, hi := start-W, end+W
			if lo < 0 {
				lo = 0
			}
			if hi > H {
				hi = H
			}
			mine := make(map[int]bool)
			for _, sg := range segs {
				for m := sg[0]; m < sg[1]; m++ {
					mine[m] = true
				}
			}
			for ws := lo; ws+W <= hi; ws++ {
				cnt := 0
				for m := ws; m < ws+W; m++ {
					if act[m] || mine[m] {
						cnt++
					}
				}
				if cnt > A {
					return nil, stDuty, fmt.Sprintf("rolling %dm/%dm duty cycle exceeded with adjacent runs", A, W)
				}
			}
		}
	}
	deadline := math.Min(float64(end)+maxAge, H)
	allocs, deliv, ok := s.planDownlink(ss, w.OutputMB, float64(end), deadline)
	if !ok {
		return nil, stDownlink, fmt.Sprintf("no booked contact capacity to deliver %.0f MB within %.0fh of run end", w.OutputMB, maxAge/60)
	}
	if w.OutputMB == 0 {
		deliv = float64(end)
	}
	// storage
	evs := append([][2]float64(nil), ss.storage...)
	if w.OutputMB > 0 {
		evs = append(evs, [2]float64{float64(end), w.OutputMB})
		for _, a := range allocs {
			evs = append(evs, [2]float64{a.EndMin, -a.MB})
		}
	}
	sort.Slice(evs, func(a, b int) bool {
		if evs[a][0] != evs[b][0] {
			return evs[a][0] < evs[b][0]
		}
		return evs[a][1] > evs[b][1]
	})
	lvl, pk := 0.0, 0.0
	for _, e := range evs {
		lvl += e[1]
		pk = math.Max(pk, lvl)
	}
	if pk > ss.sat.Downlink.StorageMB+eps {
		return nil, stStorage, fmt.Sprintf("onboard storage would exceed %.0f MB", ss.sat.Downlink.StorageMB)
	}
	// energy + thermal
	copy(s.scPay, ss.payloadW)
	active := make([]bool, end-start)
	for _, sg := range segs {
		for m := sg[0]; m < sg[1]; m++ {
			s.scPay[m] += w.PowerWatts
			active[m-start] = true
		}
	}
	s.scSoc[start], s.scTemp[start] = ss.soc[start], ss.temp[start]
	twin.SimulateFrom(ss.sat, ss.eph.SunAt, s.scPay, s.scSoc, s.scTemp, start)
	reserve := ss.sat.Power.BatteryWh * ss.sat.Power.ReservePct / 100
	minSoc := math.Inf(1)
	for m := start + 1; m <= H; m++ {
		if s.scSoc[m] < reserve-eps {
			return nil, stEnergy, fmt.Sprintf("battery reserve (%.0f%%) binding on all candidate windows", ss.sat.Power.ReservePct)
		}
		minSoc = math.Min(minSoc, s.scSoc[m])
	}
	peakRun, peakAll := -math.Inf(1), -math.Inf(1)
	for m := start; m < H; m++ {
		lim := ss.tempLimit[m]
		if m < end && active[m-start] && limit > 0 && limit < lim {
			lim = limit
		}
		t := math.Max(s.scTemp[m], s.scTemp[m+1])
		if t > lim+eps {
			return nil, stThermal, fmt.Sprintf("predicted board temp would exceed %.0f °C in every candidate window", effLimit(limit, ss.sat.Thermal.GuardC()))
		}
		if m < end {
			peakRun = math.Max(peakRun, t)
		}
		peakAll = math.Max(peakAll, t)
	}
	return &candidate{ss: ss, start: start, segs: segs, allocs: allocs, delivAt: deliv,
		minSoc: 100 * minSoc / ss.sat.Power.BatteryWh, peakRun: peakRun, peakAll: peakAll, storePk: pk, sunCount: sun}, stOK, ""
}

func fmtLabels(m map[string]string) string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var parts []string
	for _, k := range keys {
		parts = append(parts, k+"="+m[k])
	}
	return "{" + strings.Join(parts, ",") + "}"
}

// hm formats minutes as HhMMm.
func hm(min float64) string {
	if min < 0 {
		return "-" + hm(-min)
	}
	t := int(math.Round(min))
	return fmt.Sprintf("%dh%02dm", t/60, t%60)
}

func (s *scheduler) manifests(p *model.Plan) map[string]model.Manifest {
	out := map[string]model.Manifest{}
	for _, ss := range s.sats {
		mf := model.Manifest{SatID: ss.sat.ID, Seq: p.Seq, ValidFromMin: ss.uplink, ValidUntilMin: H, ModelVersion: ModelVersion, Slots: []model.Slot{}}
		for _, r := range p.Runs {
			if r.SatID == ss.sat.ID && r.StartMin >= ss.uplink {
				mf.Slots = append(mf.Slots, model.Slot{Type: "run", StartMin: r.StartMin, EndMin: r.EndMin, Ref: r.ID})
			}
		}
		for _, d := range p.Downlinks {
			if d.SatID == ss.sat.ID && d.StartMin >= ss.uplink {
				mf.Slots = append(mf.Slots, model.Slot{Type: "downlink", StartMin: d.StartMin, EndMin: d.EndMin, Ref: d.RunID + "@" + d.ContactID})
			}
		}
		sort.SliceStable(mf.Slots, func(a, b int) bool { return mf.Slots[a].StartMin < mf.Slots[b].StartMin })
		out[ss.sat.ID] = mf
	}
	return out
}

const ModelVersion = "ok-twin-0.1"

func (s *scheduler) events(p *model.Plan) []model.Event {
	var ev []model.Event
	name := func(id string) string {
		if ss := s.byID[id]; ss != nil {
			return ss.sat.Name
		}
		return id
	}
	for _, c := range s.in.Contacts {
		st := s.stations[c.StationID]
		if c.Status == "ok" {
			ev = append(ev, model.Event{TMin: c.AOSMin, Type: "AOS", SatID: c.SatID, Text: fmt.Sprintf("AOS %s @ %s (max el %.0f°)", name(c.SatID), st.Code, c.MaxElevDeg)})
			ev = append(ev, model.Event{TMin: c.LOSMin, Type: "LOS", SatID: c.SatID, Text: fmt.Sprintf("LOS %s @ %s", name(c.SatID), st.Code)})
		} else {
			ev = append(ev, model.Event{TMin: c.AOSMin, Type: "CONTACT_MISSED", SatID: c.SatID, Text: fmt.Sprintf("Contact missed: %s @ %s — anomaly (not an expected blackout)", name(c.SatID), st.Code)})
		}
	}
	for _, r := range p.Runs {
		ev = append(ev, model.Event{TMin: r.StartMin, Type: "RUN_START", SatID: r.SatID, Text: fmt.Sprintf("%s started on %s", r.ID, name(r.SatID))})
		ev = append(ev, model.Event{TMin: r.EndMin, Type: "RUN_END", SatID: r.SatID, Text: fmt.Sprintf("%s finished on %s (%.0f MB output)", r.ID, name(r.SatID), r.OutputMB)})
		if r.DeliveredMin != nil && r.OutputMB > 0 {
			var codes []string
			seen := map[string]bool{}
			for _, d := range p.Downlinks {
				if d.RunID == r.ID && !seen[d.StationID] {
					codes = append(codes, s.stations[d.StationID].Code)
					seen[d.StationID] = true
				}
			}
			late := ""
			if r.Late {
				late = " (LATE)"
			}
			ev = append(ev, model.Event{TMin: *r.DeliveredMin, Type: "GROUND_ARRIVAL", SatID: r.SatID, Text: fmt.Sprintf("Ground arrival %s via %s%s", r.ID, strings.Join(codes, "+"), late)})
			if r.Trigger != "" {
				ev = append(ev, model.Event{TMin: *r.DeliveredMin, Type: "WEBHOOK", SatID: r.SatID, Text: fmt.Sprintf("Triggered ground job %s for %s", r.Trigger, r.ID)})
			}
		}
	}
	if s.in.Prev != nil {
		for _, ss := range s.sats {
			if ss.uplink < H {
				ev = append(ev, model.Event{TMin: ss.uplink, Type: "PLAN_UPLINKED", SatID: ss.sat.ID, Text: fmt.Sprintf("Plan #%d uplinked to %s — now active", p.Seq, ss.sat.Name)})
			}
		}
		for _, e := range s.in.Prev.Events {
			if e.Type == "PLAN_UPLINKED" && e.TMin < p.CreatedAtMin {
				ev = append(ev, e)
			}
		}
	}
	sort.SliceStable(ev, func(a, b int) bool {
		if ev[a].TMin != ev[b].TMin {
			return ev[a].TMin < ev[b].TMin
		}
		return ev[a].Type < ev[b].Type
	})
	return ev
}

// Diff compares a proposal with the active plan by run id.
type DiffItem struct {
	RunID            string    `json:"runId"`
	Kind             string    `json:"kind"`
	Before           *RunBrief `json:"before"`
	After            *RunBrief `json:"after"`
	DeliveryDeltaMin *float64  `json:"deliveryDeltaMin"`
}
type RunBrief struct {
	SatID        string   `json:"satId"`
	StartMin     float64  `json:"startMin"`
	DeliveredMin *float64 `json:"deliveredMin"`
	Late         bool     `json:"late"`
}
type Diff struct {
	FromSeq int            `json:"fromSeq"`
	ToSeq   int            `json:"toSeq"`
	Counts  map[string]int `json:"counts"`
	Items   []DiffItem     `json:"items"`
}

func brief(r model.Run) *RunBrief {
	return &RunBrief{SatID: r.SatID, StartMin: r.StartMin, DeliveredMin: r.DeliveredMin, Late: r.Late}
}

func PlanDiff(a, b *model.Plan) *Diff {
	d := &Diff{FromSeq: a.Seq, ToSeq: b.Seq, Counts: map[string]int{"moved": 0, "late": 0, "dropped": 0, "added": 0, "unchanged": 0}, Items: []DiffItem{}}
	am := map[string]model.Run{}
	for _, r := range a.Runs {
		am[r.ID] = r
	}
	bm := map[string]bool{}
	for _, r := range b.Runs {
		bm[r.ID] = true
		old, ok := am[r.ID]
		if !ok {
			d.Items = append(d.Items, DiffItem{RunID: r.ID, Kind: "added", After: brief(r)})
			d.Counts["added"]++
			continue
		}
		var delta *float64
		if old.DeliveredMin != nil && r.DeliveredMin != nil {
			x := math.Round((*r.DeliveredMin-*old.DeliveredMin)*10) / 10
			delta = &x
		}
		kind := ""
		switch {
		case r.Late && !old.Late:
			kind = "late"
		case old.SatID != r.SatID || old.StartMin != r.StartMin || (delta != nil && math.Abs(*delta) > 0.05) || (old.DeliveredMin == nil) != (r.DeliveredMin == nil):
			kind = "moved"
		}
		if kind == "" {
			d.Counts["unchanged"]++
			continue
		}
		d.Counts[kind]++
		d.Items = append(d.Items, DiffItem{RunID: r.ID, Kind: kind, Before: brief(old), After: brief(r), DeliveryDeltaMin: delta})
	}
	for _, r := range a.Runs {
		if !bm[r.ID] {
			d.Counts["dropped"]++
			d.Items = append(d.Items, DiffItem{RunID: r.ID, Kind: "dropped", Before: brief(r)})
		}
	}
	order := map[string]int{"late": 0, "dropped": 1, "moved": 2, "added": 3}
	sort.SliceStable(d.Items, func(i, j int) bool {
		if order[d.Items[i].Kind] != order[d.Items[j].Kind] {
			return order[d.Items[i].Kind] < order[d.Items[j].Kind]
		}
		return d.Items[i].RunID < d.Items[j].RunID
	})
	return d
}
