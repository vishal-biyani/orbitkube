import { useMemo } from 'react';
import { clock, SPEEDS, useClockControls, useNow } from '../state/clock';
import { useStore } from '../state/store';
import { fleetStatus, planStateOnSat } from '../lib/status';
import { hms, ymd } from '../lib/time';
import { Alert, BrandMark, Panel, Pause, Play, Reset } from './icons';

function ClockReadout({ epoch }: { epoch: string }) {
  const now = useNow(15);
  return (
    <div className="clock" title="Simulated UTC (client-owned sim clock)">
      <div className="t">
        {hms(epoch, now)}
        <span className="z">Z</span>
      </div>
      <div className="d">
        {ymd(epoch, now)} · T+{(now / 60).toFixed(2).padStart(5, '0')}h
      </div>
    </div>
  );
}

function Transport() {
  const { playing, speed } = useClockControls();
  return (
    <div className="transport">
      <button className="play" onClick={() => clock.toggle()} title={playing ? 'Pause (space)' : 'Play (space)'}>
        {playing ? <Pause /> : <Play />}
      </button>
      {SPEEDS.map((s) => (
        <button key={s} className={speed === s ? 'on' : ''} onClick={() => clock.setSpeed(s)}>
          {s}×
        </button>
      ))}
    </div>
  );
}

function FleetChips() {
  const st = useStore((s) => s.state)!;
  const now = useNow(4);
  const counts = useMemo(() => {
    const f = fleetStatus(st, now);
    return {
      contact: f.filter((x) => x.connectivity === 'InContact').length,
      eclipse: f.filter((x) => x.inEclipse).length,
      missed: f.filter((x) => x.connectivity === 'ContactMissed').length,
    };
  }, [st, now]);
  return (
    <div className="chips">
      <span className={`chip cyan ${counts.contact ? '' : 'zero'}`} title="Satellites in an active ground contact">
        <i className="dot" />
        <b>{counts.contact}</b>
        <span className="lbl">in contact</span>
      </span>
      <span className={`chip eclipse ${counts.eclipse ? '' : 'zero'}`} title="Satellites in Earth's shadow">
        <i className="dot" />
        <b>{counts.eclipse}</b>
        <span className="lbl">eclipse</span>
      </span>
      <span className={`chip ${counts.missed ? 'red' : 'zero'}`} title="Satellites whose most recent contact was missed">
        <i className="dot" style={counts.missed ? undefined : { background: 'var(--dim)' }} />
        <b>{counts.missed}</b>
        <span className="lbl">contact missed</span>
      </span>
    </div>
  );
}

function PlanBadge() {
  const st = useStore((s) => s.state)!;
  const setTab = useStore((s) => s.setTab);
  const now = useNow(2);
  const plan = st.activePlan;
  const awaiting = st.satellites.filter((s) => planStateOnSat(plan, s.id, now) === 'awaiting').length;
  const viol = plan.violations?.length ?? 0;
  return (
    <div className="plan-badge">
      <span className="muted lbl">Plan</span>
      <span className="seq">#{plan.seq}</span>
      {awaiting > 0 ? (
        <span className="badge amber" title={`${awaiting} satellite(s) still executing the previous manifest until uplink`}>
          Approved · {awaiting} awaiting uplink
        </span>
      ) : (
        <span className="badge green">✔ Active</span>
      )}
      {viol > 0 && (
        <span className="badge red" title={plan.violations.map((v) => `${v.satId} ${v.constraint}: ${v.detail}`).join('\n')}>
          <Alert width={12} height={12} /> {viol} violation{viol > 1 ? 's' : ''}
        </span>
      )}
      {st.proposal && (
        <button className="proposal-pill" onClick={() => setTab('disrupt')} title="Review the pending proposal">
          <i className="pulse" /> Proposal #{st.proposal.seq} pending
        </button>
      )}
    </div>
  );
}

export function TopBar() {
  const st = useStore((s) => s.state)!;
  const reset = useStore((s) => s.reset);
  const busy = useStore((s) => s.busy);
  const setDrawerOpen = useStore((s) => s.setDrawerOpen);
  const drawerOpen = useStore((s) => s.drawerOpen);
  return (
    <header className="topbar">
      <div className="brand">
        <BrandMark className="brand-mark" />
        <span>
          OrbitKube <small>Mission Console</small>
        </span>
      </div>
      <div className="tb-sep" />
      <ClockReadout epoch={st.epoch} />
      <Transport />
      <div className="tb-sep" />
      <FleetChips />
      <div className="tb-spacer" />
      <PlanBadge />
      <button
        className="icon-btn"
        title="Reset demo session (POST /api/reset)"
        disabled={busy}
        onClick={() => {
          if (confirm('Reset the demo session? All jobs, disruptions and approvals will be cleared.')) void reset();
        }}
      >
        <Reset />
      </button>
      <button className="icon-btn drawer-fab" title="Toggle context panel" onClick={() => setDrawerOpen(!drawerOpen)}>
        <Panel />
      </button>
    </header>
  );
}
