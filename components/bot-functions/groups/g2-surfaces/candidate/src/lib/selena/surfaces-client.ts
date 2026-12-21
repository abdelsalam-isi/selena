// Selena :3100 — Surfaces client (G2 completed, candidate — reads + writes).
//
// W39 — Surfaces. Frontend/interface ONLY: this module types the data
// Hermes serves and fetches it through the channel that already exists
// in the tree (`selenaApi.rpc("platform.call", ...)` — see
// src/lib/selena/client.ts:1185). It adds NO route handler, NO database
// access, NO backend logic of any kind to the web tree: Selena is
// frontend only; Hermes is the backend. The exact Hermes endpoint
// shapes this client expects are specified in CONTRACTS.md
// (~/workspace/muse-replication-program-20261110/parallel/surfaces/).
//
// OWNER ORDER 2026-11-11 ~02:36 EET: build the full Muse functions
// list (the earlier "owner build-or-not decision per surface" is
// ANSWERED by that order). This file is still a CANDIDATE; deploy is
// the parent's call, and the §36 gate + deploy ban still hold.
//
// Per-user rule: Hermes serves ONLY the signed-in caller's own items,
// from that caller's isolated workspace
// (/srv/selena-users/su_<caller>/workspace/{artifacts,feed,ideas}/).
// This client never asks for, and never renders, another user's items.

import { selenaApi } from "@/lib/selena/client";

// ─── Envelope (every Hermes surfaces response) ─────────────────────

export interface SurfacesErrorBody {
  code: string;
  message: string;
}

export interface SurfacesListEnvelope<T> {
  ok: true;
  items: T[];
  /** Opaque cursor for the next page; null when there is no next page. */
  next_cursor: string | null;
}

export interface SurfacesItemEnvelope<T> {
  ok: true;
  item: T;
}

export type SurfacesEnvelope<T> =
  | SurfacesListEnvelope<T>
  | SurfacesItemEnvelope<T>
  | { ok: false; error: SurfacesErrorBody };

export class SurfacesError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status = 0) {
    super(message);
    this.name = "SurfacesError";
    this.code = code;
    this.status = status;
  }
}

// ─── Artifact ─────────────────────────────────────────────────────

export type ArtifactKind = "text" | "markdown" | "image" | "file" | "html";

export interface ArtifactSummary {
  id: string;
  title: string;
  kind: ArtifactKind;
  summary: string;
  mime: string | null;
  size_bytes: number | null;
  created_at: string; // ISO 8601
  updated_at: string; // ISO 8601
  source_turn_id: string | null;
}

export interface Artifact extends ArtifactSummary {
  /**
   * Body for text/markdown kinds (Hermes caps at 200 KiB — CONTRACTS.md).
   * Null for image/file/html kinds, which render through content_url.
   */
  content_text: string | null;
  /**
   * Hermes-served URL for image/file/html kinds. A per-user path under
   * the caller's own workspace; never another user's path. The browser
   * never builds this URL itself.
   */
  content_url: string | null;
}

// ─── Feed ─────────────────────────────────────────────────────────

export type FeedKind = "digest" | "alert" | "summary";

export interface FeedItem {
  id: string;
  title: string;
  summary: string;
  kind: FeedKind;
  source_name: string;
  source_url: string | null;
  published_at: string; // ISO 8601
  read: boolean;
}

// ─── Ideas ────────────────────────────────────────────────────────

export type IdeaStatus =
  | "proposed"
  | "accepted"
  | "building"
  | "done"
  | "declined";

export type IdeaEffort = "small" | "medium" | "large";

export interface IdeaItem {
  id: string;
  title: string;
  rationale: string;
  status: IdeaStatus;
  effort: IdeaEffort | null;
  created_at: string; // ISO 8601
  /** Set once Hermes has built this idea into an artifact. */
  built_artifact_id: string | null;
}

// ─── Goals (G2, Function 11 — built from scratch in this candidate) ──
// Selena's OWN goals model; the Muse-app user_goal tools are this
// deployment's, not Selena's, and were NOT copied. Wire shapes follow
// CONTRACTS-EXT.md (G2 group dir). Progress/pace are computed by Hermes.
export type GoalStatus = "active" | "paused" | "done" | "abandoned";
export type GoalCategory =
  | "health" | "study" | "career" | "finance"
  | "personal" | "family" | "other";
export type GoalPace = "on_track" | "at_risk" | "behind" | "unknown";

export interface GoalMilestone {
  id: string;
  title: string;
  due: string | null;
  weight: number;
  done: boolean;
  done_at: string | null;
}

