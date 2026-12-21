// Phase 0 (selena-webapp-merge): TYPE-ONLY stub of the donor Electron
// main-process module (it reads node:fs/os + ipcMain at runtime).
// Only the MachineProfile type is imported by the renderer.
export interface MachineProfile {
  ageDays: number | null
  arch: string
  locale: string
  platform: NodeJS.Platform
  release: string
  username: string
}
