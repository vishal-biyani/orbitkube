package orbit

import (
	"fmt"
	"math"
	"sort"
	"time"

	"orbitkube/internal/model"
)

// SatEphem is the per-satellite 24h ephemeris at 1-minute samples (0..H).
type SatEphem struct {
	Track     [][3]float64 // lat, lon, altKm
	SunAt     []bool       // sunlit at sample minute m
	Eclipses  [][2]float64 // refined eclipse intervals [start,end) in minutes
	BetaDeg   float64
	PeriodMin float64
}

// SunlitBin reports whether bin [m, m+1) is fully sunlit (conservative).
func (e *SatEphem) SunlitBin(m int) bool { return e.SunAt[m] && e.SunAt[m+1] }

// Ephemeris for a whole scenario.
type Ephemeris struct {
	Epoch    time.Time
	Sats     map[string]*SatEphem
	Contacts []model.Contact
}

func at(epoch time.Time, min float64) time.Time {
	return epoch.Add(time.Duration(math.Round(min*60)) * time.Second)
}

// bisect finds the crossing time (minutes, 1 s precision) between a and b
// where f changes from f(a) to !f(a).
func bisect(a, b float64, f func(float64) bool) float64 {
	fa := f(a)
	for b-a > 1.0/60 {
		m := (a + b) / 2
		if f(m) == fa {
			a = m
		} else {
			b = m
		}
	}
	return math.Round(((a+b)/2)*600) / 600
}

// Compute propagates every satellite over the horizon and derives eclipses,
// ground tracks and station contacts (with single-antenna contention).
func Compute(epoch time.Time, sats []model.Satellite, stations []model.Station) *Ephemeris {
	H := model.HorizonMin
	eph := &Ephemeris{Epoch: epoch, Sats: map[string]*SatEphem{}}
	var contacts []model.Contact
	for si := range sats {
		s := &sats[si]
		p := NewPropagator(s.TLE[0], s.TLE[1])
		se := &SatEphem{Track: make([][3]float64, H+1), SunAt: make([]bool, H+1)}
		elev := make([][]float64, len(stations))
		for k := range stations {
			elev[k] = make([]float64, H+1)
		}
		var r0, v0 Vec
		for m := 0; m <= H; m++ {
			t := at(epoch, float64(m))
			r, v := p.State(t)
			if m == 0 {
				r0, v0 = r, v
			}
			lat, lon, alt := SubPoint(r, t)
			se.Track[m] = [3]float64{round(lat, 3), round(lon, 3), round(alt, 1)}
			se.SunAt[m] = Sunlit(r, SunDir(t))
			for k, st := range stations {
				elev[k][m] = ElevationDeg(r, t, st.Lat, st.Lon, st.AltM/1000)
			}
		}
		se.BetaDeg = round(BetaDeg(r0, v0, SunDir(epoch)), 1)
		se.PeriodMin = round(2*math.Pi*math.Sqrt(math.Pow(r0.Norm(), 3)/muKm3s2)/60, 1)
		sunAtF := func(min float64) bool { t := at(epoch, min); r, _ := p.State(t); return Sunlit(r, SunDir(t)) }
		// eclipse intervals
		ecl := 0
		inE := !se.SunAt[0]
		start := 0.0
		for m := 1; m <= H; m++ {
			if !se.SunAt[m] {
				ecl++
			}
			if se.SunAt[m] == se.SunAt[m-1] {
				continue
			}
			x := bisect(float64(m-1), float64(m), sunAtF)
			if !se.SunAt[m] { // entering eclipse
				start, inE = x, true
			} else if inE {
				se.Eclipses = append(se.Eclipses, [2]float64{start, x})
				inE = false
			}
		}
		if inE {
			se.Eclipses = append(se.Eclipses, [2]float64{start, float64(H)})
		}
		if se.Eclipses == nil {
			se.Eclipses = [][2]float64{}
		}
		s.Orbit.BetaDeg = se.BetaDeg
		s.Orbit.PeriodMin = se.PeriodMin
		s.Orbit.EclipsePct = round(100*float64(ecl)/float64(H), 1)
		eph.Sats[s.ID] = se

		// contacts
		for k, st := range stations {
			mask := st.MinElevDeg
			elF := func(min float64) bool {
				t := at(epoch, min)
				r, _ := p.State(t)
				return ElevationDeg(r, t, st.Lat, st.Lon, st.AltM/1000) >= mask
			}
			in := elev[k][0] >= mask
			aos, maxEl := 0.0, elev[k][0]
			for m := 1; m <= H; m++ {
				e := elev[k][m]
				now := e >= mask
				if now && in {
					maxEl = math.Max(maxEl, e)
				}
				if now == in {
					continue
				}
				x := bisect(float64(m-1), float64(m), elF)
				if now {
					aos, maxEl, in = x, e, true
				} else {
					contacts = append(contacts, model.Contact{SatID: s.ID, StationID: st.ID, AOSMin: aos, LOSMin: x, MaxElevDeg: round(maxEl, 1)})
					in = false
				}
			}
			if in {
				contacts = append(contacts, model.Contact{SatID: s.ID, StationID: st.ID, AOSMin: aos, LOSMin: float64(H), MaxElevDeg: round(maxEl, 1)})
			}
		}
	}
	// Single antenna per station: first-come by AOS (tie: sat id), trim overlaps.
	sort.Slice(contacts, func(i, j int) bool {
		if contacts[i].AOSMin != contacts[j].AOSMin {
			return contacts[i].AOSMin < contacts[j].AOSMin
		}
		return contacts[i].SatID < contacts[j].SatID
	})
	busy := map[string]float64{}
	rate := map[string]float64{}
	for _, s := range sats {
		rate[s.ID] = s.Downlink.MBPerMin()
	}
	n := 0
	for _, c := range contacts {
		if b, ok := busy[c.StationID]; ok && c.AOSMin < b {
			c.AOSMin = b
		}
		if c.LOSMin-c.AOSMin < 3 {
			continue
		}
		busy[c.StationID] = c.LOSMin
		n++
		c.ID = fmt.Sprintf("c-%04d", n)
		c.Status = "ok"
		c.CapacityMB = math.Floor(math.Max(0, c.LOSMin-c.AOSMin-model.AcquisitionOverheadMin) * rate[c.SatID])
		eph.Contacts = append(eph.Contacts, c)
	}
	return eph
}

func round(x float64, d int) float64 {
	p := math.Pow(10, float64(d))
	return math.Round(x*p) / p
}
