import { memo } from 'react';
import { HORIZON_MIN } from '../../state/clock';
import { C } from '../../lib/colors';
import { hm } from '../../lib/time';

export interface RefLine {
  value: number;
  label: string;
  color: string;
  dash?: string;
}

interface Props {
  values: number[] | undefined;
  color: string;
  min: number;
  max: number;
  refLines: RefLine[];
  now: number;
  epoch: string;
  unit: string;
  height?: number;
  fill?: boolean;
  step?: boolean;
  overlay?: number[]; // e.g. active plan when viewing proposal
}

const W = 360;
const PAD_L = 30;
const PAD_R = 6;
const PAD_T = 6;
const PAD_B = 16;

function path(vals: number[], X: (i: number) => number, Y: (v: number) => number, step: boolean) {
  let d = '';
  const stride = vals.length > 800 ? 2 : 1;
  let prevY = 0;
  for (let i = 0; i < vals.length; i += stride) {
    const x = X(i).toFixed(1);
    const y = Y(vals[i]);
    if (i === 0) d += `M${x},${y.toFixed(1)}`;
    else if (step) d += `L${x},${prevY.toFixed(1)}L${x},${y.toFixed(1)}`;
    else d += `L${x},${y.toFixed(1)}`;
    prevY = y;
  }
  return d;
}

const Static = memo(function Static({ values, color, min, max, refLines, epoch, unit, height = 96, fill, step, overlay }: Omit<Props, 'now'>) {
  const H = height;
  const X = (i: number) => PAD_L + (i / HORIZON_MIN) * (W - PAD_L - PAD_R);
  const Y = (v: number) => PAD_T + (1 - (Math.max(min, Math.min(max, v)) - min) / (max - min)) * (H - PAD_T - PAD_B);
  const ticks = [min, (min + max) / 2, max];
  const d = values && values.length ? path(values, X, Y, !!step) : '';
  return (
    <g>
      <defs>
        <linearGradient id={`g-${color.replace('#', '')}`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity={0.28} />
          <stop offset="1" stopColor={color} stopOpacity={0} />
        </linearGradient>
      </defs>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={PAD_L} x2={W - PAD_R} y1={Y(t)} y2={Y(t)} stroke={C.line} strokeOpacity={0.6} />
          <text x={PAD_L - 4} y={Y(t) + 3} textAnchor="end">
            {Math.round(t)}
          </text>
        </g>
      ))}
      {[0, 360, 720, 1080, 1440].map((t) => (
        <text key={t} x={X(t)} y={H - 3} textAnchor={t === 0 ? 'start' : t === 1440 ? 'end' : 'middle'}>
          {hm(epoch, t)}
        </text>
      ))}
      {refLines.map((r) => (
        <g key={r.label}>
          <line x1={PAD_L} x2={W - PAD_R} y1={Y(r.value)} y2={Y(r.value)} stroke={r.color} strokeDasharray={r.dash ?? '4 3'} strokeOpacity={0.85} />
          <text x={W - PAD_R - 2} y={Y(r.value) - 3} textAnchor="end" style={{ fill: r.color }}>
            {r.label}
          </text>
        </g>
      ))}
      {overlay && overlay.length > 0 && <path d={path(overlay, X, Y, !!step)} fill="none" stroke={C.muted} strokeOpacity={0.6} strokeDasharray="3 2" strokeWidth={1} />}
      {d && fill && <path d={`${d}L${X(values!.length - 1)},${Y(min)}L${X(0)},${Y(min)}Z`} fill={`url(#g-${color.replace('#', '')})`} />}
      {d && <path d={d} fill="none" stroke={color} strokeWidth={1.4} />}
      <text x={PAD_L + 4} y={PAD_T + 18} style={{ fill: '#56688a' }}>
        {unit}
      </text>
    </g>
  );
});

export function SeriesChart(p: Props) {
  const H = p.height ?? 96;
  const X = (t: number) => PAD_L + (t / HORIZON_MIN) * (W - PAD_L - PAD_R);
  const v = p.values?.[Math.max(0, Math.min((p.values?.length ?? 1) - 1, Math.round(p.now)))];
  const Y = (val: number) => PAD_T + (1 - (Math.max(p.min, Math.min(p.max, val)) - p.min) / (p.max - p.min)) * (H - PAD_T - PAD_B);
  const { now, ...rest } = p;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto' }}>
      <Static {...rest} />
      <line x1={X(now)} x2={X(now)} y1={PAD_T} y2={H - PAD_B} stroke={C.cyan} strokeWidth={1.2} />
      {v !== undefined && <circle cx={X(now)} cy={Y(v)} r={3} fill={p.color} stroke="#fff" strokeWidth={1} />}
    </svg>
  );
}
