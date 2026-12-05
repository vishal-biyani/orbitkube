// Package model holds the CRD-shaped domain types shared by the scheduler,
// checker and API. JSON field names follow docs/API.md.
package model

import (
	"fmt"
	"math"
	"regexp"
	"strconv"
)

const HorizonMin = 1440

type Orbit struct {
	AltKm      float64 `json:"altKm"`
	IncDeg     float64 `json:"incDeg"`
	PeriodMin  float64 `json:"periodMin"`
	BetaDeg    float64 `json:"betaDeg"`
	EclipsePct float64 `json:"eclipsePct"`
}

type Power struct {
	SolarW      float64 `json:"solarW"`
	BusW        float64 `json:"busW"`
	BatteryWh   float64 `json:"batteryWh"`
	InitSocPct  float64 `json:"initSocPct"`
	ReservePct  float64 `json:"reservePct"`
	PayloadMaxW float64 `json:"payloadMaxW"`
}

type Thermal struct {
	EnvSunC     float64 `json:"envSunC"`
	EnvEclipseC float64 `json:"envEclipseC"`
	CPerW       float64 `json:"cPerW"`
	TauMin      float64 `json:"tauMin"`
	WarnC       float64 `json:"warnC"`
	MaxC        float64 `json:"maxC"`
	MarginC     float64 `json:"marginC"`
	InitC       float64 `json:"initC"`
}

// GuardC is the Mission-Ops thermal guardrail: warn minus margin.
func (t Thermal) GuardC() float64 { return t.WarnC - t.MarginC }

type Downlink struct {
	RateMbps  float64 `json:"rateMbps"`
	StorageMB float64 `json:"storageMB"`
}

// MBPerMin of net downlink throughput.
func (d Downlink) MBPerMin() float64 { return d.RateMbps * 60 / 8 }

type Satellite struct {
	ID         string            `json:"id"`
	Name       string            `json:"name"`
	Labels     map[string]string `json:"labels"`
	Orbit      Orbit             `json:"orbit"`
	TLE        [2]string         `json:"tle"`
	TLEAgeDays float64           `json:"tleAgeDays"`
	Power      Power             `json:"power"`
	Thermal    Thermal           `json:"thermal"`
	Downlink   Downlink          `json:"downlink"`
}

type Station struct {
	ID         string  `json:"id"`
	Name       string  `json:"name"`
	Code       string  `json:"code"`
	Lat        float64 `json:"lat"`
	Lon        float64 `json:"lon"`
	AltM       float64 `json:"altM"`
	MinElevDeg float64 `json:"minElevDeg"`
}

type Contact struct {
	ID         string  `json:"id"`
	SatID      string  `json:"satId"`
	StationID  string  `json:"stationId"`
	AOSMin     float64 `json:"aosMin"`
	LOSMin     float64 `json:"losMin"`
	MaxElevDeg float64 `json:"maxElevDeg"`
	Status     string  `json:"status"` // ok | missed
	CapacityMB float64 `json:"capacityMB"`
}

// AcquisitionOverheadMin is lost at the start of every contact.
const AcquisitionOverheadMin = 1.0

// Usable returns the downlink-usable window of a contact (conservative).
func (c Contact) Usable() (float64, float64) {
	return math.Ceil(c.AOSMin-1e-9) + AcquisitionOverheadMin, math.Floor(c.LOSMin + 1e-9)
}

// ---------- OrbitalJob (CRD-shaped) ----------

type Selector struct {
	MatchLabels map[string]string `json:"matchLabels" yaml:"matchLabels"`
}

type Artifact struct {
	BaseImage string `json:"baseImage,omitempty" yaml:"baseImage,omitempty"`
	DeltaURI  string `json:"deltaUri,omitempty" yaml:"deltaUri,omitempty"`
}

type Workload struct {
	RuntimeMinutes      int     `json:"runtimeMinutes" yaml:"runtimeMinutes"`
	Runs                int     `json:"runs" yaml:"runs"`
	EveryMinutes        int     `json:"everyMinutes" yaml:"everyMinutes"`
	ReleaseAfterMinutes int     `json:"releaseAfterMinutes" yaml:"releaseAfterMinutes"`
	Priority            int     `json:"priority" yaml:"priority"`
	PowerWatts          float64 `json:"powerWatts" yaml:"powerWatts"`
	OutputMB            float64 `json:"outputMB" yaml:"outputMB"`
	Checkpointable      bool    `json:"checkpointable" yaml:"checkpointable"`
}

type Constraints struct {
	SunlightOnly  bool    `json:"sunlightOnly" yaml:"sunlightOnly"`
	MaxBoardTempC float64 `json:"maxBoardTempC,omitempty" yaml:"maxBoardTempC,omitempty"`
	DutyCycle     string  `json:"dutyCycle,omitempty" yaml:"dutyCycle,omitempty"`
	MaxPowerWatts float64 `json:"maxPowerWatts,omitempty" yaml:"maxPowerWatts,omitempty"`
}

