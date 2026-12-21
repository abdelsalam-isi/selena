import { create } from "zustand";

export type InterfaceMode = "simple" | "advanced";
export type LayoutTemplate = "default" | "basic" | "focus" | "terminal-deck" | "quad";
export type SidebarTab = "sessions" | "bots";
export type RightRailTab = "files" | "terminal" | "git-review";
export type Language = "en" | "ar";

interface UiState {
  interfaceMode: InterfaceMode;
  language: Language;
  layoutTemplate: LayoutTemplate;
  paletteOpen: boolean;
  profileId: string | null;
  rightRailTab: RightRailTab;
  sidebarTab: SidebarTab;
  setInterfaceMode: (mode: InterfaceMode) => void;
  setLanguage: (language: Language) => void;
  setLayoutTemplate: (template: LayoutTemplate) => void;
  setPaletteOpen: (open: boolean) => void;
  setRightRailTab: (tab: RightRailTab) => void;
  setSidebarTab: (tab: SidebarTab) => void;
}

// One store per profile in later phases (PLAN.md §10); foundation keeps a
// single UI store with no shared data — profileId is null until profiles land.
export const useUiStore = create<UiState>()((set) => ({
  interfaceMode: "advanced",
  language: "en",
  layoutTemplate: "default",
  paletteOpen: false,
  profileId: null,
  rightRailTab: "files",
  sidebarTab: "sessions",
  setInterfaceMode: (mode) => set({ interfaceMode: mode }),
  setLanguage: (language) => set({ language }),
  setLayoutTemplate: (template) => set({ layoutTemplate: template }),
  setPaletteOpen: (open) => set({ paletteOpen: open }),
  setRightRailTab: (tab) => set({ rightRailTab: tab }),
  setSidebarTab: (tab) => set({ sidebarTab: tab }),
}));
