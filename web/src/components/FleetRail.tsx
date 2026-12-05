import { useNow } from '../state/clock';
import { useStore } from '../state/store';
import { satStatus, type SatStatus } from '../lib/status';
import type { Satellite } from '../api';
import { Antenna, AntennaOff, Eclipse, Sun } from './icons';

export function statusColor(s: SatStatus): string {
  if (s.connectivity === 'ContactMissed') return 'var(--red)';
  if (s.connectivity === 'InContact') return 'var(--cyan)';
  return 'var(--green)';
}

export function orbitLabel(sat: Satellite): string {
  const o = sat.labels?.orbit;
  if (o) return o;
  return `${Math.round(sat.orbit.altKm)} km · ${sat.orbit.incDeg.toFixed(1)}°`;
}

function socColor(soc: number, reserve: number) {
  if (soc < reserve + 5) return 'var(--red)';
  if (soc < reserve + 15) return 'var(--amber)';
  return 'var(--green)';
}

export function FleetRail() {
  const st = useStore((s) => s.state)!;
  const selected = useStore((s) => s.selectedSat);
  const select = useStore((s) => s.selectSat);
  const setTab = useStore((s) => s.setTab);
  const now = useNow(4);

  return (
    <aside className="rail">
      <div className="panel-h">
        <span>Fleet</span>
        <span className="mono" style={{ letterSpacing: 0 }}>
          {st.satellites.length} sats · {st.stations.length} GS
        </span>
      </div>
      <div className="rail-list">
        {st.satellites.map((sat) => {
          const s = satStatus(st, sat.id, now);
          const soc = s.socPct ?? 0;
          const reserve = sat.power.reservePct;
          const tempWarn = s.tempC !== null && s.tempC >= sat.thermal.warnC - sat.thermal.marginC - 5;
          return (
            <button
              key={sat.id}
              className={`sat-row ${selected === sat.id ? 'sel' : ''}`}
              onClick={() => {
                select(sat.id);
                setTab('sat');
              }}
            >
              <div className="l1">
                <i className="status-dot" style={{ background: statusColor(s), boxShadow: `0 0 6px ${statusColor(s)}` }} />
                <span className="name">{sat.name}</span>
                <span className="icons">
                  {s.inEclipse ? (
                    <Eclipse style={{ color: '#7d8fc4' }} aria-label="eclipse" />
                  ) : (
                    <Sun style={{ color: 'var(--sun)' }} aria-label="sunlit" />
                  )}
                  {s.connectivity === 'InContact' ? (
                    <Antenna style={{ color: 'var(--cyan)' }} aria-label="in contact" />
                  ) : s.connectivity === 'ContactMissed' ? (
                    <AntennaOff style={{ color: 'var(--red)' }} aria-label="contact missed" />
                  ) : (
                    <Antenna style={{ color: 'var(--dim)', opacity: 0.6 }} aria-label="expected blackout" />
                  )}
                </span>
              </div>
              <div className="l2">{orbitLabel(sat)}</div>
              <div className="l3">
                <div className="socbar" title={`SoC ${soc.toFixed(1)}% (reserve ${reserve}%)`}>
                  <i style={{ width: `${Math.max(0, Math.min(100, soc))}%`, background: socColor(soc, reserve) }} />
                  <span className="reserve" style={{ left: `${reserve}%` }} />
                </div>
                <span className="soc" style={{ color: socColor(soc, reserve) }}>
                  {s.socPct === null ? '—' : `${Math.round(soc)}%`}
                </span>
                <span className="temp" style={tempWarn ? { color: 'var(--amber)' } : undefined}>
                  {s.tempC === null ? '—' : `${s.tempC.toFixed(0)}°C`}
                </span>
              </div>
            </button>
          );
        })}
      </div>
      <div className="rail-foot">
        <div>
          Model <span className="mono">{st.modelVersion}</span> · predicted values
        </div>
        <div>{st.sessionNote}</div>
      </div>
    </aside>
  );
}
