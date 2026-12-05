import { useEffect, useRef, useState } from 'react';
import { useStore } from './state/store';
import { clock } from './state/clock';
import { TopBar } from './components/TopBar';
import { FleetRail } from './components/FleetRail';
import { Timeline } from './components/Timeline';
import { GlobeView } from './components/globe/GlobeView';
import { Drawer } from './components/drawer/Drawer';
import { ProposalActions } from './components/drawer/JobsPanel';
import { BrandMark } from './components/icons';

function Banner() {
  const st = useStore((s) => s.state)!;
  const setTab = useStore((s) => s.setTab);
  const showProposal = useStore((s) => s.showProposal);
  const setShowProposal = useStore((s) => s.setShowProposal);
  const actionError = useStore((s) => s.actionError);
  const clearErr = useStore((s) => s.clearActionError);
  const tab = useStore((s) => s.tab);
  const viol = st.activePlan.violations ?? [];
  return (
    <>
      {viol.length > 0 && (
        <div className="banner red">
          <b>⚠ {viol.length} constraint violation{viol.length > 1 ? 's' : ''}</b>
          <span className="grow">
            Independent checker flagged plan #{st.activePlan.seq}: {viol[0].satId} · {viol[0].constraint} — {viol[0].detail}
          </span>
        </div>
      )}
      {st.proposal && (
        <div className="banner">
          <b style={{ whiteSpace: 'nowrap' }}>Replan proposed — review in Disruptions</b>
          <span className="grow" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            Plan #{st.proposal.seq}
            {st.proposalReason ? ` · ${st.proposalReason}` : ''}
            {st.diff && st.diff.items.length > 0
              ? ` — ${st.diff.counts.moved} moved · ${st.diff.counts.late} late · ${st.diff.counts.dropped} dropped · ${st.diff.counts.added} added`
              : ''}
          </span>
          <button className="btn sm ghost" onClick={() => setShowProposal(!showProposal)}>
            {showProposal ? 'Show active plan' : 'Show proposal'}
          </button>
          {tab !== 'disrupt' && (
            <button className="btn sm" onClick={() => setTab('disrupt')}>
              Review
            </button>
          )}
          <ProposalActions compact />
        </div>
      )}
      {actionError && tab !== 'jobs' && tab !== 'disrupt' && (
        <div className="banner red">
          <b>Request failed</b>
          <span className="grow mono" style={{ fontSize: 11.5 }}>
            {actionError}
          </span>
          <button className="btn sm ghost" onClick={clearErr}>
            Dismiss
          </button>
        </div>
      )}
    </>
  );
}

function Center() {
  const ref = useRef<HTMLDivElement>(null);
  const [frac, setFrac] = useState(0.45);
  const [h, setH] = useState(800);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setH(e.contentRect.height));
    ro.observe(ref.current!);
    return () => ro.disconnect();
  }, []);
  const onDown = (e: React.PointerEvent) => {
    const top = ref.current!.getBoundingClientRect().top;
    const move = (ev: PointerEvent) => setFrac(Math.max(0.15, Math.min(0.8, (ev.clientY - top) / h)));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    e.preventDefault();
  };
  return (
    <main className="center">
      <Banner />
      <div ref={ref} style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        <GlobeView height={Math.round(h * frac)} />
        <div className="splitter" onPointerDown={onDown} title="Drag to resize" />
        <Timeline />
      </div>
    </main>
  );
}

export function App() {
  const state = useStore((s) => s.state);
  const loadError = useStore((s) => s.loadError);
  const init = useStore((s) => s.init);

  useEffect(() => {
    clock.start();
    void init();
  }, [init]);

  // retry while backend is starting
  useEffect(() => {
    if (!loadError) return;
    const id = window.setTimeout(() => void init(), 2500);
    return () => window.clearTimeout(id);
  }, [loadError, init]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT' || t.tagName === 'SELECT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        clock.toggle();
      } else if (e.key === 'ArrowRight') clock.setNow(clock.now + (e.shiftKey ? 60 : 10));
      else if (e.key === 'ArrowLeft') clock.setNow(clock.now - (e.shiftKey ? 60 : 10));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!state) {
    return (
      <div className="loading">
        <div>
          <BrandMark width={56} height={56} style={{ marginBottom: 14 }} />
          <div className="ring" style={{ display: loadError ? 'none' : undefined }} />
          <div style={{ fontWeight: 600, color: 'var(--text)', marginBottom: 4 }}>OrbitKube Mission Console</div>
          {loadError ? (
            <div>
              Waiting for the OrbitKube API on <span className="mono">/api</span>…
              <div className="mono dim" style={{ fontSize: 11, marginTop: 6 }}>
                {loadError}
              </div>
            </div>
          ) : (
            <div>Loading digital twin…</div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="app">
      <TopBar />
      <FleetRail />
      <Center />
      <Drawer />
    </div>
  );
}
