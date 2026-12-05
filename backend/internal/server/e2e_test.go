package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"orbitkube/internal/model"
	"orbitkube/internal/scenario"
	"orbitkube/internal/scheduler"
)

type stateResp struct {
	Jobs       []model.Job       `json:"jobs"`
	ActivePlan *model.Plan       `json:"activePlan"`
	Proposal   *model.Plan       `json:"proposal"`
	Diff       *scheduler.Diff   `json:"diff"`
	Contacts   []model.Contact   `json:"contacts"`
	Error      string            `json:"error"`
	Satellites []model.Satellite `json:"satellites"`
}

func do(t *testing.T, h http.Handler, method, path string, body any) stateResp {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		_ = json.NewEncoder(&buf).Encode(body)
	}
	req := httptest.NewRequest(method, path, &buf)
	rec := httptest.NewRecorder()
	start := time.Now()
	h.ServeHTTP(rec, req)
	if d := time.Since(start); d > 3*time.Second {
		t.Fatalf("%s %s took %v", method, path, d)
	}
	var s stateResp
	if err := json.Unmarshal(rec.Body.Bytes(), &s); err != nil {
		t.Fatalf("%s %s: bad json: %v", method, path, err)
	}
	return s
}

func llmYAML(t *testing.T) string {
	for _, tp := range scenario.Templates() {
		if tp.Name == "onboard-llm-summarize" {
			return tp.YAML
		}
	}
	t.Fatal("no llm template")
	return ""
}

// The implementation gate: submit job → plan → miss pass → replan → approve → ground arrival.
func TestSeededScenarioEndToEnd(t *testing.T) {
	h := (&Server{S: NewSession()}).Handler()
	s := do(t, h, "GET", "/api/state", nil)
	if len(s.ActivePlan.Violations) != 0 {
		t.Fatalf("bootstrap violations: %+v", s.ActivePlan.Violations)
	}
	if s.ActivePlan.Stats.Unplaced != 0 {
		t.Fatalf("bootstrap unplaced: %+v", s.ActivePlan.Unplaced)
	}

	// Heavy LLM job without duty cycle is rejected on thermal.
	s = do(t, h, "POST", "/api/jobs", map[string]any{"yaml": llmYAML(t), "nowMin": 60})
	if s.Proposal == nil {
		t.Fatalf("no proposal: %s", s.Error)
	}
	rej := 0
	for _, u := range s.Proposal.Unplaced {
		if u.JobName == "onboard-llm-summarize" {
			rej++
			if u.Binding != "thermal" {
				t.Errorf("llm run %d binding = %s (%s), want thermal", u.RunIndex, u.Binding, u.Reason)
			}
		}
	}
	if rej == 0 {
		t.Errorf("expected thermal rejection of LLM job without duty cycle")
	}
	// With duty cycle it fits.
	y := strings.Replace(llmYAML(t), `    # dutyCycle: "10m/15m"   # uncomment to make it thermally feasible`, `    dutyCycle: "10m/15m"`, 1)
	s = do(t, h, "POST", "/api/jobs", map[string]any{"yaml": y, "nowMin": 60})
	placed := 0
	for _, r := range s.Proposal.Runs {
		if r.JobName == "onboard-llm-summarize" {
			placed++
			if r.StartMin < s.Proposal.UplinkMin[r.SatID] {
				t.Errorf("new run before uplink")
			}
		}
	}
	if placed == 0 {
		t.Errorf("duty-cycled LLM job not placed: %+v", s.Proposal.Unplaced)
	}
	if len(s.Proposal.Violations) != 0 {
		t.Fatalf("violations: %+v", s.Proposal.Violations)
	}
	s = do(t, h, "POST", "/api/plan/approve", map[string]any{"nowMin": 61})
	if s.ActivePlan.Seq != 2 || s.ActivePlan.Signature == nil {
		t.Fatalf("approve failed: seq %d", s.ActivePlan.Seq)
	}

	// Find a SAR run that will be waiting to downlink, and miss the pass it uses.
	var target *model.Run
	for i, r := range s.ActivePlan.Runs {
		if strings.HasPrefix(r.ID, "sar-vessel") && r.StartMin > 200 {
			target = &s.ActivePlan.Runs[i]
			break
		}
	}
	if target == nil {
		t.Fatal("no SAR run")
	}
	now := target.StartMin - 1
	s = do(t, h, "POST", "/api/disruptions", map[string]any{"type": "stationOutage", "stationId": firstStation(s, target.ID), "hours": 3, "nowMin": now})
	if s.Proposal == nil || s.Diff == nil {
		t.Fatalf("no replan: %s", s.Error)
	}
	p := s.Proposal
	if len(p.Violations) != 0 {
		t.Fatalf("replan violations: %+v", p.Violations)
	}
	// Frozen execution: runs of the active plan starting before uplink are unchanged.
	act := map[string]model.Run{}
	for _, r := range s.ActivePlan.Runs {
		act[r.ID] = r
	}
	for _, r := range p.Runs {
		if old, ok := act[r.ID]; ok && old.StartMin < p.UplinkMin[old.SatID] {
			if r.StartMin != old.StartMin || r.SatID != old.SatID {
				t.Errorf("frozen run %s moved", r.ID)
			}
		}
	}
	// Backlog conservation: every delivered run downlinked exactly its output.
	mb := map[string]float64{}
	for _, d := range p.Downlinks {
		mb[d.RunID] += d.MB
	}
	for _, r := range p.Runs {
		if r.DeliveredMin != nil && r.OutputMB > 0 && (mb[r.ID] < r.OutputMB-1 || mb[r.ID] > r.OutputMB+1) {
			t.Errorf("run %s output %.0f MB but downlinked %.0f MB", r.ID, r.OutputMB, mb[r.ID])
		}
	}
	// Exactly one GROUND_ARRIVAL per delivered run with output.
	ga := map[string]int{}
	for _, e := range p.Events {
		if e.Type == "GROUND_ARRIVAL" {
			ga[strings.Fields(e.Text)[2]]++
		}
	}
	for _, r := range p.Runs {
		want := 0
		if r.DeliveredMin != nil && r.OutputMB > 0 {
			want = 1
		}
		if ga[r.ID] != want {
			t.Errorf("run %s: %d ground arrivals, want %d", r.ID, ga[r.ID], want)
		}
	}
	t.Logf("diff counts: %+v", s.Diff.Counts)
	s = do(t, h, "POST", "/api/plan/approve", map[string]any{"nowMin": now + 1})
	if s.ActivePlan.Seq != 3 {
		t.Fatalf("seq %d", s.ActivePlan.Seq)
	}
}

