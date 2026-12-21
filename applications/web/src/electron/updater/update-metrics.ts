// Phase 0 (selena-webapp-merge): TYPE-ONLY stub of the donor Electron
// main-process module (it reads node:fs/path at runtime).
// Only the UpdateRunReport type is imported by the renderer.
export type UpdateRunOutcome = 'success' | 'failed' | 'noop' | 'refused'
export type UpdateFailedStage = 'download' | 'verify' | 'apply' | 'restart' | 'other'
export interface UpdateRunReport {
  outcome: UpdateRunOutcome
  mechanism: string
  duration_ms: number
  failed_stage?: UpdateFailedStage
  from_commit_date?: number
}
