// Phase 1 (selena-webapp-merge) — stage a browser-attached file into the
// SESSION user's own files root, for the Webapp composer's attach flow.
//
// The dashboard (:8000) has NO /api/chat/file-upload route (404), and its
// /api/fs/* door is admin-gated (403). But GET /api/files IS session-scoped
// and returns this user's locked files root
// (/opt/data/selena-files/<user>). This helper resolves that root through
// the dashboard with the user's cookie and validates it before writing:
//
//   - the root must sit under /opt/data/selena-files/,
//   - its basename must equal the authenticated user id from resolveUser.
//
// A mismatch (or any dashboard failure) fails closed with 403/502 — a file
// is never written outside the caller's own root, and the returned path is
// always inside it. The gateway agent reads staged files from exactly this
// root (the owner's file model: upload → Media/files → Hermes reads it).
// Filenames are sanitised (basename only) and uniquified so an upload can
// never overwrite another file or traverse out with `../`.
import { mkdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { randomBytes } from "node:crypto";
import { dashboardFetch } from "./webapp-proxy";

export const WEBAPP_UPLOAD_MAX_BYTES = 16 * 1024 * 1024; // mirrors BROWSER_UPLOAD_MAX_BYTES

const FILES_BASE = "/opt/data/selena-files/";

export interface StagedFile {
  installId: string;
  path: string;
  profileHome: string;
}

function sanitizeFilename(name: string): string {
  const base = basename(name || "upload").replace(/[^\w.\-]+/g, "_").slice(0, 100) || "upload";
  return base.startsWith(".") ? `file${base}` : base;
}

async function sessionFilesRoot(cookie: string): Promise<string | null> {
  const res = await dashboardFetch("/api/files", cookie);
  if (!res.ok) return null;
  const root = (res.json as { locked_root?: unknown; root?: unknown } | null)?.locked_root ??
    (res.json as { root?: unknown } | null)?.root;
  return typeof root === "string" && root ? root : null;
}

async function installId(cookie: string): Promise<string> {
  const res = await dashboardFetch("/api/status", cookie);
  const id = (res.json as { install_id?: unknown } | null)?.install_id;
  return typeof id === "string" ? id : "";
}

/**
 * Stage `bytes` under the caller's own files root. Returns the staged
 * absolute path + staged-upload metadata, or an error status to answer with.
 */
export async function stageWebappUpload(
  cookie: string,
  userId: string,
  filename: string,
  bytes: Buffer
): Promise<{ ok: true; staged: StagedFile } | { ok: false; status: number; detail: string }> {
  if (bytes.byteLength > WEBAPP_UPLOAD_MAX_BYTES) {
    return { ok: false, status: 413, detail: "File is larger than 16 MiB" };
  }
  let root: string | null;
  try {
    root = await sessionFilesRoot(cookie);
  } catch {
    return { ok: false, status: 502, detail: "Hermes dashboard unreachable" };
  }
  if (!root || !root.startsWith(FILES_BASE)) {
    return { ok: false, status: 403, detail: "No files root for this session" };
  }
  // The root must be THIS user's root — basename must equal their user id.
  if (basename(root) !== userId) {
    return { ok: false, status: 403, detail: "Files root does not belong to this user" };
  }
  const safe = sanitizeFilename(filename);
  const unique = `${Date.now()}-${randomBytes(4).toString("hex")}-${safe}`;
  const dest = join(root, unique);
  // join() cannot escape root: `safe` has no separators by construction, and
  // `unique` is built from it — but assert anyway before writing.
  if (!dest.startsWith(root + "/")) {
    return { ok: false, status: 400, detail: "Invalid filename" };
  }
  try {
    await mkdir(root, { recursive: true });
    await writeFile(dest, bytes, { flag: "wx" });
  } catch {
    return { ok: false, status: 502, detail: "Could not store the file" };
  }
  const id = await installId(cookie).catch(() => "");
  return {
    ok: true,
    staged: { installId: id, path: dest, profileHome: root },
  };
}