export interface GoalCheckIn {
  id: string;
  at: string;
  note: string;
  milestone_id: string | null;
}

export interface GoalItem {
  id: string;
  title: string;
  category: GoalCategory;
  status: GoalStatus;
  target_date: string | null;
  created_at: string;
  updated_at: string;
  milestones: GoalMilestone[];
  check_ins: GoalCheckIn[];
  progress: number;
  pace: GoalPace;
  milestones_done: number;
  milestones_total: number;
}

// ─── Library (G2, Function 12 — per-user collection index) ──────────
export type LibraryKind =
  | "document" | "image" | "audio" | "video" | "file" | "artifact" | "note";

export interface LibraryEntry {
  id: string;
  title: string;
  kind: LibraryKind;
  source: string;
  mime: string | null;
  size_bytes: number | null;
  created_at: string;
  tags: string[];
  content_url: string | null;
  origin: string;
}

// ─── Defensive parsing (Hermes data is untrusted input here) ──────

const GOAL_STATUSES: ReadonlySet<string> = new Set([
  "active", "paused", "done", "abandoned",
]);
const GOAL_CATEGORIES: ReadonlySet<string> = new Set([
  "health", "study", "career", "finance", "personal", "family", "other",
]);
const GOAL_PACES: ReadonlySet<string> = new Set([
  "on_track", "at_risk", "behind", "unknown",
]);
const LIBRARY_KINDS: ReadonlySet<string> = new Set([
  "document", "image", "audio", "video", "file", "artifact", "note",
]);

