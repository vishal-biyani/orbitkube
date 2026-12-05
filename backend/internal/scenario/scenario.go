// Package scenario provides the seeded demo constellation, ground stations,
// jobs and composer templates at a fixed reference epoch (deterministic).
package scenario

import (
	"fmt"
	"math"
	"strings"
	"time"

	"gopkg.in/yaml.v3"

	"orbitkube/internal/model"
	"orbitkube/internal/orbit"
)

var Epoch = time.Date(2026, 12, 5, 0, 0, 0, 0, time.UTC)

type satDef struct {
	id, name, orbitTag string
	labels             map[string]string
	inc, alt           float64
	ltan               float64 // local time of ascending node (h); <0 → use raan
	raan, ma           float64
	solar, battery     float64
	payloadMax         float64
	rate               float64
}

func Satellites() []model.Satellite {
	sun := orbit.SunDir(Epoch)
	sunRA := math.Atan2(sun.Y, sun.X) * 180 / math.Pi
	defs := []satDef{
		{"eo-1", "EO-1", "SSO 10:30", map[string]string{"sensor": "optical", "payload.arch": "arm64-jetson"}, 97.5, 530, 10.5, 0, 0, 110, 280, 40, 50},
		{"eo-2", "EO-2", "SSO 10:30", map[string]string{"sensor": "optical", "payload.arch": "arm64-jetson"}, 97.5, 530, 10.5, 0, 120, 110, 280, 40, 50},
		{"eo-3", "EO-3", "SSO 10:30", map[string]string{"sensor": "optical", "payload.arch": "arm64-jetson"}, 97.5, 530, 10.5, 0, 240, 110, 280, 40, 50},
		{"sar-1", "SAR-1", "SSO 18:00 dawn-dusk", map[string]string{"sensor": "sar", "payload.arch": "arm64-jetson"}, 97.6, 560, 18, 0, 0, 140, 320, 45, 80},
		{"sar-2", "SAR-2", "SSO 18:00 dawn-dusk", map[string]string{"sensor": "sar", "payload.arch": "arm64-jetson"}, 97.6, 560, 18, 0, 180, 140, 320, 45, 80},
		{"rf-1", "RF-1", "53° inclined", map[string]string{"sensor": "rf", "payload.arch": "x86-64"}, 53, 550, -1, 40, 0, 100, 240, 40, 30},
		{"rf-2", "RF-2", "53° inclined", map[string]string{"sensor": "rf", "payload.arch": "x86-64"}, 53, 550, -1, 160, 90, 100, 240, 40, 30},
		{"hyp-1", "HYP-1", "SSO 13:30", map[string]string{"sensor": "hyperspectral", "payload.arch": "zynq"}, 97.4, 500, 13.5, 0, 60, 120, 260, 35, 60},
		{"edge-1", "EDGE-1", "SSO 09:30", map[string]string{"sensor": "optical", "payload.arch": "arm64-jetson", "class": "cubesat"}, 97.4, 510, 9.5, 0, 300, 70, 150, 30, 25},
		{"edge-2", "EDGE-2", "45° inclined", map[string]string{"sensor": "optical", "payload.arch": "arm64-jetson", "class": "cubesat"}, 45, 500, -1, 280, 200, 70, 150, 30, 25},
	}
	var out []model.Satellite
	for i, d := range defs {
		raan := d.raan
		if d.ltan >= 0 {
			raan = sunRA + (d.ltan-12)*15
		}
		l1, l2 := orbit.MakeTLE(orbit.Elements{CatNr: 99001 + i, Epoch: Epoch, IncDeg: d.inc, RAANDeg: raan,
			Ecc: 0.0001, ArgPDeg: 90, MeanAnomDeg: d.ma, AltKm: d.alt, BStar: 2.5e-4})
		labels := map[string]string{"orbit": d.orbitTag}
		for k, v := range d.labels {
			labels[k] = v
		}
		bus := 45.0
		if strings.HasPrefix(d.id, "edge") {
			bus = 28
		}
		out = append(out, model.Satellite{
			ID: d.id, Name: d.name, Labels: labels,
			Orbit:    model.Orbit{AltKm: d.alt, IncDeg: d.inc},
			TLE:      [2]string{l1, l2},
			Power:    model.Power{SolarW: d.solar, BusW: bus, BatteryWh: d.battery, InitSocPct: 80, ReservePct: 30, PayloadMaxW: d.payloadMax},
			Thermal:  model.Thermal{EnvSunC: 28, EnvEclipseC: 5, CPerW: 1.6, TauMin: 25, WarnC: 70, MaxC: 85, MarginC: 3, InitC: 20},
			Downlink: model.Downlink{RateMbps: d.rate, StorageMB: 32000},
		})
	}
	return out
}