type Resilience struct {
	CheckpointIntervalSec int    `json:"checkpointIntervalSec,omitempty" yaml:"checkpointIntervalSec,omitempty"`
	OnUncorrectableECC    string `json:"onUncorrectableECC,omitempty" yaml:"onUncorrectableECC,omitempty"`
	MaxRetries            int    `json:"maxRetries,omitempty" yaml:"maxRetries,omitempty"`
}

type GroundArrival struct {
	TriggerK8sJob string `json:"triggerK8sJob,omitempty" yaml:"triggerK8sJob,omitempty"`
	Webhook       string `json:"webhook,omitempty" yaml:"webhook,omitempty"`
}

type DownlinkSpec struct {
	Priority        string        `json:"priority" yaml:"priority"`
	MaxAgeHours     float64       `json:"maxAgeHours" yaml:"maxAgeHours"`
	OnGroundArrival GroundArrival `json:"onGroundArrival" yaml:"onGroundArrival"`
}

type JobSpec struct {
	Selector    Selector     `json:"selector" yaml:"selector"`
	Artifact    Artifact     `json:"artifact" yaml:"artifact"`
	Workload    Workload     `json:"workload" yaml:"workload"`
	Constraints Constraints  `json:"constraints" yaml:"constraints"`
	Resilience  Resilience   `json:"resilience" yaml:"resilience"`
	Downlink    DownlinkSpec `json:"downlink" yaml:"downlink"`
}

type Job struct {
	Name       string  `json:"name"`
	State      string  `json:"state"` // active | pending
	ColorIndex int     `json:"colorIndex"`
	Spec       JobSpec `json:"spec"`
	YAML       string  `json:"yaml"`
	PlacedRuns int     `json:"placedRuns"`
	TotalRuns  int     `json:"totalRuns"`
}

var dutyRe = regexp.MustCompile(`^\s*(\d+)m\s*/\s*(\d+)m\s*$`)

// Duty returns (activeMin, windowMin). Continuous = (0,0).
func (s JobSpec) Duty() (int, int, error) {
	if s.Constraints.DutyCycle == "" {
		return 0, 0, nil
	}
	m := dutyRe.FindStringSubmatch(s.Constraints.DutyCycle)
	if m == nil {
		return 0, 0, fmt.Errorf("dutyCycle %q: want form \"4m/10m\"", s.Constraints.DutyCycle)
	}
	a, err1 := strconv.Atoi(m[1])
	w, err2 := strconv.Atoi(m[2])
	if err1 != nil || err2 != nil || w > HorizonMin {
		return 0, 0, fmt.Errorf("dutyCycle %q: window must be <= %d minutes", s.Constraints.DutyCycle, HorizonMin)
	}
	if a <= 0 || w <= 0 || a > w {
		return 0, 0, fmt.Errorf("dutyCycle %q: need 0 < active <= window", s.Constraints.DutyCycle)
	}
	if a == w {
		return 0, 0, nil
	}
	return a, w, nil
}

// TempLimit is the job's board-temperature limit (0 = none).
func (s JobSpec) TempLimit() float64 { return s.Constraints.MaxBoardTempC }

// Release of run i (minutes since epoch).
func (s JobSpec) Release(i int) int {
	every := s.Workload.EveryMinutes
	if every <= 0 && s.Workload.Runs > 0 {
		every = HorizonMin / s.Workload.Runs
	}
	return s.Workload.ReleaseAfterMinutes + i*every
}

// Validate applies defaults and checks the spec.
func (j *Job) Validate() error {
	w := &j.Spec.Workload
	if j.Name == "" {
		return fmt.Errorf("metadata.name is required")
	}
	if len(j.Spec.Selector.MatchLabels) == 0 {
		return fmt.Errorf("spec.selector.matchLabels is required")
	}
	if w.RuntimeMinutes <= 0 || w.RuntimeMinutes > 240 {
		return fmt.Errorf("spec.workload.runtimeMinutes must be 1–240")
	}
	if w.Runs <= 0 || w.Runs > 48 {
		return fmt.Errorf("spec.workload.runs must be 1–48")
	}
	if w.EveryMinutes < 0 || w.EveryMinutes > HorizonMin {
		return fmt.Errorf("spec.workload.everyMinutes must be 0–%d", HorizonMin)
	}
	if w.ReleaseAfterMinutes < 0 || w.ReleaseAfterMinutes > HorizonMin {
		return fmt.Errorf("spec.workload.releaseAfterMinutes must be 0–%d", HorizonMin)
	}
	if w.Priority < 0 || w.Priority > 1000 {
		return fmt.Errorf("spec.workload.priority must be 0–1000")
	}
	if w.PowerWatts <= 0 || w.PowerWatts > 1000 {
		return fmt.Errorf("spec.workload.powerWatts must be in (0, 1000]")
	}
	if c := j.Spec.Constraints.MaxPowerWatts; c > 0 && w.PowerWatts > c {
		return fmt.Errorf("spec.workload.powerWatts (%.0f W) exceeds constraints.maxPowerWatts (%.0f W)", w.PowerWatts, c)
	}
	if w.OutputMB < 0 || w.OutputMB > 1e6 {
		return fmt.Errorf("spec.workload.outputMB must be >= 0")
	}
	if j.Spec.Downlink.MaxAgeHours < 0 || j.Spec.Downlink.MaxAgeHours > 72 {
		return fmt.Errorf("spec.downlink.maxAgeHours must be 0–72")
	}
	if j.Spec.Downlink.MaxAgeHours == 0 {
		j.Spec.Downlink.MaxAgeHours = 6
	}
	if j.Spec.Downlink.Priority == "" {
		j.Spec.Downlink.Priority = "P1"
	}
	if _, _, err := j.Spec.Duty(); err != nil {
		return err
	}
	j.TotalRuns = w.Runs
	return nil
}