func firstStation(s stateResp, runID string) string {
	for _, d := range s.ActivePlan.Downlinks {
		if d.RunID == runID {
			return d.StationID
		}
	}
	return "sval"
}

func TestDeterminism(t *testing.T) {
	a := NewSession()
	b := NewSession()
	if a.active.SHA256 != b.active.SHA256 || *a.active.Signature != *b.active.Signature {
		t.Fatal("same snapshot produced different plan bytes")
	}
}

func TestHostileJobSpecsRejected(t *testing.T) {
	h := (&Server{S: NewSession()}).Handler()
	base := llmYAML(t)
	for _, bad := range []struct{ from, to string }{
		{"runs: 3", "runs: 3\n    releaseAfterMinutes: -5000"},
		{"runs: 3", "runs: 3\n    everyMinutes: -100"},
		{`    # dutyCycle: "10m/15m"   # uncomment to make it thermally feasible`, `    dutyCycle: "1m/99999999999999999999m"`},
		{"maxAgeHours: 8", "maxAgeHours: 1e300"},
	} {
		s := do(t, h, "POST", "/api/jobs", map[string]any{"yaml": strings.Replace(base, bad.from, bad.to, 1), "nowMin": 0})
		if s.Error == "" {
			t.Errorf("accepted hostile spec %q", bad.to)
		}
	}
}

func TestDiscardRestoresUpdatedJob(t *testing.T) {
	h := (&Server{S: NewSession()}).Handler()
	var orig string
	for _, tp := range scenario.Templates() {
		if tp.Name == "cloud-mask-optical" {
			orig = tp.YAML
		}
	}
	s := do(t, h, "POST", "/api/jobs", map[string]any{"yaml": strings.Replace(orig, "runs: 12", "runs: 2", 1), "nowMin": 10})
	s = do(t, h, "POST", "/api/plan/discard", map[string]any{})
	for _, j := range s.Jobs {
		if j.Name == "cloud-mask-optical" {
			if j.Spec.Workload.Runs != 12 || j.State != "active" {
				t.Fatalf("discard did not restore original job: runs=%d state=%s", j.Spec.Workload.Runs, j.State)
			}
			return
		}
	}
	t.Fatal("original job deleted by discard")
}

func TestDisruptionKeepsInProgressContact(t *testing.T) {
	h := (&Server{S: NewSession()}).Handler()
	s := do(t, h, "GET", "/api/state", nil)
	c := s.Contacts[10]
	now := (c.AOSMin + c.LOSMin) / 2
	s = do(t, h, "POST", "/api/disruptions", map[string]any{"type": "stationOutage", "stationId": c.StationID, "hours": 2, "nowMin": now})
	for _, x := range s.Contacts {
		if x.ID == c.ID && x.Status != "ok" {
			t.Fatal("in-progress contact was retroactively marked missed")
		}
	}
}
