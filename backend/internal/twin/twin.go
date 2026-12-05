// Package twin is the simplified spacecraft energy & board-thermal model.
//
// Energy: battery Wh integrated per minute. Solar generation only while
// sunlit (fraction of the bin), minus bus load and payload load; charge
// efficiency applied on charge, battery clipped at capacity.
//
// Thermal: first-order RC board model
//
//	T[m+1] = T[m] + (Tenv(sunlit) + cPerW·P[m] − T[m])·(1 − e^(−1/τ))
//
// Both are labeled "predicted" in the UI; parameters come from the
// SatelliteNode spec and are calibrated from telemetry in Phase 2.
package twin

import (
	"math"

	"orbitkube/internal/model"
)

const ChargeEff = 0.92

// Step advances SoC (Wh) and temperature by one minute.
func Step(sat model.Satellite, socWh, tempC, sunFrac, payloadW float64) (float64, float64) {
	p := sat.Power
	net := sunFrac*p.SolarW - p.BusW - payloadW
	if net > 0 {
		net *= ChargeEff
	}
	socWh = math.Min(p.BatteryWh, math.Max(0, socWh+net/60))
	th := sat.Thermal
	env := th.EnvEclipseC + sunFrac*(th.EnvSunC-th.EnvEclipseC)
	k := 1 - math.Exp(-1/th.TauMin)
	tempC += (env + th.CPerW*payloadW - tempC) * k
	return socWh, tempC
}

// SunFrac returns the sunlit fraction of bin m from endpoint samples.
func SunFrac(sunAt []bool, m int) float64 {
	f := 0.0
	if sunAt[m] {
		f += 0.5
	}
	if sunAt[m+1] {
		f += 0.5
	}
	return f
}

// Simulate the whole horizon. Returns SoC (Wh) and temperature at each
// minute boundary 0..H.
func Simulate(sat model.Satellite, sunAt []bool, payloadW []float64) (soc, temp []float64) {
	H := len(payloadW)
	soc = make([]float64, H+1)
	temp = make([]float64, H+1)
	soc[0] = sat.Power.BatteryWh * sat.Power.InitSocPct / 100
	temp[0] = sat.Thermal.InitC
	SimulateFrom(sat, sunAt, payloadW, soc, temp, 0)
	return
}

// SimulateFrom recomputes soc/temp in place from minute `from` onward.
func SimulateFrom(sat model.Satellite, sunAt []bool, payloadW, soc, temp []float64, from int) {
	for m := from; m < len(payloadW); m++ {
		soc[m+1], temp[m+1] = Step(sat, soc[m], temp[m], SunFrac(sunAt, m), payloadW[m])
	}
}
