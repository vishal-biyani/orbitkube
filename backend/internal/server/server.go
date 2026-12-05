// Package server exposes the control plane over REST (docs/API.md) and owns
// the in-memory demo session.
package server

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"log"
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"orbitkube/internal/checker"
	"orbitkube/internal/manifest"
	"orbitkube/internal/model"
	"orbitkube/internal/orbit"
	"orbitkube/internal/scenario"
	"orbitkube/internal/scheduler"
)

type Approval struct {
	Seq     int     `json:"seq"`
	AtMin   float64 `json:"atMin"`
	Summary string  `json:"summary"`
}

type Disruption struct {
	ID         string   `json:"id"`
	AtMin      float64  `json:"atMin"`
	Type       string   `json:"type"`
	Detail     string   `json:"detail"`
	ContactIDs []string `json:"contactIds"`
}

type Session struct {
	mu          sync.Mutex
	sats        []model.Satellite
	stations    []model.Station
	eph         *orbit.Ephemeris
	contacts    []model.Contact
	jobs        []model.Job
	active      *model.Plan
	proposal    *model.Plan
	propReason  string
	committed   []model.Job // job set as of the active plan; restored on discard
	approvals   []Approval
	disruptions []Disruption
	signer      *manifest.Signer
	tracks      map[string][][3]float64
	nextColor   int
}

func NewSession() *Session {
	s := &Session{signer: manifest.NewDemoSigner()}
	s.reset()
	return s
}

func (s *Session) reset() {
	t0 := time.Now()
	s.sats = scenario.Satellites()
	s.stations = scenario.Stations()
	s.eph = orbit.Compute(scenario.Epoch, s.sats, s.stations)
	s.contacts = append([]model.Contact(nil), s.eph.Contacts...)
	s.jobs = scenario.SeedJobs()
	s.committed = nil
	s.nextColor = len(s.jobs)
	s.tracks = map[string][][3]float64{}
	for id, e := range s.eph.Sats {
		s.tracks[id] = e.Track
	}
	s.proposal, s.approvals, s.disruptions = nil, nil, nil
	p := s.build(nil, 0, 1)
	zero := 0.0
	p.State, p.ApprovedAtMin = "approved", &zero
	s.signer.Sign(p)
	s.active = p
	s.approvals = []Approval{{Seq: 1, AtMin: 0, Summary: "Bootstrap plan (pre-loaded before epoch)"}}
	log.Printf("session ready: %d sats, %d contacts, %d runs, %d violations, ephemeris+plan in %v",
		len(s.sats), len(s.contacts), len(p.Runs), len(p.Violations), time.Since(t0))
}

func (s *Session) build(prev *model.Plan, now float64, seq int) *model.Plan {
	p := scheduler.Build(scheduler.Input{Sats: s.sats, Stations: s.stations, Eph: s.eph, Contacts: s.contacts,
		Jobs: s.jobs, Prev: prev, NowMin: now, Seq: seq})
	sun := map[string][]bool{}
	for id, e := range s.eph.Sats {
		sun[id] = e.SunAt
	}
	jobs := map[string]model.Job{}
	for _, j := range s.jobs {
		jobs[j.Name] = j
	}
	p.Violations = checker.Check(checker.Input{Sats: s.sats, SunAt: sun, Contacts: s.contacts, Jobs: jobs, Plan: p})
	s.signer.Hash(p)
	return p
}

func (s *Session) snapshotJobs() {
	if s.proposal == nil {
		s.committed = append([]model.Job(nil), s.jobs...)
	}
}

func (s *Session) replan(now float64, reason string) {
	if now < s.active.CreatedAtMin {
		now = s.active.CreatedAtMin
	}
	s.proposal = s.build(s.active, now, s.active.Seq+1)
	s.propReason = reason
}

func (s *Session) jobsWithCounts(p *model.Plan) []model.Job {
	placed := map[string]int{}
	for _, r := range p.Runs {
		placed[r.JobName]++
	}
	out := make([]model.Job, len(s.jobs))
	for i, j := range s.jobs {
		j.PlacedRuns = placed[j.Name]
		out[i] = j
	}
	return out
}

