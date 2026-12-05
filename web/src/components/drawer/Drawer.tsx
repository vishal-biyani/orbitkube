import { useStore, type DrawerTab } from '../../state/store';
import { SatellitePanel } from './SatellitePanel';
import { JobsPanel } from './JobsPanel';
import { DisruptionsPanel } from './DisruptionsPanel';
import { EventsPanel } from './EventsPanel';
import { Cross } from '../icons';

export function Drawer() {
  const tab = useStore((s) => s.tab);
  const setTab = useStore((s) => s.setTab);
  const open = useStore((s) => s.drawerOpen);
  const setOpen = useStore((s) => s.setDrawerOpen);
  const st = useStore((s) => s.state)!;
  const selectedSat = useStore((s) => s.selectedSat);
  const sat = st.satellites.find((s) => s.id === selectedSat);
  const tabs: { id: DrawerTab; label: string; count?: number; violet?: boolean }[] = [
    { id: 'sat', label: sat?.name ?? 'Satellite' },
    { id: 'jobs', label: 'Jobs', count: st.jobs.length },
    { id: 'disrupt', label: 'Disruptions', count: st.proposal ? 1 : undefined, violet: !!st.proposal },
    { id: 'events', label: 'Events' },
  ];
  return (
    <aside className={`drawer ${open ? 'open' : ''}`}>
      <div className="tabs">
        {tabs.map((t) => (
          <button key={t.id} className={`tab ${tab === t.id ? 'on' : ''}`} onClick={() => setTab(t.id)}>
            {t.label}
            {t.count !== undefined && <span className={`count ${t.violet ? 'violet' : ''}`}>{t.count}</span>}
          </button>
        ))}
        <button className="icon-btn drawer-close" style={{ alignSelf: 'center', width: 26, height: 26 }} onClick={() => setOpen(false)}>
          <Cross />
        </button>
      </div>
      <div className="drawer-body">
        {tab === 'sat' && <SatellitePanel />}
        {tab === 'jobs' && <JobsPanel />}
        {tab === 'disrupt' && <DisruptionsPanel />}
        {tab === 'events' && <EventsPanel />}
      </div>
    </aside>
  );
}