func Stations() []model.Station {
	return []model.Station{
		{ID: "sval", Name: "Svalbard", Code: "SVAL", Lat: 78.23, Lon: 15.39, AltM: 500, MinElevDeg: 10},
		{ID: "trol", Name: "Troll", Code: "TROL", Lat: -72.01, Lon: 2.53, AltM: 1270, MinElevDeg: 10},
		{ID: "fair", Name: "Fairbanks", Code: "FAIR", Lat: 64.86, Lon: -147.85, AltM: 200, MinElevDeg: 10},
		{ID: "punt", Name: "Punta Arenas", Code: "PUNT", Lat: -52.94, Lon: -70.85, AltM: 30, MinElevDeg: 10},
		{ID: "hart", Name: "Hartebeesthoek", Code: "HART", Lat: -25.89, Lon: 27.69, AltM: 1500, MinElevDeg: 10},
		{ID: "ohio", Name: "Ohio", Code: "OHIO", Lat: 40.0, Lon: -83.0, AltM: 300, MinElevDeg: 10},
	}
}

type Template struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	YAML        string `json:"yaml"`
}

func Templates() []Template {
	return []Template{
		{"sar-vessel-detect-v4", "SAR vessel detection, duty-cycled, sunlit only (from Product.md)", sarYAML},
		{"cloud-mask-optical", "Lightweight cloud masking on optical sats before downlink", cloudYAML},
		{"rf-geolocation", "RF emitter geolocation, runs in eclipse too, tight thermal cap", rfYAML},
		{"methane-plume-hyp", "Hyperspectral methane plume detection, large outputs", methaneYAML},
		{"onboard-llm-summarize", "Heavy 38 W onboard LLM — rejected on thermal; uncomment the duty cycle to fit", llmYAML},
	}
}

// SeedJobs are active at session start.
func SeedJobs() []model.Job {
	var out []model.Job
	for i, t := range Templates()[:4] {
		j, err := ParseJob(t.YAML)
		if err != nil {
			panic(err)
		}
		j.State = "active"
		j.ColorIndex = i
		out = append(out, j)
	}
	return out
}

type jobDoc struct {
	APIVersion string `yaml:"apiVersion"`
	Kind       string `yaml:"kind"`
	Metadata   struct {
		Name string `yaml:"name"`
	} `yaml:"metadata"`
	Spec model.JobSpec `yaml:"spec"`
}

// ParseJob parses and validates OrbitalJob YAML.
func ParseJob(src string) (model.Job, error) {
	var d jobDoc
	dec := yaml.NewDecoder(strings.NewReader(src))
	dec.KnownFields(true)
	if err := dec.Decode(&d); err != nil {
		return model.Job{}, fmt.Errorf("invalid YAML: %v", err)
	}
	if d.APIVersion != "orbitkube.io/v1alpha1" {
		return model.Job{}, fmt.Errorf("apiVersion must be orbitkube.io/v1alpha1")
	}
	if d.Kind != "OrbitalJob" {
		return model.Job{}, fmt.Errorf("kind must be OrbitalJob")
	}
	j := model.Job{Name: d.Metadata.Name, Spec: d.Spec, YAML: src, State: "pending"}
	if err := j.Validate(); err != nil {
		return model.Job{}, err
	}
	return j, nil
}

