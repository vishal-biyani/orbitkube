import { useEffect, useState } from 'react';
import type { DiffEndpoint } from '../../api';
import { useNow } from '../../state/clock';
import { useStore } from '../../state/store';
import { C } from '../../lib/colors';
import { dur, hm } from '../../lib/time';
import { ProposalActions } from './JobsPanel';
import { AntennaOff, Alert } from '../icons';

const KIND_COLOR: Record<string, string> = { moved: C.cyan, late: C.amber, dropped: C.red, added: C.green };

export function DisruptionsPanel() {
  const st = useStore((s) => s.state)!;
  const selectedSat = useStore((s) => s.selectedSat);
  const missNextPass = useStore((s) => s.missNextPass);
  const stationOutage = useStore((s) => s.stationOutage);
  const openRun = useStore((s) => s.openRun);
  const showProposal = useStore((s) => s.showProposal);
  const setShowProposal = useStore((s) => s.setShowProposal);
  const busy = useStore((s) => s.busy);
  const err = useStore((s) => s.actionError);
  const now = useNow(2);
  const [sat, setSat] = useState(selectedSat ?? st.satellites[0]?.id ?? '');
  const [stn, setStn] = useState(st.stations[0]?.id ?? '');
  const [hours, setHours] = useState(4);
  useEffect(() => {
    if (selectedSat) setSat(selectedSat);
  }, [selectedSat]);

  const ep = st.epoch;
  const satName = (id: string) => st.satellites.find((s) => s.id === id)?.name ?? id;
  const p = st.proposal;
  const diff = st.diff;
  const fmtEnd = (e: DiffEndpoint | null) =>
    e ? (
      <>
        <span className="muted">{satName(e.satId)}</span> {e.deliveredMin === null ? '—' : hm(ep, e.deliveredMin)}
      </>
    ) : (
      <span className="dim">—</span>
    );

  const frozenSats = p
    ? Object.entries(p.uplinkMin ?? {})
        .filter(([, m]) => m > p.createdAtMin)
        .sort((a, b) => b[1] - a[1])
    : [];
  const maxFrozen = frozenSats[0];

  return (
    <div>
      <div className="card">
        <div className="card-h">
          <h3>Inject disruption</h3>
          <span className="dim mono" style={{ fontSize: 10.5 }}>
            at {hm(ep, now)}Z
          </span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: 8, alignItems: 'center' }}>
          <select value={sat} onChange={(e) => setSat(e.target.value)}>
            {st.satellites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <button className="btn danger" disabled={busy || !sat} onClick={() => void missNextPass(sat)}>
            <AntennaOff width={13} height={13} /> Miss next pass
          </button>
          <div style={{ display: 'flex', gap: 6 }}>
            <select value={stn} onChange={(e) => setStn(e.target.value)} style={{ flex: 1, minWidth: 0 }}>
              {st.stations.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} · {s.name}
                </option>
              ))}
            </select>
            <input type="number" min={1} max={24} value={hours} onChange={(e) => setHours(Math.max(1, Math.min(24, Number(e.target.value) || 1)))} style={{ width: 56 }} title="hours" />
          </div>
          <button className="btn danger" disabled={busy || !stn} onClick={() => void stationOutage(stn, hours)}>
            <Alert width={13} height={13} /> Outage {hours}h
          </button>
        </div>
        {err && <div className="err">{err}</div>}
      </div>

      {p && (
        <div className="card violet">
          <div className="card-h">
            <h3>Proposed replan</h3>
            <span className="badge violet">
              #{diff?.fromSeq ?? st.activePlan.seq} → #{p.seq}
            </span>
          </div>
          {st.proposalReason && (
            <div style={{ fontWeight: 600, marginBottom: 8, color: '#e3dbff' }}>{st.proposalReason}</div>
          )}
          {diff && (
            <div className="counts">
              {(['moved', 'late', 'dropped', 'added'] as const).map((k) => (
                <div key={k} style={diff.counts[k] ? { borderColor: KIND_COLOR[k] + '88' } : undefined}>
                  <b style={{ color: diff.counts[k] ? KIND_COLOR[k] : '#56688a' }}>{diff.counts[k]}</b>
                  <span>{k}</span>
                </div>
              ))}
            </div>
          )}
          <div className="muted" style={{ fontSize: 11.5, marginBottom: 8 }}>
            {diff?.counts.unchanged ?? 0} runs unchanged · {p.stats.placed} placed · {p.stats.unplaced} unplaced · computed in {p.stats.computeMs} ms
            {maxFrozen && (
              <>
                <br />
                <span style={{ color: C.violet }}>
                  Frozen until uplink — latest: {satName(maxFrozen[0])} at {hm(ep, maxFrozen[1])}Z
                </span>{' '}
                ({frozenSats.length} sat{frozenSats.length > 1 ? 's' : ''})
              </>
            )}
          </div>
          {diff && diff.items.length > 0 && (
            <div style={{ maxHeight: 260, overflowY: 'auto', marginBottom: 10 }}>
              <table className="diff">
                <thead>
                  <tr>
                    <th>Run</th>
                    <th>Before</th>
                    <th>After</th>
                    <th style={{ textAlign: 'right' }}>Δ</th>
                  </tr>
                </thead>
                <tbody>
                  {diff.items.map((it) => {
                    const delta = it.deliveryDeltaMin;
                    const dcol = delta === null ? C.red : delta > 0 ? (it.kind === 'late' ? C.amber : '#ffcf7a') : delta < 0 ? C.green : C.muted;
                    return (
                      <tr
                        key={it.runId}
                        className={it.after ? 'click' : ''}
                        onClick={() => {
                          if (!it.after) return;
                          setShowProposal(true);
                          openRun({ runId: it.runId, source: 'proposal' });
                        }}
                      >
                        <td>
                          <div style={{ color: KIND_COLOR[it.kind], fontSize: 9.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em' }}>{it.kind}</div>
                          <div style={{ maxWidth: 130, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={it.runId}>
                            {it.runId}
                          </div>
                        </td>
                        <td>{fmtEnd(it.before)}</td>
                        <td>{fmtEnd(it.after)}</td>
                        <td style={{ textAlign: 'right', color: dcol, fontWeight: 600 }}>
                          {delta === null ? (it.kind === 'dropped' ? 'drop' : '—') : `${delta > 0 ? '+' : ''}${dur(delta)}`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {diff && diff.items.length === 0 && <div className="empty" style={{ padding: 10 }}>No delivery changes.</div>}
          <div className="row-gap" style={{ justifyContent: 'space-between' }}>
            <button className={`toggle ${showProposal ? 'on' : ''}`} onClick={() => setShowProposal(!showProposal)} style={{ background: 'none', border: 0, padding: 0 }}>
              <span className="sw" />
              <span>Show on timeline</span>
            </button>
            <ProposalActions />
          </div>
        </div>
      )}

      <div className="card">
        <div className="card-h">
          <h3>Approval history</h3>
        </div>
        {st.approvals.length === 0 ? (
          <div className="empty" style={{ padding: 10 }}>
            No approvals yet — plan #{st.activePlan.seq} is the baseline.
          </div>
        ) : (
          <div className="list">
            {[...st.approvals].reverse().map((a) => (
              <div className="list-row" key={a.seq}>
                <span className="badge green">#{a.seq}</span>
                <span className="grow">{a.summary}</span>
                <span className="mono muted" style={{ fontSize: 11 }}>
                  {hm(ep, a.atMin)}Z
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-h">
          <h3>Disruptions</h3>
        </div>
        {st.disruptions.length === 0 ? (
          <div className="empty" style={{ padding: 10 }}>
            None injected.
          </div>
        ) : (
          <div className="list">
            {[...st.disruptions].reverse().map((d) => (
              <div className="list-row" key={d.id}>
                <span className="badge red">{d.type === 'stationOutage' ? 'outage' : 'missed'}</span>
                <span className="grow">{d.detail}</span>
                <span className="mono muted" style={{ fontSize: 11 }}>
                  {hm(ep, d.atMin)}Z
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
