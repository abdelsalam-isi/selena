// Phase 0 (selena-webapp-merge): TYPE-ONLY stub of the donor Electron
// main-process module. The renderer (src/webapp/global.d.ts) imports only
// the ChallengeOutcome type; the runtime (BrowserWindow, challenge flow)
// never ships in the web tree.
export type ChallengeOutcome = 'done' | 'failed' | 'closed' | 'timeout' | 'refused' | 'error'
