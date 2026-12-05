import { useEffect, useRef, useState } from 'react';
import { clock } from '../../state/clock';
import { useStore } from '../../state/store';
import { C } from '../../lib/colors';
import { GlobeController } from './GlobeController';
import { Target } from '../icons';

export function GlobeView({ height }: { height: number }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  const ctl = useRef<GlobeController | null>(null);
  const [follow, setFollow] = useState(false);
  const st = useStore((s) => s.state);
  const tracks = useStore((s) => s.tracks);
  const selected = useStore((s) => s.selectedSat);

  useEffect(() => {
    const c = new GlobeController(hostRef.current!, labelsRef.current!, () => clock.now, {
      onSelect: (id) => {
        useStore.getState().selectSat(id);
        useStore.getState().setTab('sat');
      },
    });
    ctl.current = c;
    const ro = new ResizeObserver(([e]) => c.resize(e.contentRect.width, e.contentRect.height));
    ro.observe(wrapRef.current!);
    return () => {
      ro.disconnect();
      c.destroy();
      ctl.current = null;
    };
  }, []);

  useEffect(() => {
    if (st && ctl.current) ctl.current.setData(st, tracks);
  }, [st, tracks]);
  useEffect(() => {
    ctl.current?.setSelected(selected);
  }, [selected]);
  useEffect(() => {
    if (!ctl.current) return;
    ctl.current.follow = follow;
    if (follow && selected) ctl.current.flyTo(selected);
  }, [follow, selected]);

  return (
    <div className="globe-wrap" ref={wrapRef} style={{ height }}>
      <div ref={hostRef} style={{ position: 'absolute', inset: 0 }} />
      <div ref={labelsRef} style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden' }} />
      <div className="globe-hud">
        <span className="title">Constellation · live geometry</span>
        {!tracks && <span className="muted" style={{ fontSize: 11 }}>loading tracks…</span>}
      </div>
      <div className="globe-tools">
        <button className={`btn sm ${follow ? 'primary' : ''}`} onClick={() => setFollow(!follow)} title="Camera follows the selected satellite">
          <Target width={12} height={12} /> Follow
        </button>
      </div>
      <div className="globe-legend">
        <span>
          <i style={{ background: C.green }} /> nominal
        </span>
        <span>
          <i style={{ background: C.cyan }} /> in contact
        </span>
        <span>
          <i style={{ background: C.red }} /> contact missed
        </span>
        <span>
          <i style={{ background: C.cyan, borderRadius: 1, transform: 'rotate(45deg)', width: 6, height: 6 }} /> ground station
        </span>
      </div>
    </div>
  );
}
