// Bot pane-open fix (2026-11-08, bot-pane-open-fix-20261108) — server-side
// bot-profile validation for the REST fallback routes.
//
// The browser must never send a `profile` param (P0 §10.1), so the REST
// transcript fetch for a bot-profile session 404s: it resolves against the
// launch profile's store, where the bot session does not live. The fix
// resolves the session's owner profile SERVER-side: these routes retry the
// dashboard request with `?profile=<slug>` only for slugs that name a REAL
// bot profile — validated here with the SAME two signals the candidate WS
// proxy uses (server-merge.cjs `resolveBotProfile`):
//   Signal 1: profile.yaml carries ui_meta['hermes-bots'] as a non-empty
//     mapping (the bot-forge/Desktop definition);
//   Signal 2 (fallback): SOUL.md exists, is non-empty, and differs from the
//     launch profile's SOUL.md (a freshly UI-created bot has no marker yet —
//     the create dialog's 30s timeout aborts before saveBotMeta writes it).
// `default` is never a bot. A user profile has no marker, and the dashboard
// itself 403s any non-admin `?profile=` request (proven 2026-11-08), so the
// retry can only ever serve a bot-profile session to a caller the dashboard
// already authorizes. The client never sends, sees, or names a profile.
//
// Candidate-only, server-side (Next route handlers, nodejs runtime).
// No client code imports this module.
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

export const BOT_PROFILES_DIR = "/home/selena/.hermes/profiles";
const BOT_SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const LAUNCH_SOUL_PATH = "/home/selena/.hermes/SOUL.md";

function profileYamlHasBotMarker(text: string): boolean {
  // Same test as bot-forge forge.py:341 — profile.yaml ui_meta['hermes-bots']
  // present and a non-empty mapping. Dependency-free line scan: the file is
  // machine-written (profiles.configure / bot-forge) with ui_meta top-level.
  // Ported verbatim from server-merge.cjs; keep the two in sync.
  const lines = String(text).split("\n");
  let inUiMeta = false;
  let botIndent = -1;
  for (const raw of lines) {
    const line = raw.replace(/\r$/, "");
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const indent = line.match(/^ */)?.[0].length ?? 0;
    const m = line.trim().match(/^['"]?([A-Za-z0-9_.-]+)['"]?\s*:/);
    if (!m) continue;
    const key = m[1];
    if (!inUiMeta) {
      if (indent === 0 && key === "ui_meta") inUiMeta = true;
      continue;
    }
    if (indent === 0) return false; // left the ui_meta block: no bot marker
    if (botIndent < 0) {
      if (key === "hermes-bots") botIndent = indent;
      continue;
    }
    if (indent <= botIndent) return false; // hermes-bots has no children
    return true; // a child line under hermes-bots: non-empty mapping
  }
  return false;
}

function soulIsDistinctFromDefault(soulPath: string): boolean {
  // Signal 2 (fallback for UI-created bots): a freshly created bot has NO
  // marker yet, but it ALWAYS has its own SOUL. A profile whose SOUL is
  // identical to the launch profile's IS the default persona (a plain clone)
  // and is never treated as a bot. Fail-closed: unreadable/missing/empty
  // SOUL on either side -> false.
  let launch: string;
  try {
    launch = readFileSync(LAUNCH_SOUL_PATH, "utf8").trim();
  } catch {
    return false;
  }
  if (!launch) return false;
  let soul: string;
  try {
    soul = readFileSync(soulPath, "utf8").trim();
  } catch {
    return false;
  }
  return !!soul && soul !== launch;
}

/** True iff `slug` names a real bot profile on disk (marker or distinct SOUL). */
export function isBotProfileSlug(slug: string): boolean {
  if (!BOT_SLUG_RE.test(slug)) return false;
  if (slug === "default") return false;
  let dir: string;
  try {
    dir = path.resolve(BOT_PROFILES_DIR, slug);
  } catch {
    return false;
  }
  if (dir !== path.join(BOT_PROFILES_DIR, slug)) return false;
  try {
    if (!statSync(dir).isDirectory()) return false;
  } catch {
    return false;
  }
  let yaml: string;
  try {
    yaml = readFileSync(path.join(dir, "profile.yaml"), "utf8");
  } catch {
    return false;
  }
  if (profileYamlHasBotMarker(yaml)) return true;
  return soulIsDistinctFromDefault(path.join(dir, "SOUL.md"));
}

/** Every validated bot-profile slug on disk (usually 1–3 entries). */
export function listBotProfileSlugs(): string[] {
  let entries;
  try {
    entries = readdirSync(BOT_PROFILES_DIR, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (isBotProfileSlug(entry.name)) out.push(entry.name);
  }
  return out;
}
