import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AppState, Contact, Downlink, Plan, Run, Satellite } from '../api';
import { clock, HORIZON_MIN, useNow } from '../state/clock';
import { useDisplayPlan, useStore, type Zoom } from '../state/store';
import { hasFreeze, indexState } from '../lib/status';
import { C, jobColor } from '../lib/colors';
import { dur, hm } from '../lib/time';
import { orbitLabel } from './FleetRail';

const LABEL_W = 96;
const AXIS_H = 24;
const ROW_H = 52;
// row-relative lanes
const SUN_Y = 0;
const CONTACT_Y = 6;
const CONTACT_H = 11;
const RUN_Y = 20;
const RUN_H = 16;
const SPARK_Y = 38;
const SPARK_H = 11;

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(800);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(200, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

function windowStart(now: number, span: number) {
  if (span >= HORIZON_MIN) return 0;
  return Math.max(0, Math.min(HORIZON_MIN - span, now - span * 0.22));
}

function shortJob(name: string) {
  return name.length > 22 ? name.slice(0, 21) + '…' : name;
}

/* ---------------- Tooltip model ---------------- */
type Tip =
  | { kind: 'run'; run: Run; ghost?: boolean }
  | { kind: 'contact'; c: Contact }
  | { kind: 'dl'; d: Downlink }
  | { kind: 'frozen'; satId: string; from: number; to: number; seq: number };

/* ---------------- Static content (memoized; only re-rendered on data/scale change) ---------------- */
interface ContentProps {
  st: AppState;
  plan: Plan;
  ghostPlan: Plan | null;
  changedRuns: Set<string> | null;
  ppm: number;
  selectedSat: string | null;
  selectedRunId: string | null;
  sats: Satellite[];
}

const Defs = () => (
  <defs>
    <pattern id="p-eclipse" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <rect width="6" height="6" fill={C.eclipse} />
      <line x1="0" y1="0" x2="0" y2="6" stroke="#273358" strokeWidth="2" />
    </pattern>
    <pattern id="p-frozen" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
      <rect width="7" height="7" fill="rgba(155,123,255,0.07)" />
      <line x1="0" y1="0" x2="0" y2="7" stroke="rgba(155,123,255,0.45)" strokeWidth="1.4" />
    </pattern>
    <pattern id="p-dl" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <rect width="4" height="4" fill="rgba(56,214,255,0.55)" />
      <line x1="0" y1="0" x2="0" y2="4" stroke="#d8f6ff" strokeWidth="1.4" />
    </pattern>
    <filter id="f-glow" x="-20%" y="-50%" width="140%" height="200%">
      <feGaussianBlur stdDeviation="2" result="b" />
      <feMerge>
        <feMergeNode in="b" />
        <feMergeNode in="SourceGraphic" />
      </feMerge>
    </filter>
  </defs>
);

function sparkPath(vals: number[] | undefined, ppm: number, y0: number, h: number, step: number) {
  if (!vals || vals.length === 0) return '';
  let d = '';
  for (let i = 0; i < vals.length; i += step) {
    const v = Math.max(0, Math.min(100, vals[i]));
    d += `${i === 0 ? 'M' : 'L'}${(i * ppm).toFixed(1)},${(y0 + h - (v / 100) * h).toFixed(1)}`;
  }
  const last = vals.length - 1;
  d += `L${(last * ppm).toFixed(1)},${(y0 + h - (Math.max(0, Math.min(100, vals[last])) / 100) * h).toFixed(1)}`;
  return d;
}

const RowContent = memo(function RowContent({
  st,
  plan,
  ghostPlan,
  changedRuns,
  ppm,
  sat,
  y,
  selected,
  selectedRunId,
  runs,
  ghostRuns,
  contacts,
  downlinks,
}: {
  st: AppState;
  plan: Plan;
  ghostPlan: Plan | null;
  changedRuns: Set<string> | null;
  ppm: number;
  sat: Satellite;
  y: number;
  selected: boolean;
  selectedRunId: string | null;
  runs: Run[];
  ghostRuns: Run[];
  contacts: Contact[];
  downlinks: Downlink[];
}) {
  const X = (t: number) => t * ppm;
  const fullW = HORIZON_MIN * ppm;
  const eclipses = st.eclipses[sat.id] ?? [];
  const series = plan.series?.[sat.id];
  const reserve = sat.power.reservePct;
  const up = plan.uplinkMin?.[sat.id];
  const freezeFrom = plan.createdAtMin;
  const showFreeze = hasFreeze(plan) && up !== undefined && up !== null && up > freezeFrom;
  const stepSpark = ppm < 0.8 ? 3 : ppm < 1.6 ? 2 : 1;

  return (
    <g transform={`translate(0,${y})`}>
      {/* sunlit base + eclipse bands */}
      <rect x={0} y={0} width={fullW} height={ROW_H} fill={selected ? 'rgba(56,214,255,0.045)' : 'rgba(255,200,87,0.035)'} />
      <rect x={0} y={SUN_Y} width={fullW} height={3} fill={C.sun} opacity={0.55} />
      {eclipses.map(([a, b], i) => (
        <g key={i}>
          <rect x={X(a)} y={0} width={Math.max(0.5, X(b) - X(a))} height={ROW_H} fill="url(#p-eclipse)" opacity={0.55} />
          <rect x={X(a)} y={SUN_Y} width={Math.max(0.5, X(b) - X(a))} height={3} fill="#3c4c80" />
        </g>
      ))}

      {/* frozen interval (pre-uplink) */}
      {showFreeze && (
        <g data-tip={`frozen|${sat.id}`}>
          <rect x={X(freezeFrom)} y={3} width={X(up!) - X(freezeFrom)} height={ROW_H - 4} fill="url(#p-frozen)" />
          <line x1={X(up!)} x2={X(up!)} y1={3} y2={ROW_H - 1} stroke={C.violet} strokeWidth={1.5} />
          <path d={`M${X(up!) - 4},${RUN_Y - 3} l4,-4 l4,4`} fill="none" stroke={C.violet} strokeWidth={1.4} />
          <rect x={X(freezeFrom)} y={3} width={1.5} height={ROW_H - 4} fill={C.violet} opacity={0.7} />
        </g>
      )}

      {/* contacts */}
      {contacts.map((c) => {
        const x = X(c.aosMin);
        const w = Math.max(2, X(c.losMin) - x);
        const missed = c.status === 'missed';
        const code = st.stations.find((s) => s.id === c.stationId)?.code ?? c.stationId;
        return (
          <g key={c.id} data-tip={`contact|${c.id}`}>
            <rect
              x={x}
              y={CONTACT_Y}
              width={w}
              height={CONTACT_H}
              rx={4}
              fill={missed ? 'rgba(255,92,122,0.18)' : 'rgba(56,214,255,0.16)'}
              stroke={missed ? C.red : C.cyan}
              strokeOpacity={missed ? 0.9 : 0.75}
              strokeDasharray={missed ? '2 2' : undefined}
            />
            {missed ? (
              <text x={x + w / 2} y={CONTACT_Y + 8.6} textAnchor="middle" fontSize={9} fontWeight={700} fill={C.red}>
                ✕{w > 34 ? ` ${code}` : ''}
              </text>
            ) : (
              w > 30 && (
                <text x={x + 4} y={CONTACT_Y + 8.4} fontSize={7.5} fontFamily="JetBrains Mono" fill="#bff2ff" opacity={0.9}>
                  {code}
                </text>
              )
            )}
          </g>
        );
      })}
      {downlinks.map((d, i) => (
        <rect
          key={`${d.runId}-${i}`}
          data-tip={`dl|${i}|${sat.id}`}
          x={X(d.startMin)}
          y={CONTACT_Y + 2}
          width={Math.max(1.5, X(d.endMin) - X(d.startMin))}
          height={CONTACT_H - 4}
          rx={1.5}
          fill="url(#p-dl)"
        />
      ))}

      {/* ghosted (previous) placement of changed runs when viewing proposal */}
      {ghostPlan &&
        ghostRuns.map((r) => (
          <rect
            key={`g-${r.id}`}
            data-tip={`ghost|${r.id}`}
            x={X(r.startMin)}
            y={RUN_Y + 0.5}
            width={Math.max(2, X(r.endMin) - X(r.startMin))}
            height={RUN_H - 1}
            rx={3}
            fill="rgba(255,255,255,0.03)"
            stroke={jobColor(r.colorIndex)}
            strokeOpacity={0.7}
            strokeDasharray="3 2"
          />
        ))}

      {/* runs */}
      {runs.map((r) => {
        const color = jobColor(r.colorIndex);
        const x = X(r.startMin);
        const w = Math.max(2, X(r.endMin) - x);
        const sel = r.id === selectedRunId;
        const changed = changedRuns?.has(r.id);
        const segs = r.activeSegments?.length ? r.activeSegments : [[r.startMin, r.endMin] as [number, number]];
        return (
          <g key={r.id} className="tl-run" data-run={r.id} data-tip={`run|${r.id}`}>
            <rect x={x} y={RUN_Y} width={w} height={RUN_H} rx={3} fill={color} fillOpacity={0.2} />
            {segs.map(([a, b], i) => (
              <rect key={i} x={X(a)} y={RUN_Y} width={Math.max(1, X(b) - X(a))} height={RUN_H} fill={color} fillOpacity={0.92} />
            ))}
            <rect
              className="run-hit"
              x={x}
              y={RUN_Y}
              width={w}
              height={RUN_H}
              rx={3}
              fill="transparent"
              stroke={sel ? '#fff' : r.late ? C.amber : changed ? C.violet : color}
              strokeWidth={sel || r.late || changed ? 1.6 : 1}
              strokeOpacity={sel || r.late || changed ? 1 : 0.6}
              filter={changed || sel ? 'url(#f-glow)' : undefined}
            />
            {r.frozen && <circle cx={x + 3.5} cy={RUN_Y + 3.5} r={1.8} fill={C.violet} />}
            {w > 70 && (
              <text
                x={x + 5}
                y={RUN_Y + 11.4}
                fontSize={9}
                fontWeight={600}
                fill="#07101f"
                style={{ pointerEvents: 'none', paintOrder: 'stroke' }}
                stroke={color}
                strokeWidth={3}
              >
                {shortJob(r.jobName)} #{r.runIndex}
              </text>
            )}
          </g>
        );
      })}

      {/* SoC sparkline */}
      {series?.socPct && (
        <g style={{ pointerEvents: 'none' }}>
          <line
            x1={0}
            x2={fullW}
            y1={SPARK_Y + SPARK_H - (reserve / 100) * SPARK_H}
            y2={SPARK_Y + SPARK_H - (reserve / 100) * SPARK_H}
            stroke={C.red}
            strokeOpacity={0.35}
            strokeDasharray="2 3"
          />
          <path
            d={`${sparkPath(series.socPct, ppm, SPARK_Y, SPARK_H, stepSpark)}L${fullW},${SPARK_Y + SPARK_H}L0,${SPARK_Y + SPARK_H}Z`}
            fill="rgba(61,220,151,0.10)"
          />
          <path d={sparkPath(series.socPct, ppm, SPARK_Y, SPARK_H, stepSpark)} fill="none" stroke={C.green} strokeOpacity={0.8} strokeWidth={1.1} />
        </g>
      )}
      <line x1={0} x2={fullW} y1={ROW_H - 0.5} y2={ROW_H - 0.5} stroke={C.line} strokeOpacity={0.7} />
    </g>
  );
});

const Content = memo(function Content({ st, plan, ghostPlan, changedRuns, ppm, selectedSat, selectedRunId, sats }: ContentProps) {
  const idx = indexState(st);
  const runsBySat = useMemo(() => {
    const m = new Map<string, Run[]>();
    for (const r of plan.runs) (m.get(r.satId) ?? m.set(r.satId, []).get(r.satId)!).push(r);
    return m;
  }, [plan]);
  const dlBySat = useMemo(() => {
    const m = new Map<string, Downlink[]>();
    for (const d of plan.downlinks) (m.get(d.satId) ?? m.set(d.satId, []).get(d.satId)!).push(d);
    return m;
  }, [plan]);
  const ghostBySat = useMemo(() => {
    const m = new Map<string, Run[]>();
    if (!ghostPlan || !changedRuns) return m;
    for (const r of ghostPlan.runs) {
      if (!changedRuns.has(r.id)) continue;
      (m.get(r.satId) ?? m.set(r.satId, []).get(r.satId)!).push(r);
    }
    return m;
  }, [ghostPlan, changedRuns]);
  const empty: never[] = [];
  return (
    <>
      {sats.map((sat, i) => (
        <RowContent
          key={sat.id}
          st={st}
          plan={plan}
          ghostPlan={ghostPlan}
          changedRuns={changedRuns}
          ppm={ppm}
          sat={sat}
          y={i * ROW_H}
          selected={sat.id === selectedSat}
          selectedRunId={selectedRunId}
          runs={runsBySat.get(sat.id) ?? empty}
          ghostRuns={ghostBySat.get(sat.id) ?? empty}
          contacts={idx.contactsBySat.get(sat.id) ?? empty}
          downlinks={dlBySat.get(sat.id) ?? empty}
        />
      ))}
    </>
  );
});

function Grid({ ppm, height, zoom }: { ppm: number; height: number; zoom: Zoom }) {
  const step = zoom === 24 ? 60 : zoom === 12 ? 60 : 30;
  const lines: ReactNode[] = [];
  for (let t = 0; t <= HORIZON_MIN; t += step) {
    lines.push(<line key={t} x1={t * ppm} x2={t * ppm} y1={0} y2={height} stroke={C.line} strokeOpacity={t % 360 === 0 ? 0.7 : 0.32} />);
  }
  return <g style={{ pointerEvents: 'none' }}>{lines}</g>;
}

const Axis = memo(function Axis({ ppm, epoch, zoom }: { ppm: number; epoch: string; zoom: Zoom }) {
  const major = zoom === 24 ? 120 : zoom === 12 ? 60 : 30;
  const minor = zoom === 24 ? 30 : zoom === 12 ? 15 : 10;
  const out: ReactNode[] = [];
  for (let t = 0; t <= HORIZON_MIN; t += minor) {
    const isMaj = t % major === 0;
    out.push(<line key={`m${t}`} x1={t * ppm} x2={t * ppm} y1={isMaj ? AXIS_H - 9 : AXIS_H - 4} y2={AXIS_H} stroke={isMaj ? '#3a4b75' : C.line} />);
    if (isMaj)
      out.push(
        <text key={`t${t}`} x={t * ppm + 4} y={AXIS_H - 9}>
          {hm(epoch, t)}
        </text>,
      );
  }
  return <g className="tl-axis">{out}</g>;
});

/* ---------------- Main component ---------------- */
export function Timeline() {
  const st = useStore((s) => s.state)!;
  const plan = useDisplayPlan()!;
  const showProposal = useStore((s) => s.showProposal);
  const setShowProposal = useStore((s) => s.setShowProposal);
  const zoom = useStore((s) => s.zoom);
  const setZoom = useStore((s) => s.setZoom);
  const selectedSat = useStore((s) => s.selectedSat);
  const selectSat = useStore((s) => s.selectSat);
  const selectedRun = useStore((s) => s.selectedRun);
  const openRun = useStore((s) => s.openRun);
  const setTab = useStore((s) => s.setTab);
  const now = useNow(24);
  const [wrapRef, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<{ tip: Tip; x: number; y: number } | null>(null);
  const [hoverT, setHoverT] = useState<number | null>(null);
  const dragging = useRef(false);

  const plotW = width - LABEL_W;
  const span = zoom * 60;
  const ppm = plotW / span;
  const t0 = windowStart(now, span);
  const sats = st.satellites;
  const rowsH = sats.length * ROW_H;
  const viewingProposal = showProposal && !!st.proposal;

  const { ghostPlan, changedRuns } = useMemo(() => {
    if (!viewingProposal || !st.diff) return { ghostPlan: null, changedRuns: null };
    const set = new Set<string>();
    st.diff.items.forEach((it) => set.add(it.runId));
    return { ghostPlan: st.activePlan, changedRuns: set };
  }, [viewingProposal, st.diff, st.activePlan]);

  const runById = useMemo(() => {
    const m = new Map<string, Run>();
    plan.runs.forEach((r) => m.set(r.id, r));
    return m;
  }, [plan]);
  const ghostById = useMemo(() => {
    const m = new Map<string, Run>();
    ghostPlan?.runs.forEach((r) => m.set(r.id, r));
    return m;
  }, [ghostPlan]);
  const dlBySat = useMemo(() => {
    const m = new Map<string, Downlink[]>();
    for (const d of plan.downlinks) (m.get(d.satId) ?? m.set(d.satId, []).get(d.satId)!).push(d);
    return m;
  }, [plan]);

  const tFromClientX = useCallback(
    (clientX: number, el: Element) => {
      const r = el.getBoundingClientRect();
      const x = clientX - r.left - LABEL_W;
      return t0 + x / ppm;
    },
    [t0, ppm],
  );

  const resolveTip = (target: Element): Tip | null => {
    const el = target.closest('[data-tip]');
    if (!el) return null;
    const parts = (el.getAttribute('data-tip') ?? '').split('|');
    switch (parts[0]) {
      case 'run': {
        const run = runById.get(parts[1]);
        return run ? { kind: 'run', run } : null;
      }
      case 'ghost': {
        const run = ghostById.get(parts[1]);
        return run ? { kind: 'run', run, ghost: true } : null;
      }
      case 'contact': {
        const c = st.contacts.find((x) => x.id === parts[1]);
        return c ? { kind: 'contact', c } : null;
      }
      case 'dl': {
        const d = dlBySat.get(parts[2])?.[Number(parts[1])];
        return d ? { kind: 'dl', d } : null;
      }
      case 'frozen': {
        const satId = parts[1];
        return { kind: 'frozen', satId, from: plan.createdAtMin, to: plan.uplinkMin[satId], seq: plan.seq };
      }
    }
    return null;
  };

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const target = e.target as Element;
    const runEl = target.closest('[data-run]');
    if (runEl) {
      const id = runEl.getAttribute('data-run')!;
      const run = runById.get(id);
      if (run) selectSat(run.satId);
      openRun({ runId: id, source: viewingProposal ? 'proposal' : 'active' });
      return;
    }
    const svg = e.currentTarget;
    const r = svg.getBoundingClientRect();
    if (e.clientX - r.left < LABEL_W) {
      const i = Math.floor((e.clientY - r.top) / ROW_H);
      const sat = sats[i];
      if (sat) {
        selectSat(sat.id);
        setTab('sat');
      }
      return;
    }
    dragging.current = true;
    svg.setPointerCapture(e.pointerId);
    clock.setNow(tFromClientX(e.clientX, svg));
  };
  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const svg = e.currentTarget;
    const r = svg.getBoundingClientRect();
    const inPlot = e.clientX - r.left >= LABEL_W;
    if (dragging.current) {
      clock.setNow(tFromClientX(e.clientX, svg));
      setTip(null);
      return;
    }
    setHoverT(inPlot ? tFromClientX(e.clientX, svg) : null);
    const t = inPlot ? resolveTip(e.target as Element) : null;
    setTip(t ? { tip: t, x: e.clientX, y: e.clientY } : null);
  };
  const onPointerUp = () => {
    dragging.current = false;
  };
  const onLeave = () => {
    setTip(null);
    setHoverT(null);
  };

  const nowX = LABEL_W + (now - t0) * ppm;
  const hoverX = hoverT !== null ? LABEL_W + (hoverT - t0) * ppm : null;
  const translate = `translate(${LABEL_W - t0 * ppm},0)`;

  return (
    <section className="timeline">
      <div className="tl-head">
        <span className="title">Fleet timeline</span>
        <div className="seg">
          {([6, 12, 24] as Zoom[]).map((z) => (
            <button key={z} className={zoom === z ? 'on' : ''} onClick={() => setZoom(z)}>
              {z}h
            </button>
          ))}
        </div>
        {st.proposal && (
          <button className={`toggle ${showProposal ? 'on' : ''}`} onClick={() => setShowProposal(!showProposal)} style={{ background: 'none', border: 0 }}>
            <span className="sw" />
            <span style={{ color: showProposal ? '#c7b6ff' : undefined }}>Show proposal #{st.proposal.seq}</span>
          </button>
        )}
        <div style={{ flex: 1 }} />
        <div className="tl-legend">
          <span>
            <i style={{ background: 'rgba(255,200,87,0.55)' }} /> sunlit
          </span>
          <span>
            <i style={{ background: 'repeating-linear-gradient(45deg,#1b2440 0 3px,#2b3863 3px 5px)' }} /> eclipse
          </span>
          <span>
            <i style={{ background: 'rgba(56,214,255,0.25)', border: '1px solid #38d6ff' }} /> contact
          </span>
          <span>
            <i style={{ background: 'repeating-linear-gradient(45deg,#38d6ff 0 2px,#d8f6ff 2px 3px)' }} /> downlink
          </span>
          <span>
            <i style={{ background: 'repeating-linear-gradient(-45deg,rgba(155,123,255,.15) 0 3px,rgba(155,123,255,.6) 3px 4px)' }} /> frozen
          </span>
          <span>
            <i style={{ border: '1.5px solid #ffb020' }} /> late
          </span>
          <span>
            <i style={{ height: 2, background: C.green, borderRadius: 0 }} /> SoC
          </span>
        </div>
      </div>

      <div ref={wrapRef} style={{ position: 'relative' }}>
        <svg width={width} height={AXIS_H} style={{ display: 'block', background: 'var(--bg-1)', borderBottom: `1px solid ${C.line}` }}>
          <clipPath id="clip-axis">
            <rect x={LABEL_W} y={0} width={plotW} height={AXIS_H} />
          </clipPath>
          <g clipPath="url(#clip-axis)">
            <g transform={translate}>
              <Axis ppm={ppm} epoch={st.epoch} zoom={zoom} />
            </g>
            {hoverX !== null && hoverT !== null && !tip && (
              <g>
                <rect x={hoverX - 24} y={2} width={48} height={14} rx={3} fill={C.bg2} stroke={C.line} />
                <text x={hoverX} y={12.5} textAnchor="middle" fontSize={10} fontFamily="JetBrains Mono" fill={C.text}>
                  {hm(st.epoch, hoverT)}
                </text>
              </g>
            )}
            <g transform={`translate(${Math.max(LABEL_W + 28, Math.min(width - 28, nowX))},0)`}>
              <rect x={-27} y={3} width={54} height={16} rx={4} fill={C.cyan} />
              <text x={0} y={14.6} textAnchor="middle" fontSize={10.5} fontWeight={700} fontFamily="JetBrains Mono" fill="#031522">
                {hm(st.epoch, now)}
              </text>
            </g>
          </g>
          <text x={12} y={16} fontSize={9.5} fill={C.muted} fontFamily="Inter" letterSpacing="0.1em">
            UTC
          </text>
        </svg>
      </div>

      <div className="tl-body">
        <svg
          width={width}
          height={rowsH + 4}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerLeave={onLeave}
          style={{ cursor: 'crosshair' }}
        >
          <Defs />
          <clipPath id="clip-plot">
            <rect x={LABEL_W} y={0} width={plotW} height={rowsH + 4} />
          </clipPath>
          <g clipPath="url(#clip-plot)">
            <g transform={translate}>
              <Content
                st={st}
                plan={plan}
                ghostPlan={ghostPlan}
                changedRuns={changedRuns}
                ppm={ppm}
                selectedSat={selectedSat}
                selectedRunId={selectedRun?.runId ?? null}
                sats={sats}
              />
              <Grid ppm={ppm} height={rowsH} zoom={zoom} />
            </g>
            {/* past shade */}
            <rect x={LABEL_W} y={0} width={Math.max(0, nowX - LABEL_W)} height={rowsH} fill="rgba(7,11,20,0.28)" style={{ pointerEvents: 'none' }} />
            {hoverX !== null && !dragging.current && (
              <line x1={hoverX} x2={hoverX} y1={0} y2={rowsH} stroke="#8193b2" strokeOpacity={0.35} strokeDasharray="2 3" style={{ pointerEvents: 'none' }} />
            )}
            <g style={{ pointerEvents: 'none' }}>
              <line x1={nowX} x2={nowX} y1={0} y2={rowsH} stroke={C.cyan} strokeWidth={1.5} />
              <line x1={nowX} x2={nowX} y1={0} y2={rowsH} stroke={C.cyan} strokeWidth={6} strokeOpacity={0.12} />
            </g>
          </g>

          {/* label gutter */}
          <g>
            <rect x={0} y={0} width={LABEL_W} height={rowsH + 4} fill={C.bg1} />
            <line x1={LABEL_W - 0.5} x2={LABEL_W - 0.5} y1={0} y2={rowsH + 4} stroke={C.line} />
            {sats.map((sat, i) => {
              const sel = sat.id === selectedSat;
              return (
                <g key={sat.id} transform={`translate(0,${i * ROW_H})`} style={{ cursor: 'pointer' }}>
                  {sel && <rect x={0} y={0} width={3} height={ROW_H} fill={C.cyan} />}
                  <text x={12} y={21} className="tl-row-label" style={sel ? { fill: C.cyan } : undefined}>
                    {sat.name}
                  </text>
                  <text x={12} y={34} className="tl-row-sub">
                    {orbitLabel(sat).slice(0, 14)}
                  </text>
                  <line x1={0} x2={LABEL_W} y1={ROW_H - 0.5} y2={ROW_H - 0.5} stroke={C.line} strokeOpacity={0.7} />
                </g>
              );
            })}
          </g>
        </svg>
      </div>

      {tip && <TimelineTooltip tip={tip.tip} x={tip.x} y={tip.y} st={st} />}
    </section>
  );
}

