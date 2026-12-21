// ═══════════════════════════════════════════════════════════════════
// LAST200 — File-path stage instrumentation (worker A: fixes 1 + 4).
// Problem proven by the last-200 analysis: 83% of failed file-turns
// carry NULL engine and 70% NULL model, and 63.9% of ALL failed turns
// carry no diagnostic word — so the failing stage INSIDE the file
// path (upload vs extraction vs context vs model) is unprovable from
// turn records. The LAST100 fix coded errors on the main failure
// branches, but three gaps remained:
//   (a) upload-persistence failure was silent (saveUserFile returns
//       null, no marker anywhere);
//   (b) a turn that died before dispatch, or whose downstream failure
//       was a generic unknown, lost the file-stage information that
//       was already known in-memory (selectedFileFailures / attach
//       validation), so the row recorded a generic stage instead;
//   (c) two failure writes (stuck-stream healing, stale-stream
//       recovery) still wrote failed rows with NO engine at all, and
//       Hermes failure writes never updated Message.model, so a turn
//       that requested the default model kept model NULL on failure
//       even when Hermes had reported the executed model.
// Fix (no migration, no new column — same discipline as LAST100):
//   * a per-turn FileStageTracker travels with the turn (engine →
//     bridge). It records ONLY markers: mime category, byte length,
//     stage, outcome, class. NEVER file names, NEVER file contents,
//     NEVER user text. Names stay in the pre-existing in-memory /
//     user-facing notices only; the persisted tracker summary is
//     name-free by construction.
//   * on ANY turn failure, resolveTurnFailure() picks the code:
//     specific signal in the raw error wins (cancel first, then
//     quota/timeout/file/gateway/provider/tool — the existing
//     classifyTurnError rules); otherwise, when the turn already
//     recorded a file-stage failure and the downstream failure is
//     generic/unknown, the earliest file-stage failure is the code
//     (a generic downstream failure after a known file failure is
//     attributed to the file stage; a specific downstream signal
//     always overrides it, and the raw downstream error is still
//     kept in moaMeta on the Hermes path, so the attribution is
//     auditable, not a guess that hides evidence).
//   * codedFailureData() is the single shape for failure writes:
//     status failed + coded error + engine + model when a real model
//     string is known (omitted otherwise, so the row keeps the model
//     recorded at dispatch — never overwritten with null).
// Stage chain for a file turn:
//   file-upload (composer persistence) → file-extract (text/vision
//   extraction) → file-context (bytes/context assembly + bridge
//   attach validation) → file-model (model invocation: Hermes
//   submit/stream, provider, or tool — the error-code stage at model
//   time stays the specific hermes-submit / hermes-stream / provider
//   / tool stage, because that split is what the next measurement
//   needs; file-model is recorded as the tracker's `reached` stage).
// Pure module: no DB, no imports except turn-error — safe for routes,
// engine, hermes-agent, scheduler and turn-recovery alike.
// ═══════════════════════════════════════════════════════════════════
import {
  codeTurnError,
  classifyTurnError,
  type TurnErrorStage,
  type TurnErrorClass,
} from "./turn-error";

export type FileTurnStage = "file-upload" | "file-extract" | "file-context" | "file-model";

export const FILE_STAGE_ORDER: readonly FileTurnStage[] = [
  "file-upload",
  "file-extract",
  "file-context",
  "file-model",
];

/** One per-file marker: category + length + stage + outcome. No names, no content. */
export interface FileStageEntry {
  mime: string; // category only, e.g. "pdf" / "image" / "text" / "other"
  sizeBytes: number;
  stage: FileTurnStage;
  outcome: "ok" | "failed";
  cls?: TurnErrorClass;
}

export interface FileStageTracker {
  reached: FileTurnStage | null;
  failedAt: TurnErrorStage | null;
  failedCls: TurnErrorClass | null;
  files: FileStageEntry[];
  hasFiles: boolean;
}

export function createFileStageTracker(): FileStageTracker {
  return { reached: null, failedAt: null, failedCls: null, files: [], hasFiles: false };
}