const sarYAML = `apiVersion: orbitkube.io/v1alpha1
kind: OrbitalJob
metadata:
  name: sar-vessel-detect-v4
spec:
  selector:
    matchLabels:
      payload.arch: arm64-jetson
      sensor: sar
  artifact:
    baseImage: preinstalled/sar-runtime:1.2
    deltaUri: s3://models/vessel-v4.2.zst
  workload:
    runtimeMinutes: 12
    runs: 8
    everyMinutes: 170
    priority: 80
    powerWatts: 25
    outputMB: 1200
    checkpointable: true
  constraints:
    sunlightOnly: true
    maxBoardTempC: 72
    dutyCycle: "4m/10m"
    maxPowerWatts: 25
  resilience:
    checkpointIntervalSec: 60
    onUncorrectableECC: RollbackAndRetry
    maxRetries: 3
  downlink:
    priority: P1
    maxAgeHours: 1.5
    onGroundArrival:
      triggerK8sJob: ground-gpu-fusion-pipeline
`

const cloudYAML = `apiVersion: orbitkube.io/v1alpha1
kind: OrbitalJob
metadata:
  name: cloud-mask-optical
spec:
  selector:
    matchLabels:
      sensor: optical
  artifact:
    baseImage: preinstalled/eo-runtime:2.0
    deltaUri: s3://models/cloudmask-1.3.wasm
  workload:
    runtimeMinutes: 6
    runs: 12
    everyMinutes: 110
    priority: 60
    powerWatts: 15
    outputMB: 400
  constraints:
    sunlightOnly: true
    maxBoardTempC: 70
  downlink:
    priority: P1
    maxAgeHours: 3
    onGroundArrival:
      triggerK8sJob: tile-ingest
`

const rfYAML = `apiVersion: orbitkube.io/v1alpha1
kind: OrbitalJob
metadata:
  name: rf-geolocation
spec:
  selector:
    matchLabels:
      sensor: rf
  artifact:
    baseImage: preinstalled/rf-runtime:0.9
  workload:
    runtimeMinutes: 20
    runs: 6
    everyMinutes: 230
    priority: 70
    powerWatts: 30
    outputMB: 200
  constraints:
    sunlightOnly: false
    maxBoardTempC: 65
  downlink:
    priority: P0
    maxAgeHours: 2
    onGroundArrival:
      triggerK8sJob: emitter-alerts
`

const methaneYAML = `apiVersion: orbitkube.io/v1alpha1
kind: OrbitalJob
metadata:
  name: methane-plume-hyp
spec:
  selector:
    matchLabels:
      sensor: hyperspectral
  artifact:
    baseImage: preinstalled/hyp-runtime:1.0
    deltaUri: s3://models/ch4-unet-0.7.zst
  workload:
    runtimeMinutes: 15
    runs: 4
    everyMinutes: 330
    priority: 50
    powerWatts: 20
    outputMB: 2500
  constraints:
    sunlightOnly: true
  downlink:
    priority: P2
    maxAgeHours: 8
    onGroundArrival:
      triggerK8sJob: ground-gpu-fusion-pipeline
`

const llmYAML = `apiVersion: orbitkube.io/v1alpha1
kind: OrbitalJob
metadata:
  name: onboard-llm-summarize
spec:
  selector:
    matchLabels:
      payload.arch: arm64-jetson
      sensor: optical
  artifact:
    baseImage: preinstalled/llm-runtime:0.3
    deltaUri: s3://models/tiny-llm-q4.zst
  workload:
    runtimeMinutes: 40
    runs: 3
    everyMinutes: 400
    priority: 40
    powerWatts: 38
    outputMB: 50
  constraints:
    sunlightOnly: true
    maxBoardTempC: 70
    # dutyCycle: "10m/15m"   # uncomment to make it thermally feasible
  downlink:
    priority: P2
    maxAgeHours: 8
    onGroundArrival:
      webhook: https://ground.example/llm-digest
`