function asNumber(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function asStringArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

export function parseGoal(v: unknown): GoalItem | null {
  if (!isRecord(v)) return null;
  const id = asString(v.id);
  const title = asString(v.title);
  const category = asString(v.category);
  const status = asString(v.status);
  const pace = asString(v.pace);
  const createdAt = asString(v.created_at);
  const updatedAt = asString(v.updated_at);
  if (
    !id || !title || !category || !GOAL_CATEGORIES.has(category) ||
    !status || !GOAL_STATUSES.has(status) ||
    !pace || !GOAL_PACES.has(pace) || !createdAt || !updatedAt
  ) {
    return null;
  }
  const milestones: GoalMilestone[] = [];
  if (Array.isArray(v.milestones)) {
    for (const m of v.milestones) {
      if (!isRecord(m)) return null;
      const mid = asString(m.id);
      const mtitle = asString(m.title);
      if (!mid || !mtitle) return null; // malformed milestone rejects the goal
      milestones.push({
        id: mid,
        title: mtitle,
        due: asStringOrNull(m.due),
        weight: asNumber(m.weight, 1),
        done: asBool(m.done, false),
        done_at: asStringOrNull(m.done_at),
      });
    }
  }
  const checkIns: GoalCheckIn[] = [];
  if (Array.isArray(v.check_ins)) {
    for (const c of v.check_ins) {
      if (!isRecord(c)) return null;
      const cid = asString(c.id);
      const at = asString(c.at);
      if (!cid || !at) return null;
      checkIns.push({
        id: cid,
        at,
        note: asString(c.note) ?? "",
        milestone_id: asStringOrNull(c.milestone_id),
      });
    }
  }
  return {
    id,
    title,
    category: category as GoalCategory,
    status: status as GoalStatus,
    target_date: asStringOrNull(v.target_date),
    created_at: createdAt,
    updated_at: updatedAt,
    milestones,
    check_ins: checkIns,
    progress: asNumber(v.progress, 0),
    pace: pace as GoalPace,
    milestones_done: asNumber(v.milestones_done, 0),
    milestones_total: asNumber(v.milestones_total, 0),
  };
}

export function parseLibraryEntry(v: unknown): LibraryEntry | null {
  if (!isRecord(v)) return null;
  const id = asString(v.id);
  const title = asString(v.title);
  const kind = asString(v.kind);
  const source = asString(v.source);
  const createdAt = asString(v.created_at);
  if (!id || !title || !kind || !LIBRARY_KINDS.has(kind) || !source || !createdAt) {
    return null;
  }
  return {
    id,
    title,
    kind: kind as LibraryKind,
    source,
    mime: asStringOrNull(v.mime),
    size_bytes: asNumberOrNull(v.size_bytes),
    created_at: createdAt,
    tags: asStringArray(v.tags),
    content_url: asStringOrNull(v.content_url),
    origin: asString(v.origin) ?? source,
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function asString(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

function asStringOrNull(v: unknown): string | null {
  return v === null || v === undefined ? null : asString(v);
}

function asNumberOrNull(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function asBool(v: unknown, fallback: boolean): boolean {
  return typeof v === "boolean" ? v : fallback;
}

const ARTIFACT_KINDS: ReadonlySet<string> = new Set([
  "text",
  "markdown",
  "image",
  "file",
  "html",
]);
const FEED_KINDS: ReadonlySet<string> = new Set(["digest", "alert", "summary"]);
const IDEA_STATUSES: ReadonlySet<string> = new Set([
  "proposed",
  "accepted",
  "building",
  "done",
  "declined",
]);
const IDEA_EFFORTS: ReadonlySet<string> = new Set(["small", "medium", "large"]);

export function parseArtifactSummary(v: unknown): ArtifactSummary | null {
  if (!isRecord(v)) return null;
  const id = asString(v.id);
  const title = asString(v.title);
  const kind = asString(v.kind);
  const summary = asString(v.summary);
  const createdAt = asString(v.created_at);
  const updatedAt = asString(v.updated_at);
  if (!id || !title || !kind || !ARTIFACT_KINDS.has(kind) || summary === null) {
    return null;
  }
  if (!createdAt || !updatedAt) return null;
  return {
    id,
    title,
    kind: kind as ArtifactKind,
    summary,
    mime: asStringOrNull(v.mime),
    size_bytes: asNumberOrNull(v.size_bytes),
    created_at: createdAt,
    updated_at: updatedAt,
    source_turn_id: asStringOrNull(v.source_turn_id),
  };
}

export function parseArtifact(v: unknown): Artifact | null {
  const base = parseArtifactSummary(v);
  if (!base || !isRecord(v)) return null;
  return {
    ...base,
    content_text: asStringOrNull(v.content_text),
    content_url: asStringOrNull(v.content_url),
  };
}

export function parseFeedItem(v: unknown): FeedItem | null {
  if (!isRecord(v)) return null;
  const id = asString(v.id);
  const title = asString(v.title);
  const summary = asString(v.summary);
  const kind = asString(v.kind);
  const sourceName = asString(v.source_name);
  const publishedAt = asString(v.published_at);
  if (
    !id ||
    !title ||
    summary === null ||
    !kind ||
    !FEED_KINDS.has(kind) ||
    !sourceName ||
    !publishedAt
  ) {
    return null;
  }
  return {
    id,
    title,
    summary,
    kind: kind as FeedKind,
    source_name: sourceName,
    source_url: asStringOrNull(v.source_url),
    published_at: publishedAt,
    read: asBool(v.read, false),
  };
}

export function parseIdeaItem(v: unknown): IdeaItem | null {
  if (!isRecord(v)) return null;
  const id = asString(v.id);
  const title = asString(v.title);
  const rationale = asString(v.rationale);
  const status = asString(v.status);
  const createdAt = asString(v.created_at);
  const effort = asStringOrNull(v.effort);
  if (
    !id ||
    !title ||
    rationale === null ||
    !status ||
    !IDEA_STATUSES.has(status) ||
    !createdAt
  ) {
    return null;
  }
  if (effort !== null && !IDEA_EFFORTS.has(effort)) return null;
  return {
    id,
    title,
    rationale,
    status: status as IdeaStatus,
    effort: effort as IdeaEffort | null,
    created_at: createdAt,
    built_artifact_id: asStringOrNull(v.built_artifact_id),
  };
}

// ─── Fetching (through the existing platform.call channel) ─────────

async function callSurfaces<T>(
  path: string,
  parseItem: (v: unknown) => T | null,
): Promise<{ items: T[]; nextCursor: string | null }> {
  const raw: unknown = await selenaApi.rpc("platform.call", {
    service: "surfaces",
    path,
    method: "GET",
  });
  if (!isRecord(raw)) {
    throw new SurfacesError("bad_response", "الرد غير مفهوم — حاول مرة أخرى.");
  }
  if (raw.ok === false) {
    const err = isRecord(raw.error) ? raw.error : null;
    const code = asString(err?.code) ?? "unknown";
    const message = asString(err?.message) ?? "تعذّر تحميل القائمة.";
    // User-facing text stays plain Arabic; no technical details leak.
    throw new SurfacesError(code, message);
  }
  const itemsRaw = Array.isArray(raw.items) ? raw.items : null;
  if (itemsRaw === null) {
    throw new SurfacesError("bad_response", "الرد غير مفهوم — حاول مرة أخرى.");
  }
  const items: T[] = [];
  for (const row of itemsRaw) {
    const parsed = parseItem(row);
    if (parsed !== null) items.push(parsed);
  }
  const nextCursor = asStringOrNull(raw.next_cursor);
  return { items, nextCursor };
}

async function callSurfaceItem<T>(
  path: string,
  parseItem: (v: unknown) => T | null,
): Promise<T> {
  const raw: unknown = await selenaApi.rpc("platform.call", {
    service: "surfaces",
    path,
    method: "GET",
  });
  if (!isRecord(raw) || raw.ok !== true) {
    const err = isRecord(raw) && isRecord(raw.error) ? raw.error : null;
    const code = asString(err?.code) ?? "unknown";
    const message = asString(err?.message) ?? "تعذّر فتح هذا العنصر.";
    throw new SurfacesError(code, message);
  }
  const parsed = parseItem(raw.item);
  if (parsed === null) {
    throw new SurfacesError("bad_response", "الرد غير مفهوم — حاول مرة أخرى.");
  }
  return parsed;
}

export interface ListOptions {
  limit?: number;
  cursor?: string | null;
}

function listQuery(opts: ListOptions): string {
  const params = new URLSearchParams();
  const limit = opts.limit ?? 20;
  params.set("limit", String(Math.min(100, Math.max(1, limit))));
  if (opts.cursor) params.set("cursor", opts.cursor);
  return params.toString();
}

export function listArtifacts(
  opts: ListOptions = {},
): Promise<{ items: ArtifactSummary[]; nextCursor: string | null }> {
  return callSurfaces(
    `/v1/surfaces/artifacts?${listQuery(opts)}`,
    parseArtifactSummary,
  );
}

export function getArtifact(id: string): Promise<Artifact> {
  return callSurfaceItem(
    `/v1/surfaces/artifacts/${encodeURIComponent(id)}`,
    parseArtifact,
  );
}

export function listFeed(
  opts: ListOptions = {},
): Promise<{ items: FeedItem[]; nextCursor: string | null }> {
  return callSurfaces(`/v1/surfaces/feed?${listQuery(opts)}`, parseFeedItem);
}

export function listIdeas(
  opts: ListOptions = {},
): Promise<{ items: IdeaItem[]; nextCursor: string | null }> {
  return callSurfaces(`/v1/surfaces/ideas?${listQuery(opts)}`, parseIdeaItem);
}

// ─── Writes (G2): POST/PATCH/DELETE through the same platform.call ───

async function callSurfaceWrite(
  path: string,
  method: "POST" | "PATCH" | "DELETE",
  body?: unknown,
): Promise<unknown> {
  const raw: unknown = await selenaApi.rpc("platform.call", {
    service: "surfaces",
    path,
    method,
    ...(body !== undefined ? { body } : {}),
  });
  if (!isRecord(raw) || raw.ok !== true) {
    const err = isRecord(raw) && isRecord(raw.error) ? raw.error : null;
    const code = asString(err?.code) ?? "unknown";
    const message = asString(err?.message) ?? "تعذّر تنفيذ الطلب.";
    throw new SurfacesError(code, message);
  }
  return raw;
}

export interface BuildIdeaResult {
  status: "building" | "done";
  artifact_id: string | null;
}

/** G2: build the picked idea. Hermes may answer 403 approval_required
 *  (Sentinel channel not yet wired) — the caller must surface that as
 *  plain Arabic, never as a technical code. */
export async function buildIdea(id: string): Promise<BuildIdeaResult> {
  const raw = await callSurfaceWrite(
    `/v1/surfaces/ideas/${encodeURIComponent(id)}/build`,
    "POST",
  );
  if (!isRecord(raw)) throw new SurfacesError("bad_response", "الرد غير مفهوم — حاول مرة أخرى.");
  const status = asString(raw.status);
  if (status !== "building" && status !== "done") {
    throw new SurfacesError("bad_response", "الرد غير مفهوم — حاول مرة أخرى.");
  }
  return { status, artifact_id: asStringOrNull(raw.artifact_id) };
}

export async function declineIdea(id: string): Promise<IdeaItem> {
  const raw = await callSurfaceWrite(
    `/v1/surfaces/ideas/${encodeURIComponent(id)}/decline`,
    "POST",
  );
  if (!isRecord(raw)) throw new SurfacesError("bad_response", "الرد غير مفهوم — حاول مرة أخرى.");
  const parsed = parseIdeaItem(raw.item);
  if (!parsed) throw new SurfacesError("bad_response", "الرد غير مفهوم — حاول مرة أخرى.");
  return parsed;
}

/** G2 fix-round: accept a proposed idea (proposed → accepted). */
export async function acceptIdea(id: string): Promise<IdeaItem> {
  const raw = await callSurfaceWrite(
    `/v1/surfaces/ideas/${encodeURIComponent(id)}/accept`,
    "POST",
  );
  if (!isRecord(raw)) throw new SurfacesError("bad_response", "الرد غير مفهوم — حاول مرة أخرى.");
  const parsed = parseIdeaItem(raw.item);
  if (!parsed) throw new SurfacesError("bad_response", "الرد غير مفهوم — حاول مرة أخرى.");
  return parsed;
}

/** G2 fix-round: re-propose a declined idea (declined → proposed). */
export async function reProposeIdea(id: string): Promise<IdeaItem> {
  const raw = await callSurfaceWrite(
    `/v1/surfaces/ideas/${encodeURIComponent(id)}/re-propose`,
    "POST",
  );
  if (!isRecord(raw)) throw new SurfacesError("bad_response", "الرد غير مفهوم — حاول مرة أخرى.");
  const parsed = parseIdeaItem(raw.item);
  if (!parsed) throw new SurfacesError("bad_response", "الرد غير مفهوم — حاول مرة أخرى.");
  return parsed;
}

export async function markFeedRead(id: string, read = true): Promise<FeedItem> {
  const raw = await callSurfaceWrite(
    `/v1/surfaces/feed/${encodeURIComponent(id)}/read`,
    "POST",
    { read },
  );
  if (!isRecord(raw)) throw new SurfacesError("bad_response", "الرد غير مفهوم — حاول مرة أخرى.");
  const parsed = parseFeedItem(raw.item);
  if (!parsed) throw new SurfacesError("bad_response", "الرد غير مفهوم — حاول مرة أخرى.");
  return parsed;
}

export function listGoals(
  opts: ListOptions = {},
): Promise<{ items: GoalItem[]; nextCursor: string | null }> {
  return callSurfaces(`/v1/surfaces/goals?${listQuery(opts)}`, parseGoal);
}

export interface CreateGoalBody {
  title: string;
  category?: GoalCategory;
  target_date?: string | null;
  milestones?: { title: string; due?: string | null; weight?: number }[];
}

export async function createGoal(body: CreateGoalBody): Promise<GoalItem> {
  const raw = await callSurfaceWrite("/v1/surfaces/goals", "POST", body);
  if (!isRecord(raw)) throw new SurfacesError("bad_response", "الرد غير مفهوم — حاول مرة أخرى.");
  const parsed = parseGoal(raw.item);
  if (!parsed) throw new SurfacesError("bad_response", "الرد غير مفهوم — حاول مرة أخرى.");
  return parsed;
}

export async function updateGoal(
  id: string,
  patch: Partial<Pick<GoalItem, "title" | "category" | "status" | "target_date">>,
): Promise<GoalItem> {
  const raw = await callSurfaceWrite(
    `/v1/surfaces/goals/${encodeURIComponent(id)}`,
    "PATCH",
    patch,
  );
  if (!isRecord(raw)) throw new SurfacesError("bad_response", "الرد غير مفهوم — حاول مرة أخرى.");
  const parsed = parseGoal(raw.item);
  if (!parsed) throw new SurfacesError("bad_response", "الرد غير مفهوم — حاول مرة أخرى.");
  return parsed;
}

export async function checkInGoal(
  id: string,
  body: { note?: string; milestone_id?: string | null },
): Promise<GoalItem> {
  const raw = await callSurfaceWrite(
    `/v1/surfaces/goals/${encodeURIComponent(id)}/check-in`,
    "POST",
    body,
  );
  if (!isRecord(raw)) throw new SurfacesError("bad_response", "الرد غير مفهوم — حاول مرة أخرى.");
  const parsed = parseGoal(raw.item);
  if (!parsed) throw new SurfacesError("bad_response", "الرد غير مفهوم — حاول مرة أخرى.");
  return parsed;
}

export async function deleteGoal(id: string): Promise<void> {
  await callSurfaceWrite(
    `/v1/surfaces/goals/${encodeURIComponent(id)}`,
    "DELETE",
  );
}

export function listLibrary(
  opts: ListOptions & { q?: string; kind?: LibraryKind } = {},
): Promise<{ items: LibraryEntry[]; nextCursor: string | null }> {
  const params = new URLSearchParams(listQuery(opts));
  if (opts.q) params.set("q", opts.q);
  if (opts.kind) params.set("kind", opts.kind);
  return callSurfaces(`/v1/surfaces/library?${params.toString()}`, parseLibraryEntry);
}
