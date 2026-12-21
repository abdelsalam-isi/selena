// Phase 1 fast path — canonical import path for the chat route.
// The implementation lives in @/lib/selena/phase1 (shared with
// POST /api/v1/chat); this module only re-exports it so the route
// and the integration map (§5a #1) name the same file.
export {
  PHASE1_BASE,
  PHASE1_MODEL,
  SELENA_FAST_SYSTEM,
  exchangePhase1Token,
  runPhase1Turn,
  tryCancelPhase1Turn,
  getPhase1Run,
  type RunPhase1TurnOpts,
} from "@/lib/selena/phase1";
export { isPhase1Eligible, PHASE1_MAX_CHARS, type Phase1EligibilityInput, type Phase1Eligibility } from "@/lib/selena/phase1-eligibility";