func (s *Session) stateJSON() map[string]any {
	ecl := map[string][][2]float64{}
	for id, e := range s.eph.Sats {
		ecl[id] = e.Eclipses
	}
	ref := s.active
	if s.proposal != nil {
		ref = s.proposal
	}
	var diff any
	if s.proposal != nil {
		diff = scheduler.PlanDiff(s.active, s.proposal)
	}
	return map[string]any{
		"epoch":          scenario.Epoch.Format(time.RFC3339),
		"horizonMin":     model.HorizonMin,
		"modelVersion":   scheduler.ModelVersion,
		"sessionNote":    "In-memory demo session; restarting the server resets it.",
		"satellites":     s.sats,
		"stations":       s.stations,
		"eclipses":       ecl,
		"contacts":       s.contacts,
		"jobs":           s.jobsWithCounts(ref),
		"activePlan":     s.active,
		"proposal":       s.proposal,
		"proposalReason": s.propReason,
		"diff":           diff,
		"approvals":      nonNil(s.approvals),
		"disruptions":    nonNilD(s.disruptions),
	}
}

func nonNil(a []Approval) []Approval {
	if a == nil {
		return []Approval{}
	}
	return a
}
func nonNilD(a []Disruption) []Disruption {
	if a == nil {
		return []Disruption{}
	}
	return a
}

func (s *Session) satName(id string) string {
	for _, x := range s.sats {
		if x.ID == id {
			return x.Name
		}
	}
	return id
}
func (s *Session) stationCode(id string) string {
	for _, x := range s.stations {
		if x.ID == id {
			return x.Code
		}
	}
	return id
}

func clock(min float64) string {
	t := scenario.Epoch.Add(time.Duration(min * float64(time.Minute)))
	return t.Format("15:04")
}

// ---------- HTTP ----------

