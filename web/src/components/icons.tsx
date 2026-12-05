import type { SVGProps } from 'react';

type P = SVGProps<SVGSVGElement>;
const base = (p: P) => ({
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.5,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  ...p,
});

export const Play = (p: P) => (
  <svg {...base(p)}>
    <path d="M4.5 3.2v9.6L12.5 8z" fill="currentColor" stroke="none" />
  </svg>
);
export const Pause = (p: P) => (
  <svg {...base(p)}>
    <rect x="4" y="3.2" width="2.6" height="9.6" rx="0.6" fill="currentColor" stroke="none" />
    <rect x="9.4" y="3.2" width="2.6" height="9.6" rx="0.6" fill="currentColor" stroke="none" />
  </svg>
);
export const Sun = (p: P) => (
  <svg {...base(p)}>
    <circle cx="8" cy="8" r="2.8" fill="currentColor" stroke="none" />
    <path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1" />
  </svg>
);
export const Eclipse = (p: P) => (
  <svg {...base(p)}>
    <circle cx="8" cy="8" r="5.5" />
    <path d="M8 2.5a5.5 5.5 0 0 0 0 11z" fill="currentColor" stroke="none" />
  </svg>
);
export const Antenna = (p: P) => (
  <svg {...base(p)}>
    <path d="M5 11.5 8 6l3 5.5M6 9.6h4" />
    <path d="M4.2 4.2a5.4 5.4 0 0 1 7.6 0M5.9 5.6a3 3 0 0 1 4.2 0" />
    <path d="M4 14h8" />
  </svg>
);
export const AntennaOff = (p: P) => (
  <svg {...base(p)}>
    <path d="M5 11.5 8 6l3 5.5M4 14h8" />
    <path d="M3 3l10 10" />
  </svg>
);
export const Reset = (p: P) => (
  <svg {...base(p)}>
    <path d="M2.8 8a5.2 5.2 0 1 0 1.6-3.8" />
    <path d="M2.5 2.5v3.2h3.2" />
  </svg>
);
export const Check = (p: P) => (
  <svg {...base(p)}>
    <path d="m3.5 8.5 3 3 6-7" />
  </svg>
);
export const Cross = (p: P) => (
  <svg {...base(p)}>
    <path d="m4.5 4.5 7 7M11.5 4.5l-7 7" />
  </svg>
);
export const Bolt = (p: P) => (
  <svg {...base(p)}>
    <path d="M9 1.8 3.8 9h4l-1 5.2L12.2 7h-4z" fill="currentColor" stroke="none" />
  </svg>
);
export const Cpu = (p: P) => (
  <svg {...base(p)}>
    <rect x="4" y="4" width="8" height="8" rx="1.2" />
    <path d="M6 1.8V4M10 1.8V4M6 12v2.2M10 12v2.2M1.8 6H4M1.8 10H4M12 6h2.2M12 10h2.2" />
  </svg>
);
export const Download = (p: P) => (
  <svg {...base(p)}>
    <path d="M8 2.5v8M4.8 7.5 8 10.7l3.2-3.2M3 13.5h10" />
  </svg>
);
export const Webhook = (p: P) => (
  <svg {...base(p)}>
    <circle cx="4.5" cy="11.5" r="1.8" />
    <circle cx="11.5" cy="11.5" r="1.8" />
    <circle cx="8" cy="4.5" r="1.8" />
    <path d="M6.3 11.5h3.4M7 6.2 5.4 9.8M9 6.2l1.6 3.6" />
  </svg>
);
export const Upload = (p: P) => (
  <svg {...base(p)}>
    <path d="M8 13.5v-8M4.8 8.5 8 5.3l3.2 3.2M3 2.5h10" />
  </svg>
);
export const Signature = (p: P) => (
  <svg {...base(p)}>
    <path d="M2 12c2-1 3-6 4.5-6S6 11 8 11s2-3 3.5-3 1.5 2 2.5 2" />
    <path d="M2 14.2h12" />
  </svg>
);
export const Alert = (p: P) => (
  <svg {...base(p)}>
    <path d="M8 2 14.5 13.5h-13z" />
    <path d="M8 6.5v3.2M8 11.6v.1" />
  </svg>
);
export const Plus = (p: P) => (
  <svg {...base(p)}>
    <path d="M8 3v10M3 8h10" />
  </svg>
);
export const Trash = (p: P) => (
  <svg {...base(p)}>
    <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 9h5.8l.6-9" />
  </svg>
);
export const ChevronLeft = (p: P) => (
  <svg {...base(p)}>
    <path d="m10 3.5-4.5 4.5 4.5 4.5" />
  </svg>
);
export const Chevron = (p: P) => (
  <svg {...base(p)}>
    <path d="m6 3.5 4.5 4.5L6 12.5" />
  </svg>
);
export const Panel = (p: P) => (
  <svg {...base(p)}>
    <rect x="2" y="3" width="12" height="10" rx="1.5" />
    <path d="M10 3v10" />
  </svg>
);
export const Target = (p: P) => (
  <svg {...base(p)}>
    <circle cx="8" cy="8" r="5" />
    <circle cx="8" cy="8" r="1.6" fill="currentColor" stroke="none" />
  </svg>
);

export function BrandMark(p: P) {
  return (
    <svg viewBox="0 0 32 32" {...p}>
      <defs>
        <radialGradient id="bm-g" cx="0.4" cy="0.35" r="0.7">
          <stop offset="0" stopColor="#9eeaff" />
          <stop offset="1" stopColor="#1689b3" />
        </radialGradient>
      </defs>
      <circle cx="16" cy="16" r="7" fill="url(#bm-g)" />
      <ellipse cx="16" cy="16" rx="14" ry="5.5" fill="none" stroke="#38d6ff" strokeWidth="1.6" transform="rotate(-28 16 16)" opacity="0.9" />
      <circle cx="27.2" cy="10.2" r="2.2" fill="#fff" />
    </svg>
  );
}