// Matches reports whether a satellite matches the job selector.
func (s JobSpec) Matches(sat Satellite) bool {
	for k, v := range s.Selector.MatchLabels {
		if sat.Labels[k] != v {
			return false
		}
	}
	return true
}

// ---------- Plans ----------

type TraceItem struct {
	Constraint string `json:"constraint"`
	OK         bool   `json:"ok"`
	Detail     string `json:"detail"`
}

type Run struct {
	ID             string       `json:"id"`
	JobName        string       `json:"jobName"`
	RunIndex       int          `json:"runIndex"`
	SatID          string       `json:"satId"`
	ColorIndex     int          `json:"colorIndex"`
	StartMin       float64      `json:"startMin"`
	EndMin         float64      `json:"endMin"`
	ActiveSegments [][2]float64 `json:"activeSegments"`
	PowerW         float64      `json:"powerW"`
	OutputMB       float64      `json:"outputMB"`
	DeadlineMin    float64      `json:"deadlineMin"`
	DeliveredMin   *float64     `json:"deliveredMin"`
	Late           bool         `json:"late"`
	Frozen         bool         `json:"frozen"`
	Trace          []TraceItem  `json:"trace"`
	// scheduling metadata (not part of API but useful to the checker)
	TempLimitC   float64 `json:"tempLimitC"`
	SunlightOnly bool    `json:"sunlightOnly"`
	DutyActive   int     `json:"dutyActive"`
	DutyWindow   int     `json:"dutyWindow"`
	ReleaseMin   float64 `json:"releaseMin"`
	Trigger      string  `json:"trigger,omitempty"`
	Priority     int     `json:"priority"`
}

type DownlinkAlloc struct {
	RunID     string  `json:"runId"`
	ContactID string  `json:"contactId"`
	SatID     string  `json:"satId"`
	StationID string  `json:"stationId"`
	StartMin  float64 `json:"startMin"`
	EndMin    float64 `json:"endMin"`
	MB        float64 `json:"mb"`
}

type Unplaced struct {
	JobName  string `json:"jobName"`
	RunIndex int    `json:"runIndex"`
	Reason   string `json:"reason"`
	Binding  string `json:"binding"`
}

type Series struct {
	SocPct   []float64 `json:"socPct"`
	TempC    []float64 `json:"tempC"`
	PayloadW []float64 `json:"payloadW"`
}

type Slot struct {
	Type     string  `json:"type"`
	StartMin float64 `json:"startMin"`
	EndMin   float64 `json:"endMin"`
	Ref      string  `json:"ref"`
}

type Manifest struct {
	SatID         string  `json:"satId"`
	Seq           int     `json:"seq"`
	ValidFromMin  float64 `json:"validFromMin"`
	ValidUntilMin float64 `json:"validUntilMin"`
	ModelVersion  string  `json:"modelVersion"`
	Slots         []Slot  `json:"slots"`
	SHA256        string  `json:"sha256"`
}

type Violation struct {
	SatID      string `json:"satId"`
	RunID      string `json:"runId,omitempty"`
	Constraint string `json:"constraint"`
	Detail     string `json:"detail"`
}

type Event struct {
	TMin  float64 `json:"tMin"`
	Type  string  `json:"type"`
	SatID string  `json:"satId,omitempty"`
	Text  string  `json:"text"`
}

type Stats struct {
	Placed    int   `json:"placed"`
	Unplaced  int   `json:"unplaced"`
	Late      int   `json:"late"`
	Delivered int   `json:"delivered"`
	ComputeMs int64 `json:"computeMs"`
}

type Plan struct {
	Seq           int                 `json:"seq"`
	State         string              `json:"state"`
	CreatedAtMin  float64             `json:"createdAtMin"`
	ApprovedAtMin *float64            `json:"approvedAtMin"`
	UplinkMin     map[string]float64  `json:"uplinkMin"`
	KeyID         string              `json:"keyId"`
	SHA256        string              `json:"sha256"`
	Signature     *string             `json:"signature"`
	Runs          []Run               `json:"runs"`
	Downlinks     []DownlinkAlloc     `json:"downlinks"`
	Unplaced      []Unplaced          `json:"unplaced"`
	Series        map[string]Series   `json:"series"`
	Manifests     map[string]Manifest `json:"manifests"`
	Violations    []Violation         `json:"violations"`
	Events        []Event             `json:"events"`
	Stats         Stats               `json:"stats"`
}
