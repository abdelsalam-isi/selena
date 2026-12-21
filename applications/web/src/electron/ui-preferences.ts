// Phase 0 (selena-webapp-merge): TYPE-ONLY stub of the donor Electron
// main-process module (it reads node:fs/path at runtime). Only the two
// interfaces below are imported by the renderer; they are verbatim donor
// declarations.
export interface UiPreferencesSnapshot {
  exists: boolean
  generation?: string
  revision: number
  values: Record<string, string>
}

export interface UiPreferencesWrite {
  seed?: boolean
  values: Record<string, null | string>
}
