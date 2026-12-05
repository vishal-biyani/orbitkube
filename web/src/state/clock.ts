// Client-owned sim clock. Kept outside React so the globe and cursor can read it
// every frame without re-rendering the component tree. React consumers subscribe
// at a throttled rate via useNow().
import { useEffect, useState, useSyncExternalStore } from 'react';

export const HORIZON_MIN = 1440;
export const SPEEDS = [1, 60, 300, 600] as const;
export type Speed = (typeof SPEEDS)[number];

interface ClockState {
  nowMin: number;
  playing: boolean;
  speed: Speed;
}

type Listener = () => void;

class SimClock {
  private s: ClockState = { nowMin: 0, playing: true, speed: 60 };
  private listeners = new Set<Listener>();
  private last = 0;
  private raf = 0;
  private snapshot: ClockState = { ...this.s };

  start() {
    if (this.raf) return;
    this.last = performance.now();
    const loop = (t: number) => {
      const dt = Math.min(0.25, (t - this.last) / 1000);
      this.last = t;
      if (this.s.playing) {
        let n = this.s.nowMin + (dt * this.s.speed) / 60;
        if (n >= HORIZON_MIN) {
          n = HORIZON_MIN;
          this.s.playing = false;
          this.emitControl();
        }
        this.s.nowMin = n;
      }
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  get now() {
    return this.s.nowMin;
  }
  get playing() {
    return this.s.playing;
  }
  get speed() {
    return this.s.speed;
  }

  setNow(n: number) {
    this.s.nowMin = Math.max(0, Math.min(HORIZON_MIN, n));
    this.emitControl();
  }
  setPlaying(p: boolean) {
    if (p && this.s.nowMin >= HORIZON_MIN) this.s.nowMin = 0;
    this.s.playing = p;
    this.emitControl();
  }
  toggle() {
    this.setPlaying(!this.s.playing);
  }
  setSpeed(sp: Speed) {
    this.s.speed = sp;
    this.emitControl();
  }

  // control (play/pause/speed/scrub) changes — rare
  subscribe = (l: Listener) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };
  getSnapshot = () => this.snapshot;
  private emitControl() {
    this.snapshot = { ...this.s };
    this.listeners.forEach((l) => l());
  }
}

export const clock = new SimClock();

/** Control state (playing/speed). Re-renders only on control changes. */
export function useClockControls() {
  return useSyncExternalStore(clock.subscribe, clock.getSnapshot);
}

/** Current nowMin sampled at `hz` (also updates immediately on scrub). */
export function useNow(hz = 10, quantum = 0): number {
  const q = (n: number) => (quantum > 0 ? Math.floor(n / quantum) * quantum : n);
  const [now, setNow] = useState(() => q(clock.now));
  useEffect(() => {
    const tick = () => setNow(q(clock.now));
    const id = window.setInterval(tick, 1000 / hz);
    const unsub = clock.subscribe(tick);
    return () => {
      window.clearInterval(id);
      unsub();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hz, quantum]);
  return now;
}
