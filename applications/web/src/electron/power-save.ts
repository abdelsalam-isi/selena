// Phase 0 (selena-webapp-merge): TYPE + pure-value stub of the donor
// Electron main-process module (it drives powerSaveBlocker at runtime).
// Only KeepAwakeMode, DEFAULT_KEEP_AWAKE_MODE and parseKeepAwakeMode are
// imported by the renderer (store/keep-awake.ts); the declarations below
// are verbatim donor code.
export type KeepAwakeMode = 'always' | 'off' | 'while-working'

const KEEP_AWAKE_MODES: readonly KeepAwakeMode[] = ['off', 'while-working', 'always']

export const DEFAULT_KEEP_AWAKE_MODE: KeepAwakeMode = 'while-working'

export function parseKeepAwakeMode(value: unknown): KeepAwakeMode | null {
  if (value === true) {
    return 'always'
  }

  if (value === false) {
    return 'off'
  }

  return typeof value === 'string' && (KEEP_AWAKE_MODES as readonly string[]).includes(value)
    ? (value as KeepAwakeMode)
    : null
}
