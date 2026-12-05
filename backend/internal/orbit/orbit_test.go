package orbit

import (
	"math"
	"testing"
	"time"
)

// Vallado et al. "Revisiting Spacetrack Report #3" reference case 00005,
// tsince = 360 min. go-satellite truncates the TLE epoch to whole seconds, so
// we propagate exactly 360 min after the truncated epoch (2000-06-27 18:50:19).
func TestSGP4ReferenceVector(t *testing.T) {
	l1 := "1 00005U 58002B   00179.78495062  .00000023  00000-0  28098-4 0  4753"
	l2 := "2 00005  34.2682 348.7242 1859667 331.7664  19.3264 10.82419157413667"
	p := NewPropagator(l1, l2)
	epoch := time.Date(2000, 6, 27, 18, 50, 19, 0, time.UTC)
	r, _ := p.State(epoch.Add(360 * time.Minute))
	want := Vec{-7154.03120202, -3783.17682504, -3536.19412294}
	if d := r.Sub(want).Norm(); d > 1.0 {
		t.Fatalf("position error %.3f km > 1 km (got %+v)", d, r)
	}
}

func TestMakeTLERoundTrip(t *testing.T) {
	ep := time.Date(2026, 12, 5, 0, 0, 0, 0, time.UTC)
	l1, l2 := MakeTLE(Elements{CatNr: 99001, Epoch: ep, IncDeg: 53, RAANDeg: 10, AltKm: 500, BStar: 1e-4})
	if len(l1) != 69 || len(l2) != 69 {
		t.Fatalf("bad TLE lengths %d %d\n%s\n%s", len(l1), len(l2), l1, l2)
	}
	p := NewPropagator(l1, l2)
	r, _ := p.State(ep)
	alt := r.Norm() - EarthRadiusKm
	if math.Abs(alt-500) > 25 {
		t.Fatalf("altitude %.1f km, want ~500", alt)
	}
}

func orbitPeriodMin(altKm float64) float64 { return 1440 / MeanMotionRevPerDay(altKm) }

func TestPeriod(t *testing.T) {
	if p := orbitPeriodMin(500); p < 94 || p > 95 {
		t.Fatalf("500 km period %.2f min", p)
	}
}

// eclipseFraction samples one day at 10 s steps.
func eclipseFraction(e Elements) (float64, float64) {
	l1, l2 := MakeTLE(e)
	p := NewPropagator(l1, l2)
	ecl, n := 0, 0
	var beta float64
	for s := 0; s < 86400; s += 10 {
		tm := e.Epoch.Add(time.Duration(s) * time.Second)
		r, v := p.State(tm)
		sun := SunDir(tm)
		if s == 0 {
			beta = BetaDeg(r, v, sun)
		}
		if !Sunlit(r, sun) {
			ecl++
		}
		n++
	}
	return float64(ecl) / float64(n), beta
}

func TestEclipseLowBeta(t *testing.T) {
	ep := time.Date(2026, 12, 5, 0, 0, 0, 0, time.UTC)
	sun := SunDir(ep)
	sunRA := math.Atan2(sun.Y, sun.X) / deg
	// Equatorial orbit-plane containing the sun direction → β≈|dec| (~22°, Dec).
	// Use node at sun RA with inc chosen so the sun lies near the plane: inclined
	// orbit with RAAN = sunRA - 90 makes the plane contain the sun's projection.
	f, beta := eclipseFraction(Elements{CatNr: 1, Epoch: ep, IncDeg: 23.4, RAANDeg: sunRA, AltKm: 500})
	if math.Abs(beta) > 10 {
		t.Logf("beta %.1f", beta)
	}
	if f < 0.30 || f > 0.41 {
		t.Fatalf("low-beta (β=%.1f°) eclipse fraction %.3f, want 0.30–0.41", beta, f)
	}
}

func TestEclipseHighBetaDawnDusk(t *testing.T) {
	ep := time.Date(2026, 6, 21, 0, 0, 0, 0, time.UTC) // northern summer: dawn-dusk SSO eclipse-free
	sun := SunDir(ep)
	sunRA := math.Atan2(sun.Y, sun.X) / deg
	f, beta := eclipseFraction(Elements{CatNr: 2, Epoch: ep, IncDeg: 97.6, RAANDeg: sunRA - 90, AltKm: 560})
	if f > 0.02 {
		t.Fatalf("dawn-dusk (β=%.1f°) eclipse fraction %.3f, want ≈0", beta, f)
	}
}
