// Survey fix (2026-11-11, Phase A candidate) — pure-logic unit test.
// Pattern: compiled with the repo's own tsc, run in node (same as
// src/lib/selena/eligibility.test.ts). Run: see run-survey-fix-tests.sh.
// Covers the task's test list (a)–(f) at the pure-logic level; the
// route/HTTP level is covered by survey-fix-e2e.py (staging dev server).
import {
  createdAtMsSql,
  isPreLaunchUsage,
  evaluateSurveyGate,
  isTurnInFlight,
  validateSurveySubmit,
  snoozeUntilFrom,
  impressionDay,
  launchAtMs,
  toEpochMs,
  SURVEY_INTENT_PENDING,
  type GateInput,
} from "./survey-gate-logic";

let passed = 0;
let failed = 0;
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) {
    passed++;
    console.log(`[PASS] ${name}`);
  } else {
    failed++;
    console.log(`[FAIL] ${name} -> got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  }
}

const LAUNCH_ISO = "2026-11-04T16:15:34.097Z";
const LAUNCH_MS = launchAtMs(LAUNCH_ISO);
const H = 3600 * 1000;

// ── (a) epoch-ms comparison: exact values from the analysis report ──
check("launch epoch is 1793808934097", LAUNCH_MS, 1793808934097);
check("post-launch ms 1794286073698 is NOT pre-launch", isPreLaunchUsage(1794286073698, LAUNCH_MS), false);
check("pre-launch ms 1762268134097 IS pre-launch", isPreLaunchUsage(1762268134097, LAUNCH_MS), true);
check("ISO 2026-11-03 pre-launch", isPreLaunchUsage(Date.parse("2026-11-03T10:00:00Z"), LAUNCH_MS), true);
check("ISO 2026-11-05 post-launch", isPreLaunchUsage(Date.parse("2026-11-05T10:00:00Z"), LAUNCH_MS), false);
check("exactly at launch is NOT pre-launch", isPreLaunchUsage(LAUNCH_MS, LAUNCH_MS), false);
check("1ms before launch IS pre-launch", isPreLaunchUsage(LAUNCH_MS - 1, LAUNCH_MS), true);
// The old buggy comparison, on the same post-launch value, said "prior":
check(
  "OLD substr bug misclassifies post-launch ms as prior",
  String(1794286073698).slice(0, 19) < "2026-11-04T16:15:34",
  true,
);
check(
  "OLD substr bug misclassifies pre-launch ms as prior (indistinguishable)",
  String(1762268134097).slice(0, 19) < "2026-11-04T16:15:34",
  true,
);
// The SQL fragment itself: numeric normalization, no substr anywhere.
const frag = createdAtMsSql('"createdAt"');
check("SQL fragment normalizes integers", frag.includes("typeof(\"createdAt\")"), true);
check("SQL fragment normalizes ISO via unixepoch subsec", frag.includes('unixepoch("createdAt", \'subsec\')'), true);
check("SQL fragment handles digit-text epoch-ms", frag.includes("1000000000000"), true);
check("SQL fragment has no substr", frag.includes("substr"), false);

// ── (b) gate: >=10 msgs + done reply + >=24h ──
const base: GateInput = {
  completed: false,
  hasPriorUsage: false,
  userMessageCount: 12,
  hasDoneReply: true,
  firstSessionAgeMs: 25 * H,
  lastTurnStatus: "done",
  snoozedUntilMs: null,
  hasSatisfactionOnly: false,
  nowMs: 1794000000000,
};
function gate(over: Partial<GateInput>) {
  const d = evaluateSurveyGate({ ...base, ...over });
  return { show: d.show, reason: d.reason, variant: d.variant, missing: d.gating.missing };
}
check("b1 new user, bars met -> satisfaction-only", gate({}), {
  show: true,
  reason: "satisfaction",
  variant: "satisfaction",
  missing: [],
});
check("b2 exactly 10 msgs -> show", gate({ userMessageCount: 10 }).show, true);
check("b3 9 msgs -> gated", gate({ userMessageCount: 9 }), {
  show: false,
  reason: "gated",
  variant: null,
  missing: ["min_messages"],
});
check("b4 no done reply -> gated", gate({ hasDoneReply: false }).missing, ["done_reply"]);
check("b5 age 23h -> gated", gate({ firstSessionAgeMs: 23 * H }).missing, ["min_age_24h"]);
check("b6 age exactly 24h -> show", gate({ firstSessionAgeMs: 24 * H }).show, true);
check("b7 no sessions at all -> gated", gate({ userMessageCount: 0, hasDoneReply: false, firstSessionAgeMs: null }).reason, "gated");
// ── (f) defer after failed/cancelled turns ──
check("f1 last turn failed -> defer_after_failure", gate({ lastTurnStatus: "failed" }), {
  show: false,
  reason: "defer_after_failure",
  variant: null,
  missing: [],
});
check("f2 last turn cancelled -> defer_after_failure", gate({ lastTurnStatus: "cancelled" }).reason, "defer_after_failure");
check("f3 no assistant reply yet in newest session, done exists -> show", gate({ lastTurnStatus: null }).show, true);
// ── snooze / completed ──
check("snoozed until future -> snoozed", gate({ snoozedUntilMs: 1794000000000 + 1000 }).reason, "snoozed");
check("expired snooze -> show again", gate({ snoozedUntilMs: 1794000000000 - 1000 }).show, true);
check("completed beats everything", gate({ completed: true, lastTurnStatus: "failed", snoozedUntilMs: 1794000000000 + 1000 }).reason, "completed");
// ── (d) Q5 split / variant decision ──
check("d1 prior user, bars met -> full/prior", gate({ hasPriorUsage: true }), {
  show: true,
  reason: "prior",
  variant: "full",
  missing: [],
});
check("d2 new user, 8 days -> full/sustained", gate({ firstSessionAgeMs: 8 * 24 * H }), {
  show: true,
  reason: "sustained",
  variant: "full",
  missing: [],
});
check("d3 pending + new + 25h -> awaiting_intent", gate({ hasSatisfactionOnly: true }), {
  show: false,
  reason: "awaiting_intent",
  variant: null,
  missing: ["intent_window"],
});
check("d4 pending + prior -> intent_followup", gate({ hasSatisfactionOnly: true, hasPriorUsage: true }), {
  show: true,
  reason: "sustained",
  variant: "intent_followup",
  missing: [],
});
check("d5 pending + new + 8d -> intent_followup", gate({ hasSatisfactionOnly: true, firstSessionAgeMs: 8 * 24 * H }).variant, "intent_followup");
check("d6 pending + failed last turn -> defer wins", gate({ hasSatisfactionOnly: true, hasPriorUsage: true, lastTurnStatus: "failed" }).reason, "defer_after_failure");
// ── (c) never pops mid-task ──
check(
  "c1 streaming assistant -> in flight",
  isTurnInFlight({ c1: [{ role: "user" }, { role: "assistant", status: "streaming" }] }),
  true,
);
check(
  "c2 waiting assistant -> in flight",
  isTurnInFlight({ c1: [{ role: "assistant", status: "waiting" }] }),
  true,
);
check(
  "c3 done assistant only -> not in flight",
  isTurnInFlight({ c1: [{ role: "user" }, { role: "assistant", status: "done" }] }),
  false,
);
check("c4 empty -> not in flight", isTurnInFlight({}), false);
check(
  "c5 user message marked streaming does not count",
  isTurnInFlight({ c1: [{ role: "user", status: "streaming" }] }),
  false,
);
// ── (d) submit validation ──
const fullBody = {
  benefited: "yes",
  taskDone: "yes",
  hadProblem: "no",
  testimonialAnswer: "no",
  subscriptionIntent: "thinking",
};
const vFull = validateSurveySubmit(fullBody);
check("d-sub1 full valid", vFull.ok && vFull.kind === "full", true);
const vSat = validateSurveySubmit({
  benefited: "yes",
  taskDone: "partial",
  hadProblem: "no",
  testimonialAnswer: "no",
});
check(
  "d-sub2 satisfaction-only valid (no Q5 key)",
  vSat.ok && vSat.kind === "satisfaction_only" && vSat.subscriptionIntent === null,
  true,
);
const vNullQ5 = validateSurveySubmit({ ...fullBody, subscriptionIntent: null });
check(
  "d-sub3 satisfaction-only with explicit null Q5 (key present, value null)",
  vNullQ5.ok && vNullQ5.kind === "satisfaction_only",
  true,
);
const vIntent = validateSurveySubmit({ subscriptionIntent: "interested" });
check("d-sub4 intent-only valid", vIntent.ok && vIntent.kind === "intent_only", true);
check("d-sub5 intent-only bad value -> 400", validateSurveySubmit({ subscriptionIntent: "maybe" }).ok, false);
check(
  "d-sub6 full with invalid Q5 value -> 400",
  validateSurveySubmit({ ...fullBody, subscriptionIntent: "maybe" }).ok,
  false,
);
check(
  "d-sub7 Q3=yes without problem text -> 400",
  validateSurveySubmit({ ...fullBody, hadProblem: "yes", problemText: "  " }).ok,
  false,
);
check(
  "d-sub8 Q3=yes with text -> ok",
  validateSurveySubmit({ ...fullBody, hadProblem: "yes", problemText: "bug" }).ok,
  true,
);
check(
  "d-sub9 Q4=yes without testimonial -> 400",
  validateSurveySubmit({ ...fullBody, testimonialAnswer: "yes", testimonial: "" }).ok,
  false,
);
check("d-sub10 Q1-Q3 only -> 400", validateSurveySubmit({ benefited: "yes", taskDone: "yes", hadProblem: "no" }).ok, false);
check("d-sub11 empty body -> 400", validateSurveySubmit({}).ok, false);
check("d-sub12 Q5 + Q1 only -> 400", validateSurveySubmit({ benefited: "yes", subscriptionIntent: "no" }).ok, false);
check("d-sub13 pending sentinel constant", SURVEY_INTENT_PENDING, "pending");
// ── (e) snooze + impression day ──
check("e1 snooze is now+7d", snoozeUntilFrom(1000), 1000 + 7 * 24 * 3600 * 1000);
check("e2 impression day slices UTC date", impressionDay("2026-11-11T00:30:00.000Z"), "2026-11-11");
// ── (a2) toEpochMs: Prisma raw ints arrive as BigInt ──
check("a2 BigInt -> number", toEpochMs(1794286073698n), 1794286073698);
check("a2 number passes through", toEpochMs(1794286073698), 1794286073698);
check("a2 digit string -> number", toEpochMs("1794286073698"), 1794286073698);
check("a2 null -> null", toEpochMs(null), null);
check("a2 undefined -> null", toEpochMs(undefined), null);
check("a2 NaN -> null", toEpochMs(NaN), null);
check("a2 garbage string -> null", toEpochMs("not-a-date"), null);

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed === 0 ? 0 : 1;
