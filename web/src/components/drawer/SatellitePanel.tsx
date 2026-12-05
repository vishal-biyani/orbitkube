import { useMemo } from 'react';
import { useNow } from '../../state/clock';
import { useDisplayPlan, useStore } from '../../state/store';
import { indexState, planStateOnSat, satStatus } from '../../lib/status';
import { C } from '../../lib/colors';
import { dur, hm, hmEnd, rel, trunc } from '../../lib/time';
import { SeriesChart, type RefLine } from './Chart';
import { orbitLabel } from '../FleetRail';
import { Signature } from '../icons';

const connMeta = {
  InContact: { cls: 'cyan', label: 'In contact' },
  ExpectedBlackout: { cls: 'gray', label: 'Expected blackout' },
  ContactMissed: { cls: 'red', label: 'Contact missed' },
} as const;

export function SatellitePanel() {
  const st = useStore((s) => s.state)!;
  const satId = useStore((s) => s.selectedSat);
  const plan = useDisplayPlan()!;
  const showProposal = useStore((s) => s.showProposal && !!s.state?.proposal);
  const now = useNow(5);
  const verify = useStore((s) => s.verify);
  const sat = st.satellites.find((s) => s.id === satId);

  const refs = useMemo(() => {
    if (!sat) return null;
    const soc: RefLine[] = [{ value: sat.power.reservePct, label: `reserve ${sat.power.reservePct}%`, color: C.red }];
    const temp: RefLine[] = [
      { value: sat.thermal.maxC, label: `max ${sat.thermal.maxC}°C`, color: C.red },
      { value: sat.thermal.warnC, label: `warn ${sat.thermal.warnC}°C`, color: C.amber },
      {
        value: sat.thermal.warnC - sat.thermal.marginC,
        label: `limit ${sat.thermal.warnC - sat.thermal.marginC}°C`,
        color: 'rgba(255,176,32,0.55)',
        dash: '1 3',
      },
    ];
    const pw: RefLine[] = [{ value: sat.power.payloadMaxW, label: `cap ${sat.power.payloadMaxW} W`, color: C.amber }];
    return { soc, temp, pw };
  }, [sat]);

  if (!sat || !refs) return <div className="empty">Select a satellite in the fleet rail.</div>;

  const s = satStatus(st, sat.id, now, plan);
  const series = plan.series?.[sat.id];
  const activeSeries = showProposal ? st.activePlan.series?.[sat.id] : undefined;
  const manifest = plan.manifests?.[sat.id];
  const pstate = planStateOnSat(plan, sat.id, now);
  const conn = connMeta[s.connectivity];
  const contacts = (indexState(st).contactsBySat.get(sat.id) ?? []).filter((c) => c.losMin > now).slice(0, 6);
  const tempMax = Math.max(sat.thermal.maxC + 5, ...(series?.tempC ?? [0]));
  const tempMin = Math.min(0, ...(series?.tempC ?? [0]));
  const pwMax = Math.max(sat.power.payloadMaxW * 1.25, ...(series?.payloadW ?? [0]));
  const upcomingSlots = manifest ? manifest.slots.filter((sl) => sl.endMin > now).slice(0, 5) : [];
  const telemetry =
    s.telemetryAgeMin === null ? 'no contact yet' : s.telemetryAgeMin === 0 ? 'live' : `${dur(s.telemetryAgeMin)} old`;

  return (
    <div>
      <div className="sat-h">
        <div>
          <h2>{sat.name}</h2>
          <div className="orbit">
            {orbitLabel(sat)} · {Math.round(sat.orbit.altKm)} km · i {sat.orbit.incDeg.toFixed(1)}° · β {sat.orbit.betaDeg.toFixed(1)}°
          </div>
          <div className="orbit">
            P {sat.orbit.periodMin.toFixed(1)} min · eclipse {sat.orbit.eclipsePct.toFixed(1)}% · TLE age{' '}
            <span style={{ color: sat.tleAgeDays > 3 ? C.amber : undefined }}>{sat.tleAgeDays.toFixed(1)} d</span>
          </div>
        </div>
        <span className={`badge ${s.inEclipse ? 'gray' : 'amber'}`} style={s.inEclipse ? undefined : { color: C.sun }}>
          {s.inEclipse ? '◐ Eclipse' : '☀ Sunlit'}
        </span>
      </div>

      <div className="status-chips">
        <span className={`badge ${conn.cls}`} title="Connectivity (predicted LOS is never unhealthy)">
          {conn.label}
          {s.connectivity === 'InContact' && s.contact
            ? ` · ${st.stations.find((x) => x.id === s.contact!.stationId)?.code ?? ''}`
            : ''}
        </span>
        <span className="badge green">Mode · Nominal</span>
        <span className="badge gray" title="Age of the last telemetry received at the last good contact">
          Telemetry · {telemetry}
        </span>
        {s.nextContact && s.connectivity !== 'InContact' && (
          <span className="badge gray">
            Next AOS {rel(s.nextContact.aosMin, now)}
          </span>
        )}
      </div>

      <div className="metric-row">
        <div className="metric">
          <div className="lbl">SoC</div>
          <div className="val" style={{ color: (s.socPct ?? 100) < sat.power.reservePct + 10 ? C.amber : C.green }}>
            {s.socPct?.toFixed(1) ?? '—'}
            <small>%</small>
          </div>
        </div>
        <div className="metric">
          <div className="lbl">Board temp</div>
          <div className="val">
            {s.tempC?.toFixed(1) ?? '—'}
            <small>°C</small>
          </div>
        </div>
        <div className="metric">
          <div className="lbl">Payload</div>
          <div className="val" style={{ color: (s.payloadW ?? 0) > 0 ? C.cyan : undefined }}>
            {s.payloadW?.toFixed(0) ?? '—'}
            <small>W</small>
          </div>
        </div>
      </div>

      <div className="card chart-card">
        <div className="card-h">
          <h3>Battery SoC</h3>
          <span className="dim" style={{ fontSize: 10.5 }}>
            predicted · 24h{showProposal ? ' · dashed = active plan' : ''}
          </span>
        </div>
        <SeriesChart values={series?.socPct} overlay={activeSeries?.socPct} color={C.green} min={0} max={100} refLines={refs.soc} now={now} epoch={st.epoch} unit="%" fill />
      </div>
      <div className="card chart-card">
        <div className="card-h">
          <h3>Board temperature</h3>
          <span className="dim" style={{ fontSize: 10.5 }}>
            predicted (RC model)
          </span>
        </div>
        <SeriesChart
          values={series?.tempC}
          overlay={activeSeries?.tempC}
          color="#ff9f6b"
          min={Math.floor(tempMin / 10) * 10}
          max={Math.ceil(tempMax / 10) * 10}
          refLines={refs.temp}
          now={now}
          epoch={st.epoch}
          unit="°C"
        />
      </div>
      <div className="card chart-card">
        <div className="card-h">
          <h3>Payload power</h3>
          <span className="dim" style={{ fontSize: 10.5 }}>
            planned load
          </span>
        </div>
        <SeriesChart values={series?.payloadW} overlay={activeSeries?.payloadW} color={C.cyan} min={0} max={Math.ceil(pwMax / 10) * 10} refLines={refs.pw} now={now} epoch={st.epoch} unit="W" height={80} fill step />
      </div>

      <div className={`card ${plan.state === 'proposed' ? 'violet' : ''}`}>
        <div className="card-h">
          <h3>
            <Signature width={12} height={12} style={{ verticalAlign: -2, marginRight: 4 }} />
            Manifest
          </h3>
          {pstate === 'proposed' ? (
            <span className="badge violet">Proposed · unsigned</span>
          ) : pstate === 'awaiting' ? (
            <span className="badge amber">Approved · awaiting uplink</span>
          ) : (
            <span className="badge green">Active</span>
          )}
        </div>
        {manifest ? (
          <dl className="kv">
            <dt>Sequence</dt>
            <dd>#{manifest.seq}</dd>
            <dt>Valid</dt>
            <dd>
              {hm(st.epoch, manifest.validFromMin)} → {hmEnd(st.epoch, manifest.validUntilMin)}Z
            </dd>
            {plan.uplinkMin?.[sat.id] !== undefined && (
              <>
                <dt>Uplink</dt>
                <dd>{hm(st.epoch, plan.uplinkMin[sat.id])}Z ({rel(plan.uplinkMin[sat.id], now)})</dd>
              </>
            )}
            <dt>Signing key</dt>
            <dd>{plan.keyId}</dd>
            <dt>SHA-256</dt>
            <dd title={manifest.sha256 ?? plan.sha256}>{trunc(manifest.sha256 ?? plan.sha256, 10, 8)}</dd>
            <dt>Signature</dt>
            <dd title={plan.signature ?? ''} style={{ color: plan.signature ? undefined : '#56688a' }}>
              {plan.signature ? trunc(plan.signature, 10, 8) : 'unsigned'}
            </dd>
            {plan.state === 'approved' && verify && verify.seq === plan.seq && (
              <>
                <dt>Ed25519 verify</dt>
                <dd>
                  {verify.valid ? (
                    <span className="badge green">signature verified ✓</span>
                  ) : (
                    <span className="badge red">signature INVALID ✕</span>
                  )}
                </dd>
              </>
            )}
            <dt>Slots</dt>
            <dd>
              {manifest.slots.filter((x) => x.type === 'run').length} runs · {manifest.slots.filter((x) => x.type === 'downlink').length} downlinks
            </dd>
          </dl>
        ) : (
          <div className="empty">No manifest for this satellite.</div>
        )}
        {upcomingSlots.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <div className="dim" style={{ fontSize: 10.5, textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: 4 }}>
              Upcoming slots
            </div>
            <div className="list">
              {upcomingSlots.map((sl, i) => (
                <div className="list-row" key={i}>
                  <span className={`badge ${sl.type === 'run' ? 'gray' : 'cyan'}`} style={{ width: 66, justifyContent: 'center' }}>
                    {sl.type}
                  </span>
                  <span className="mono grow" style={{ fontSize: 11 }}>
                    {sl.ref}
                  </span>
                  <span className="mono muted" style={{ fontSize: 11 }}>
                    {hm(st.epoch, sl.startMin)}–{hm(st.epoch, sl.endMin)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-h">
          <h3>Next contacts</h3>
        </div>
        {contacts.length === 0 ? (
          <div className="empty">No more contacts in horizon.</div>
        ) : (
          <div className="list">
            {contacts.map((c) => {
              const stn = st.stations.find((x) => x.id === c.stationId);
              const live = c.aosMin <= now && now < c.losMin;
              return (
                <div className="list-row" key={c.id}>
                  <span
                    className="mono"
                    style={{ width: 44, color: c.status === 'missed' ? C.red : C.cyan, fontWeight: 600, textDecoration: c.status === 'missed' ? 'line-through' : undefined }}
                  >
                    {stn?.code ?? c.stationId}
                  </span>
                  <span className="mono grow" style={{ fontSize: 11.5 }}>
                    {hm(st.epoch, c.aosMin)}–{hm(st.epoch, c.losMin)}
                    <span className="muted"> · {c.maxElevDeg.toFixed(0)}°</span>
                  </span>
                  {c.status === 'missed' ? (
                    <span className="badge red">missed</span>
                  ) : live ? (
                    <span className="badge cyan">live</span>
                  ) : (
                    <span className="muted mono" style={{ fontSize: 11 }}>
                      {rel(c.aosMin, now)}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