type Server struct {
	S  *Session
	UI fs.FS // optional embedded UI
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func errJSON(w http.ResponseWriter, code int, msg string) {
	writeJSON(w, code, map[string]string{"error": msg})
}

func (srv *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	s := srv.S
	mux.HandleFunc("GET /api/state", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		defer s.mu.Unlock()
		writeJSON(w, 200, s.stateJSON())
	})
	mux.HandleFunc("GET /api/tracks", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		defer s.mu.Unlock()
		writeJSON(w, 200, map[string]any{"stepMin": 1, "tracks": s.tracks})
	})
	mux.HandleFunc("GET /api/templates", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, scenario.Templates())
	})
	mux.HandleFunc("POST /api/jobs", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			YAML   string  `json:"yaml"`
			NowMin float64 `json:"nowMin"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			errJSON(w, 400, "body must be JSON {yaml, nowMin}")
			return
		}
		j, err := scenario.ParseJob(body.YAML)
		if err != nil {
			errJSON(w, 400, err.Error())
			return
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		s.snapshotJobs()
		replaced := false
		for i, ex := range s.jobs {
			if ex.Name == j.Name {
				j.ColorIndex = ex.ColorIndex
				s.jobs[i] = j
				replaced = true
			}
		}
		if !replaced {
			j.ColorIndex = s.nextColor % 8
			s.nextColor++
			s.jobs = append(s.jobs, j)
		}
		verb := "Submit"
		if replaced {
			verb = "Update"
		}
		s.replan(body.NowMin, fmt.Sprintf("%s job %s", verb, j.Name))
		writeJSON(w, 200, s.stateJSON())
	})
	mux.HandleFunc("DELETE /api/jobs/{name}", func(w http.ResponseWriter, r *http.Request) {
		name := r.PathValue("name")
		now, _ := strconv.ParseFloat(r.URL.Query().Get("nowMin"), 64)
		s.mu.Lock()
		defer s.mu.Unlock()
		s.snapshotJobs()
		n := len(s.jobs)
		var keep []model.Job
		for _, j := range s.jobs {
			if j.Name != name {
				keep = append(keep, j)
			}
		}
		if len(keep) == n {
			errJSON(w, 404, "no such job")
			return
		}
		s.jobs = keep
		s.replan(now, "Delete job "+name)
		writeJSON(w, 200, s.stateJSON())
	})
	mux.HandleFunc("POST /api/disruptions", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Type      string  `json:"type"`
			SatID     string  `json:"satId"`
			StationID string  `json:"stationId"`
			Hours     float64 `json:"hours"`
			NowMin    float64 `json:"nowMin"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			errJSON(w, 400, "bad JSON")
			return
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		now := math.Max(body.NowMin, s.active.CreatedAtMin)
		var hit []string
		var detail string
		switch body.Type {
		case "missNextPass":
			for i := range s.contacts {
				c := &s.contacts[i]
				if c.SatID == body.SatID && c.Status == "ok" && c.AOSMin >= now {
					c.Status, c.CapacityMB = "missed", 0
					hit = append(hit, c.ID)
					detail = fmt.Sprintf("%s @ %s %s–%s missed", s.satName(c.SatID), s.stationCode(c.StationID), clock(c.AOSMin), clock(c.LOSMin))
					break
				}
			}
		case "stationOutage":
			if body.Hours <= 0 {
				body.Hours = 4
			}
			end := now + body.Hours*60
			for i := range s.contacts {
				c := &s.contacts[i]
				if c.StationID == body.StationID && c.Status == "ok" && c.AOSMin >= now && c.AOSMin < end {
					c.Status, c.CapacityMB = "missed", 0
					hit = append(hit, c.ID)
				}
			}
			detail = fmt.Sprintf("%s outage %s–%s (%d contacts lost)", s.stationCode(body.StationID), clock(now), clock(end), len(hit))
		default:
			errJSON(w, 400, "type must be missNextPass or stationOutage")
			return
		}
		if len(hit) == 0 {
			errJSON(w, 409, "no upcoming contacts affected")
			return
		}
		d := Disruption{ID: fmt.Sprintf("d-%d", len(s.disruptions)+1), AtMin: now, Type: map[string]string{"missNextPass": "missContact", "stationOutage": "stationOutage"}[body.Type], Detail: detail, ContactIDs: hit}
		s.disruptions = append(s.disruptions, d)
		s.replan(now, "Replan after "+detail)
		writeJSON(w, 200, s.stateJSON())
	})
	mux.HandleFunc("POST /api/plan/approve", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			NowMin float64 `json:"nowMin"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		s.mu.Lock()
		defer s.mu.Unlock()
		if s.proposal == nil {
			errJSON(w, 409, "no proposal to approve")
			return
		}
		now := math.Max(body.NowMin, s.proposal.CreatedAtMin)
		// Recompute at approval time so what is signed reflects reality now.
		p := s.build(s.active, now, s.active.Seq+1)
		if len(p.Violations) > 0 {
			s.proposal = p
			errJSON(w, 409, fmt.Sprintf("refusing to sign: %d constraint violation(s), first: %s %s", len(p.Violations), p.Violations[0].Constraint, p.Violations[0].Detail))
			return
		}
		p.State, p.ApprovedAtMin = "approved", &now
		s.signer.Sign(p)
		s.active, s.proposal = p, nil
		for i := range s.jobs {
			s.jobs[i].State = "active"
		}
		s.approvals = append(s.approvals, Approval{Seq: p.Seq, AtMin: now, Summary: s.propReason})
		s.propReason = ""
		writeJSON(w, 200, s.stateJSON())
	})
	mux.HandleFunc("POST /api/plan/discard", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		defer s.mu.Unlock()
		if s.proposal != nil && s.committed != nil {
			s.jobs = append([]model.Job(nil), s.committed...)
		}
		s.proposal, s.propReason = nil, ""
		writeJSON(w, 200, s.stateJSON())
	})
	mux.HandleFunc("POST /api/reset", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		defer s.mu.Unlock()
		s.reset()
		writeJSON(w, 200, s.stateJSON())
	})
	mux.HandleFunc("GET /api/verify", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		defer s.mu.Unlock()
		writeJSON(w, 200, map[string]any{"seq": s.active.Seq, "keyId": s.signer.KeyID, "valid": s.signer.Verify(s.active)})
	})
	if srv.UI != nil {
		files := http.FileServer(http.FS(srv.UI))
		mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
			p := strings.TrimPrefix(r.URL.Path, "/")
			if p == "" {
				p = "index.html"
			}
			if _, err := fs.Stat(srv.UI, p); err != nil {
				r.URL.Path = "/"
			}
			files.ServeHTTP(w, r)
		})
	}
	return logMW(mux)
}

func logMW(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t := time.Now()
		h.ServeHTTP(w, r)
		if strings.HasPrefix(r.URL.Path, "/api/") && r.Method != "GET" {
			log.Printf("%s %s %v", r.Method, r.URL.Path, time.Since(t).Round(time.Millisecond))
		}
	})
}

var _ = sort.Strings