function stageIndex(s: FileTurnStage): number {
  return FILE_STAGE_ORDER.indexOf(s);
}

/** Advance the furthest-reached stage (monotonic — never moves backwards). */
export function markFileStageReached(t: FileStageTracker, stage: FileTurnStage): void {
  t.hasFiles = true;
  if (t.reached === null || stageIndex(stage) > stageIndex(t.reached)) t.reached = stage;
}

/** Record one file's stage outcome. The FIRST failure is kept as failedAt (earliest cause). */
export function recordFileStage(
  t: FileStageTracker,
  stage: FileTurnStage,
  outcome: "ok" | "failed",
  mime: string,
  sizeBytes: number,
  cls?: TurnErrorClass,
): void {
  t.hasFiles = true;
  markFileStageReached(t, stage);
  t.files.push({
    mime: mimeCategory(mime),
    sizeBytes: Number.isFinite(sizeBytes) && sizeBytes >= 0 ? Math.floor(sizeBytes) : 0,
    stage,
    outcome,
    ...(cls ? { cls } : {}),
  });
  if (outcome === "failed" && t.failedAt === null) {
    // failedAt uses the error-code stage vocabulary: file-model never
    // fails as a stage itself (model failures keep their specific
    // hermes/provider/tool stage), so a file-model record cannot be
    // a first failure; guard anyway.
    t.failedAt = stage === "file-model" ? "hermes-stream" : (stage as TurnErrorStage);
    t.failedCls = cls ?? "unknown";
  }
}

/** Mime → coarse category for markers (never the raw mime string with parameters). */
export function mimeCategory(mime: string): string {
  const m = String(mime || "").toLowerCase().split(";")[0].trim();
  if (m === "application/pdf") return "pdf";
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("text/")) return "text";
  if (m === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") return "docx";
  if (m.startsWith("audio/")) return "audio";
  if (m.startsWith("video/")) return "video";
  return "other";
}

/** JSON-safe tracker summary for moaMeta (markers only, capped at 8 files like the bridge cap). */
export function fileStageSummary(t: FileStageTracker | null | undefined): Record<string, unknown> | null {
  if (!t || (!t.hasFiles && !t.failedAt)) return null;
  return {
    reached: t.reached,
    failedAt: t.failedAt,
    failedCls: t.failedCls,
    files: t.files.slice(0, 8).map((f) => ({
      mime: f.mime,
      sizeBytes: f.sizeBytes,
      stage: f.stage,
      outcome: f.outcome,
      ...(f.cls ? { cls: f.cls } : {}),
    })),
  };
}

/**
 * Resolve the failure code for a turn. Specific signal wins; a generic
 * (unknown) downstream failure after a recorded file-stage failure
 * attributes to that file stage; otherwise the existing fallback.
 * Cancel always wins (classifyTurnError returns it as specific).
 */
export function resolveTurnFailure(
  raw: string | null | undefined,
  fallbackStage: TurnErrorStage,
  tracker?: FileStageTracker | null,
): { stage: TurnErrorStage; cls: TurnErrorClass } {
  const c = classifyTurnError(raw, fallbackStage);
  if (c.cls !== "unknown") return c;
  if (c.stage === "tool") return c; // tool signal, even with an unknown class, is attribution
  if (tracker?.failedAt) return { stage: tracker.failedAt, cls: tracker.failedCls ?? "unknown" };
  return c;
}

/**
 * The single shape for Message failure writes. `model` is included
 * only when it is a real non-empty string; otherwise it is omitted
 * so the row keeps the model recorded at dispatch (never clobbered
 * to null on failure).
 */
export function codedFailureData(args: {
  stage: TurnErrorStage;
  cls: TurnErrorClass;
  message: string;
  engine: string;
  model?: string | null;
}): { status: "failed"; error: string; engine: string; model?: string } {
  const out: { status: "failed"; error: string; engine: string; model?: string } = {
    status: "failed",
    error: codeTurnError(args.stage, args.cls, args.message).slice(0, 500),
    engine: args.engine,
  };
  if (typeof args.model === "string" && args.model.trim()) out.model = args.model;
  return out;
}
