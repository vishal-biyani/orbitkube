import { useMemo, useState, type ReactNode } from 'react';
import { useNow } from '../../state/clock';
import { useStore } from '../../state/store';
import { C } from '../../lib/colors';
import { hm } from '../../lib/time';
import { Alert, Antenna, AntennaOff, Check, Cpu, Download, Signature, Upload, Webhook } from '../icons';

interface Row {
  t: number;
  type: string;
  satId: string | null;
  text: string;
  key: string;
}

const META: Record<string, { icon: ReactNode; color: string }> = {
  AOS: { icon: <Antenna />, color: C.cyan },
  LOS: { icon: <Antenna />, color: C.muted },
  CONTACT_MISSED: { icon: <AntennaOff />, color: C.red },
  RUN_START: { icon: <Cpu />, color: C.green },
  RUN_END: { icon: <Check />, color: C.green },
  GROUND_ARRIVAL: { icon: <Download />, color: C.cyan },
  WEBHOOK: { icon: <Webhook />, color: '#c49bff' },
  PLAN_UPLINKED: { icon: <Upload />, color: C.violet },
  APPROVAL: { icon: <Signature />, color: C.violet },
  DISRUPTION: { icon: <Alert />, color: C.red },
};

const FILTERS = ['all', 'contacts', 'runs', 'ground', 'plan'] as const;
type Filter = (typeof FILTERS)[number];
const inFilter = (f: Filter, type: string) => {
  switch (f) {
    case 'all':
      return true;
    case 'contacts':
      return type === 'AOS' || type === 'LOS' || type === 'CONTACT_MISSED';
    case 'runs':
      return type === 'RUN_START' || type === 'RUN_END';
    case 'ground':
      return type === 'GROUND_ARRIVAL' || type === 'WEBHOOK';
    case 'plan':
      return type === 'PLAN_UPLINKED' || type === 'APPROVAL' || type === 'DISRUPTION';
  }
};

export function EventsPanel() {
  const st = useStore((s) => s.state)!;
  const selectedSat = useStore((s) => s.selectedSat);
  const now = useNow(4);
  const [filter, setFilter] = useState<Filter>('all');
  const [onlySel, setOnlySel] = useState(false);

  const all = useMemo<Row[]>(() => {
    const rows: Row[] = st.activePlan.events.map((e, i) => ({ t: e.tMin, type: e.type, satId: e.satId || null, text: e.text, key: `e${i}` }));
    st.approvals.forEach((a) => rows.push({ t: a.atMin, type: 'APPROVAL', satId: null, text: `Plan #${a.seq} approved & signed — ${a.summary}`, key: `a${a.seq}` }));
    st.disruptions.forEach((d) => rows.push({ t: d.atMin, type: 'DISRUPTION', satId: null, text: d.detail, key: `d${d.id}` }));
    rows.sort((a, b) => a.t - b.t);
    return rows;
  }, [st]);

  const visible = useMemo(() => {
    const out: Row[] = [];
    for (let i = all.length - 1; i >= 0 && out.length < 300; i--) {
      const r = all[i];
      if (r.t > now) continue;
      if (!inFilter(filter, r.type)) continue;
      if (onlySel && r.satId && r.satId !== selectedSat) continue;
      if (onlySel && !r.satId) continue;
      out.push(r);
    }
    return out;
  }, [all, now, filter, onlySel, selectedSat]);

  const satName = (id: string | null) => (id ? st.satellites.find((s) => s.id === id)?.name ?? id : '');
  const upcoming = all.filter((r) => r.t > now).length;

  return (
    <div>
      <div className="row-gap" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
        <div className="seg">
          {FILTERS.map((f) => (
            <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)} style={{ fontFamily: 'var(--sans)' }}>
              {f}
            </button>
          ))}
        </div>
        <button className={`toggle ${onlySel ? 'on' : ''}`} onClick={() => setOnlySel(!onlySel)} style={{ background: 'none', border: 0, padding: 0 }}>
          <span className="sw" />
          <span>{satName(selectedSat) || 'sat'}</span>
        </button>
      </div>
      {visible.length === 0 && <div className="empty">No events yet at {hm(st.epoch, now)}Z.</div>}
      {visible.map((r) => {
        const m = META[r.type] ?? { icon: <Check />, color: C.muted };
        return (
          <div className={`ev ${now - r.t < 3 ? 'fresh' : ''}`} key={r.key}>
            <span className="t">{hm(st.epoch, r.t)}</span>
            <span className="i" style={{ color: m.color }}>
              {m.icon}
            </span>
            <span>
              {r.satId && <span className="sat">{satName(r.satId)}</span>}
              <span style={r.type === 'CONTACT_MISSED' || r.type === 'DISRUPTION' ? { color: '#ffb3c1' } : undefined}>{r.text}</span>
            </span>
          </div>
        );
      })}
      <div className="dim" style={{ fontSize: 11, textAlign: 'center', padding: '10px 0' }}>
        {upcoming} predicted events later in horizon (plan #{st.activePlan.seq})
      </div>
    </div>
  );
}