function TimelineTooltip({ tip, x, y, st }: { tip: Tip; x: number; y: number; st: AppState }) {
  const style: React.CSSProperties = {
    left: Math.min(x + 14, window.innerWidth - 330),
    top: y + 16 > window.innerHeight - 200 ? y - 170 : y + 16,
  };
  const ep = st.epoch;
  const station = (id: string) => st.stations.find((s) => s.id === id);
  const satName = (id: string) => st.satellites.find((s) => s.id === id)?.name ?? id;
  let body: ReactNode = null;
  if (tip.kind === 'run') {
    const r = tip.run;
    const active = (r.activeSegments ?? []).reduce((a, [s, e]) => a + (e - s), 0) || r.endMin - r.startMin;
    body = (
      <>
        <div className="tt-h">
          <i className="swatch" style={{ background: jobColor(r.colorIndex) }} />
          <span className="mono" style={{ fontSize: 11.5 }}>
            {r.jobName} #{r.runIndex}
          </span>
        </div>
        {tip.ghost && <div className="badge gray" style={{ marginBottom: 4 }}>previous placement (plan #{st.activePlan.seq})</div>}
        <div className="tt-row">
          <span>Satellite</span>
          <span>{satName(r.satId)}</span>
        </div>
        <div className="tt-row">
          <span>Window</span>
          <span>
            {hm(ep, r.startMin)}–{hm(ep, r.endMin)}
          </span>
        </div>
        <div className="tt-row">
          <span>Active / span</span>
          <span>
            {dur(active)} / {dur(r.endMin - r.startMin)}
          </span>
        </div>
        <div className="tt-row">
          <span>Power · output</span>
          <span>
            {r.powerW} W · {r.outputMB} MB
          </span>
        </div>
        <div className="tt-row">
          <span>Delivered</span>
          <span style={{ color: r.late ? C.amber : r.deliveredMin === null ? C.red : C.green }}>
            {r.deliveredMin === null ? 'not scheduled' : hm(ep, r.deliveredMin)}
            {r.late ? ' (late)' : ''}
          </span>
        </div>
        <div className="tt-row">
          <span>Deadline</span>
          <span>{hm(ep, r.deadlineMin)}</span>
        </div>
        {r.frozen && <div style={{ color: C.violet, fontSize: 11, marginTop: 4 }}>◆ Frozen — carried over from the previous manifest</div>}
        <div className="dim" style={{ fontSize: 10.5, marginTop: 5 }}>
          Click for constraint trace
        </div>
      </>
    );
  } else if (tip.kind === 'contact') {
    const c = tip.c;
    const s = station(c.stationId);
    body = (
      <>
        <div className="tt-h">
          <span style={{ color: c.status === 'missed' ? C.red : C.cyan }}>{c.status === 'missed' ? '✕ Contact missed' : '◉ Ground contact'}</span>
        </div>
        <div className="tt-row">
          <span>Station</span>
          <span>
            {s?.name ?? c.stationId} ({s?.code})
          </span>
        </div>
        <div className="tt-row">
          <span>AOS → LOS</span>
          <span>
            {hm(ep, c.aosMin)}–{hm(ep, c.losMin)}
          </span>
        </div>
        <div className="tt-row">
          <span>Duration</span>
          <span>{dur(c.losMin - c.aosMin)}</span>
        </div>
        <div className="tt-row">
          <span>Max elevation</span>
          <span>{c.maxElevDeg.toFixed(1)}°</span>
        </div>
        <div className="tt-row">
          <span>Capacity</span>
          <span>{Math.round(c.capacityMB).toLocaleString()} MB</span>
        </div>
      </>
    );
  } else if (tip.kind === 'dl') {
    const d = tip.d;
    body = (
      <>
        <div className="tt-h" style={{ color: C.cyan }}>
          ⇣ Downlink allocation
        </div>
        <div className="tt-row">
          <span>Run</span>
          <span>{d.runId}</span>
        </div>
        <div className="tt-row">
          <span>Station</span>
          <span>{station(d.stationId)?.code ?? d.stationId}</span>
        </div>
        <div className="tt-row">
          <span>Window</span>
          <span>
            {hm(ep, d.startMin)}–{hm(ep, d.endMin)}
          </span>
        </div>
        <div className="tt-row">
          <span>Volume</span>
          <span>{Math.round(d.mb).toLocaleString()} MB</span>
        </div>
      </>
    );
  } else if (tip.kind === 'frozen') {
    body = (
      <>
        <div className="tt-h" style={{ color: C.violet }}>
          Frozen interval
        </div>
        <div style={{ fontSize: 11.5, color: C.muted, marginBottom: 4 }}>
          Plan #{tip.seq} cannot reach {satName(tip.satId)} until its next successful uplink. Until then it executes the previous manifest.
        </div>
        <div className="tt-row">
          <span>Replan computed</span>
          <span>{hm(ep, tip.from)}</span>
        </div>
        <div className="tt-row">
          <span>Uplink (AOS)</span>
          <span>{hm(ep, tip.to)}</span>
        </div>
      </>
    );
  }
  return (
    <div className="tooltip" style={style}>
      {body}
    </div>
  );
}
