import { create } from 'zustand';
import { api, type AppState, type JobTemplate, type TracksResponse, type VerifyResult } from '../api';
import { clock } from './clock';

export type DrawerTab = 'sat' | 'jobs' | 'disrupt' | 'events';
export type Zoom = 6 | 12 | 24;

export interface RunRef {
  runId: string;
  source: 'active' | 'proposal';
}

interface Store {
  state: AppState | null;
  tracks: TracksResponse | null;
  verify: VerifyResult | null;
  templates: JobTemplate[];
  loadError: string | null;
  busy: boolean;
  actionError: string | null;

  selectedSat: string | null;
  tab: DrawerTab;
  selectedRun: RunRef | null;
  showProposal: boolean;
  zoom: Zoom;
  drawerOpen: boolean; // only relevant on narrow screens
  lastAction: string | null; // e.g. "job:<name>" so tabs can show result cards

  init: () => Promise<void>;
  refresh: () => Promise<void>;
  selectSat: (id: string | null) => void;
  setTab: (t: DrawerTab) => void;
  openRun: (r: RunRef | null) => void;
  setShowProposal: (v: boolean) => void;
  setZoom: (z: Zoom) => void;
  setDrawerOpen: (v: boolean) => void;
  clearActionError: () => void;

  submitJob: (yaml: string) => Promise<boolean>;
  deleteJob: (name: string) => Promise<void>;
  missNextPass: (satId: string) => Promise<void>;
  stationOutage: (stationId: string, hours: number) => Promise<void>;
  approve: () => Promise<void>;
  discard: () => Promise<void>;
  reset: () => Promise<void>;
}

export const useStore = create<Store>((set, get) => {
  const loadVerify = () =>
    api
      .verify()
      .then((v) => set({ verify: v }))
      .catch(() => set({ verify: null }));

  const mutate = async (label: string, fn: () => Promise<AppState>): Promise<boolean> => {
    set({ busy: true, actionError: null });
    try {
      const st = await fn();
      set((s) => ({
        state: st,
        busy: false,
        lastAction: label,
        showProposal: st.proposal ? s.showProposal : false,
      }));
      void loadVerify();
      return true;
    } catch (e) {
      set({ busy: false, actionError: e instanceof Error ? e.message : String(e) });
      return false;
    }
  };

  return {
    state: null,
    tracks: null,
    verify: null,
    templates: [],
    loadError: null,
    busy: false,
    actionError: null,
    selectedSat: null,
    tab: 'sat',
    selectedRun: null,
    showProposal: false,
    zoom: 12,
    drawerOpen: false,
    lastAction: null,

    init: async () => {
      try {
        const [st, tr] = await Promise.all([api.state(), api.tracks()]);
        set({
          state: st,
          tracks: tr,
          loadError: null,
          selectedSat: get().selectedSat ?? st.satellites[0]?.id ?? null,
        });
        void loadVerify();
        api
          .templates()
          .then((t) => set({ templates: t }))
          .catch(() => undefined);
      } catch (e) {
        set({ loadError: e instanceof Error ? e.message : String(e) });
      }
    },
    refresh: async () => {
      try {
        set({ state: await api.state() });
      } catch {
        /* ignore */
      }
    },

    selectSat: (id) => set({ selectedSat: id }),
    setTab: (t) => set({ tab: t, drawerOpen: true }),
    openRun: (r) => set(r ? { selectedRun: r, tab: 'jobs', drawerOpen: true } : { selectedRun: null }),
    setShowProposal: (v) => set({ showProposal: v }),
    setZoom: (z) => set({ zoom: z }),
    setDrawerOpen: (v) => set({ drawerOpen: v }),
    clearActionError: () => set({ actionError: null }),

    submitJob: (yaml) => mutate('job', () => api.submitJob(yaml, clock.now)),
    deleteJob: async (name) => {
      await mutate('deleteJob', () => api.deleteJob(name, clock.now));
    },
    missNextPass: async (satId) => {
      if (await mutate('disruption', () => api.missNextPass(satId, clock.now))) set({ showProposal: true });
    },
    stationOutage: async (stationId, hours) => {
      if (await mutate('disruption', () => api.stationOutage(stationId, hours, clock.now))) set({ showProposal: true });
    },
    approve: async () => {
      if (await mutate('approve', () => api.approve(clock.now))) set({ showProposal: false, selectedRun: null });
    },
    discard: async () => {
      if (await mutate('discard', () => api.discard())) set({ showProposal: false, selectedRun: null });
    },
    reset: async () => {
      if (await mutate('reset', () => api.reset())) {
        set({ showProposal: false, selectedRun: null });
        clock.setNow(0);
        clock.setSpeed(60);
        clock.setPlaying(true);
      }
    },
  };
});

/** The plan currently rendered on timeline/charts (proposal when toggled). */
export function useDisplayPlan() {
  return useStore((s) => (s.showProposal && s.state?.proposal ? s.state.proposal : s.state?.activePlan ?? null));
}
