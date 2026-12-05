export const C = {
  bg0: '#070b14',
  bg1: '#0d1424',
  bg2: '#141d33',
  line: '#22304f',
  text: '#e6edf7',
  muted: '#8193b2',
  cyan: '#38d6ff',
  sun: '#ffc857',
  eclipse: '#1b2440',
  green: '#3ddc97',
  amber: '#ffb020',
  red: '#ff5c7a',
  violet: '#9b7bff',
} as const;

// 8 distinct, slightly desaturated hues for job blocks.
export const JOB_COLORS = ['#5b9cf5', '#e07fb8', '#57c7a7', '#e3a65c', '#a88bf0', '#d6d062', '#ef7d6d', '#62c2e0'];

export const jobColor = (i: number | undefined) => JOB_COLORS[(((i ?? 0) % 8) + 8) % 8];
