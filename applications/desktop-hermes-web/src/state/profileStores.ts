// Per-profile zustand stores (PLAN.md §10/§11). One store instance per
// profile id — NEVER a shared store holding another profile's data. Switching
// profile switches the store instance; `clearProfileStores` drops a profile's
// in-memory state on sign-out. UI chrome state (theme, layout) stays in the
// single `uiStore.ts`; all DATA lives here, keyed by profile.

import { create } from "zustand";
import type { StoreApi, UseBoundStore } from "zustand";

import type { CronJob, SessionListEntry } from "../api/types";

interface SessionDataState {
  sessions: SessionListEntry[];
  activeSessionId: string | null;
  setSessions: (sessions: SessionListEntry[]) => void;
  setActiveSessionId: (id: string | null) => void;
  upsertSession: (entry: SessionListEntry) => void;
  removeSession: (id: string) => void;
}

interface BotDataState {
  roster: unknown[];
  setRoster: (roster: unknown[]) => void;
}

interface CronDataState {
  jobs: CronJob[];
  setJobs: (jobs: CronJob[]) => void;
  upsertJob: (job: CronJob) => void;
  removeJob: (id: string) => void;
}

export interface ProfileDataStores {
  sessions: UseBoundStore<StoreApi<SessionDataState>>;
  bots: UseBoundStore<StoreApi<BotDataState>>;
  cron: UseBoundStore<StoreApi<CronDataState>>;
}

function createSessionStore() {
  return create<SessionDataState>()((set) => ({
    sessions: [],
    activeSessionId: null,
    setSessions: (sessions) => set({ sessions }),
    setActiveSessionId: (activeSessionId) => set({ activeSessionId }),
    upsertSession: (entry) =>
      set((state) => {
        const exists = state.sessions.some((s) => s.session_id === entry.session_id);
        return {
          sessions: exists
            ? state.sessions.map((s) => (s.session_id === entry.session_id ? entry : s))
            : [...state.sessions, entry],
        };
      }),
    removeSession: (id) =>
      set((state) => ({ sessions: state.sessions.filter((s) => s.session_id !== id) })),
  }));
}

function createBotStore() {
  return create<BotDataState>()((set) => ({
    roster: [],
    setRoster: (roster) => set({ roster }),
  }));
}

function createCronStore() {
  return create<CronDataState>()((set) => ({
    jobs: [],
    setJobs: (jobs) => set({ jobs }),
    upsertJob: (job) =>
      set((state) => {
        const id = job.id ?? job.job_id;
        const exists = state.jobs.some((j) => (j.id ?? j.job_id) === id);
        return {
          jobs: exists
            ? state.jobs.map((j) => ((j.id ?? j.job_id) === id ? job : j))
            : [...state.jobs, job],
        };
      }),
    removeJob: (id) =>
      set((state) => ({ jobs: state.jobs.filter((j) => (j.id ?? j.job_id) !== id) })),
  }));
}

const storesByProfile = new Map<string, ProfileDataStores>();

/** Get (creating on first use) the isolated data stores for one profile. */
export function getProfileStores(profileId: string): ProfileDataStores {
  let stores = storesByProfile.get(profileId);
  if (!stores) {
    stores = { sessions: createSessionStore(), bots: createBotStore(), cron: createCronStore() };
    storesByProfile.set(profileId, stores);
  }
  return stores;
}

/** Drop a profile's in-memory data stores (sign-out / profile delete). */
export function clearProfileStores(profileId: string): void {
  storesByProfile.delete(profileId);
}

/** Drop every profile's in-memory data stores (full sign-out). */
export function clearAllProfileStores(): void {
  storesByProfile.clear();
}
