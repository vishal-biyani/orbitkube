package server

import (
	"fmt"
	"math/rand"
	"testing"

	"orbitkube/internal/model"
)

// Random job sets and random disruptions must never yield checker violations.
func TestPropertyNoViolations(t *testing.T) {
	base := NewSession()
	rng := rand.New(rand.NewSource(42))
	sensors := []string{"optical", "sar", "rf", "hyperspectral"}
	duties := []string{"", "", "4m/10m", "10m/15m", "5m/8m"}
	for it := 0; it < 60; it++ {
		s := &Session{sats: base.sats, stations: base.stations, eph: base.eph, signer: base.signer}
		s.contacts = append([]model.Contact(nil), base.contacts...)
		var jobs []model.Job
		for k := 0; k < 3+rng.Intn(5); k++ {
			j := model.Job{Name: fmt.Sprintf("j%d-%d", it, k), State: "active", ColorIndex: k}
			j.Spec.Selector.MatchLabels = map[string]string{"sensor": sensors[rng.Intn(len(sensors))]}
			j.Spec.Workload = model.Workload{RuntimeMinutes: 3 + rng.Intn(40), Runs: 1 + rng.Intn(10), Priority: rng.Intn(100),
				PowerWatts: float64(5 + rng.Intn(40)), OutputMB: float64(rng.Intn(4000))}
			j.Spec.Constraints = model.Constraints{SunlightOnly: rng.Intn(2) == 0, DutyCycle: duties[rng.Intn(len(duties))]}
			if rng.Intn(2) == 0 {
				j.Spec.Constraints.MaxBoardTempC = float64(50 + rng.Intn(25))
			}
			j.Spec.Downlink.MaxAgeHours = float64(1 + rng.Intn(8))
			if err := j.Validate(); err != nil {
				continue
			}
			jobs = append(jobs, j)
		}
		s.jobs = jobs
		p := s.build(nil, 0, 1)
		if len(p.Violations) > 0 {
			t.Fatalf("iter %d bootstrap: %+v", it, p.Violations[0])
		}
		// random disruption + replan
		now := float64(rng.Intn(1200))
		for i := range s.contacts {
			c := &s.contacts[i]
			if c.AOSMin > now && c.AOSMin < now+240 && rng.Intn(3) == 0 {
				c.Status, c.CapacityMB = "missed", 0
			}
		}
		q := s.build(p, now, 2)
		if len(q.Violations) > 0 {
			t.Fatalf("iter %d replan@%.0f: %+v", it, now, q.Violations[0])
		}
	}
}
