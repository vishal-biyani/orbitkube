// Package orbit wraps SGP4 propagation and adds the geometry needed for
// scheduling: sun vector, cylindrical-shadow eclipse test, beta angle,
// sub-satellite point and topocentric look angles for ground stations.
package orbit

import (
	"fmt"
	"math"
	"time"

	sgp4 "github.com/joshuaferrara/go-satellite"
)

const (
	EarthRadiusKm = 6378.137
	muKm3s2       = 398600.4418
	deg           = math.Pi / 180
)

// Elements are mean orbital elements used to synthesize a TLE.
type Elements struct {
	CatNr       int
	Epoch       time.Time
	IncDeg      float64
	RAANDeg     float64
	Ecc         float64
	ArgPDeg     float64
	MeanAnomDeg float64
	AltKm       float64 // circular-orbit altitude used to derive mean motion
	BStar       float64
}

// MeanMotionRevPerDay for a circular orbit at altitude altKm.
func MeanMotionRevPerDay(altKm float64) float64 {
	a := EarthRadiusKm + altKm
	n := math.Sqrt(muKm3s2 / (a * a * a)) // rad/s
	return n * 86400 / (2 * math.Pi)
}

func tleChecksum(line string) int {
	sum := 0
	for _, c := range line {
		switch {
		case c >= '0' && c <= '9':
			sum += int(c - '0')
		case c == '-':
			sum++
		}
	}
	return sum % 10
}

func formatBStar(b float64) string {
	if b == 0 {
		return " 00000-0"
	}
	sign := " "
	if b < 0 {
		sign = "-"
		b = -b
	}
	exp := int(math.Floor(math.Log10(b))) + 1
	mant := b / math.Pow(10, float64(exp))
	m := int(math.Round(mant * 1e5))
	if m >= 100000 {
		m /= 10
		exp++
	}
	es := "-"
	if exp >= 0 {
		es = "+"
	}
	return fmt.Sprintf("%s%05d%s%d", sign, m, es, int(math.Abs(float64(exp))))
}

// MakeTLE renders elements as a valid two-line element set (with checksums).
func MakeTLE(e Elements) (string, string) {
	t := e.Epoch.UTC()
	yy := t.Year() % 100
	start := time.Date(t.Year(), 1, 1, 0, 0, 0, 0, time.UTC)
	doy := t.Sub(start).Hours()/24 + 1
	l1 := fmt.Sprintf("1 %05dU 26%03dA   %02d%012.8f  .00000000  00000-0 %s 0  999",
		e.CatNr, e.CatNr%1000, yy, doy, formatBStar(e.BStar))
	l1 += fmt.Sprint(tleChecksum(l1))
	ecc := int(math.Round(e.Ecc * 1e7))
	l2 := fmt.Sprintf("2 %05d %8.4f %8.4f %07d %8.4f %8.4f %11.8f%5d",
		e.CatNr, e.IncDeg, norm360(e.RAANDeg), ecc, norm360(e.ArgPDeg), norm360(e.MeanAnomDeg),
		MeanMotionRevPerDay(e.AltKm), 1)
	l2 += fmt.Sprint(tleChecksum(l2))
	return l1, l2
}

func norm360(d float64) float64 {
	d = math.Mod(d, 360)
	if d < 0 {
		d += 360
	}
	return d
}

type Vec struct{ X, Y, Z float64 }

func (a Vec) Dot(b Vec) float64   { return a.X*b.X + a.Y*b.Y + a.Z*b.Z }
func (a Vec) Norm() float64       { return math.Sqrt(a.Dot(a)) }
func (a Vec) Scale(s float64) Vec { return Vec{a.X * s, a.Y * s, a.Z * s} }
func (a Vec) Sub(b Vec) Vec       { return Vec{a.X - b.X, a.Y - b.Y, a.Z - b.Z} }
func (a Vec) Cross(b Vec) Vec {
	return Vec{a.Y*b.Z - a.Z*b.Y, a.Z*b.X - a.X*b.Z, a.X*b.Y - a.Y*b.X}
}
func (a Vec) Unit() Vec { return a.Scale(1 / a.Norm()) }

// Propagator propagates one satellite.
type Propagator struct {
	sat sgp4.Satellite
}

