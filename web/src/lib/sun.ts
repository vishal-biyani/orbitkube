// Low-precision solar position (Astronomical Almanac approximation, ~0.01° accuracy),
// returning the sub-solar point for a UTC date.
const rad = Math.PI / 180;

export function subsolarPoint(date: Date): { lat: number; lng: number } {
  const jd = date.getTime() / 86400000 + 2440587.5;
  const n = jd - 2451545.0;
  const L = (280.46 + 0.9856474 * n) % 360;
  const g = ((357.528 + 0.9856003 * n) % 360) * rad;
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad;
  const eps = (23.439 - 0.0000004 * n) * rad;
  const decl = Math.asin(Math.sin(eps) * Math.sin(lambda));
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda));
  const gmst = (280.46061837 + 360.98564736629 * n) % 360;
  let lng = ra / rad - gmst;
  lng = ((((lng + 180) % 360) + 360) % 360) - 180;
  return { lat: decl / rad, lng };
}