func NewPropagator(l1, l2 string) *Propagator {
	return &Propagator{sat: sgp4.TLEToSat(l1, l2, sgp4.GravityWGS72)}
}

// State returns TEME position (km) and velocity (km/s) at whole-second time t.
func (p *Propagator) State(t time.Time) (Vec, Vec) {
	t = t.UTC()
	r, v := sgp4.Propagate(p.sat, t.Year(), int(t.Month()), t.Day(), t.Hour(), t.Minute(), t.Second())
	return Vec{r.X, r.Y, r.Z}, Vec{v.X, v.Y, v.Z}
}

func julian(t time.Time) float64 {
	t = t.UTC()
	return sgp4.JDay(t.Year(), int(t.Month()), t.Day(), t.Hour(), t.Minute(), t.Second())
}

func gmst(t time.Time) float64 {
	t = t.UTC()
	return sgp4.GSTimeFromDate(t.Year(), int(t.Month()), t.Day(), t.Hour(), t.Minute(), t.Second())
}

// SunDir returns the unit sun vector in an Earth-centred inertial frame
// (low-precision Astronomical Almanac formula, ~0.01° accuracy; adequate for
// eclipse timing to a few seconds).
func SunDir(t time.Time) Vec {
	n := julian(t) - 2451545.0
	L := norm360(280.460+0.9856474*n) * deg
	g := norm360(357.528+0.9856003*n) * deg
	lambda := L + (1.915*math.Sin(g)+0.020*math.Sin(2*g))*deg
	eps := (23.439 - 0.0000004*n) * deg
	return Vec{math.Cos(lambda), math.Cos(eps) * math.Sin(lambda), math.Sin(eps) * math.Sin(lambda)}
}

// Sunlit uses a cylindrical Earth-shadow model.
func Sunlit(r Vec, sun Vec) bool {
	s := r.Dot(sun)
	if s >= 0 {
		return true
	}
	perp := r.Sub(sun.Scale(s)).Norm()
	return perp > EarthRadiusKm
}

// BetaDeg: angle between the orbit plane and the sun vector.
func BetaDeg(r, v, sun Vec) float64 {
	h := r.Cross(v).Unit()
	return math.Asin(h.Dot(sun)) / deg
}

// SubPoint returns geodetic lat, lon (deg) and altitude (km).
func SubPoint(r Vec, t time.Time) (lat, lon, alt float64) {
	a, _, ll := sgp4.ECIToLLA(sgp4.Vector3{X: r.X, Y: r.Y, Z: r.Z}, gmst(t))
	lat = ll.Latitude / deg
	lon = math.Mod(ll.Longitude/deg, 360)
	if lon > 180 {
		lon -= 360
	} else if lon < -180 {
		lon += 360
	}
	return lat, lon, a
}

// ElevationDeg of satellite at TEME position r seen from a ground site.
// The observer is placed on the WGS-84 ellipsoid (geodetic lat/lon/alt) and
// elevation is measured from the local geodetic horizon.
func ElevationDeg(r Vec, t time.Time, latDeg, lonDeg, altKm float64) float64 {
	e := sgp4.ECIToECEF(sgp4.Vector3{X: r.X, Y: r.Y, Z: r.Z}, gmst(t))
	sat := Vec{e.X, e.Y, e.Z}
	obs := StationECEF(latDeg, lonDeg, altKm)
	d := sat.Sub(obs)
	lat, lon := latDeg*deg, lonDeg*deg
	up := Vec{math.Cos(lat) * math.Cos(lon), math.Cos(lat) * math.Sin(lon), math.Sin(lat)}
	return math.Asin(d.Dot(up)/d.Norm()) / deg
}

// StationECEF converts geodetic coordinates to WGS-84 ECEF (km).
func StationECEF(latDeg, lonDeg, altKm float64) Vec {
	const a, f = 6378.137, 1 / 298.257223563
	e2 := f * (2 - f)
	lat, lon := latDeg*deg, lonDeg*deg
	n := a / math.Sqrt(1-e2*math.Sin(lat)*math.Sin(lat))
	return Vec{(n + altKm) * math.Cos(lat) * math.Cos(lon), (n + altKm) * math.Cos(lat) * math.Sin(lon), (n*(1-e2) + altKm) * math.Sin(lat)}
}
