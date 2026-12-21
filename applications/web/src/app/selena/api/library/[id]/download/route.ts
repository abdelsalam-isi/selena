import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

// EXECUTION-R7b — GET /selena/api/library/:id/download (new route).
// Why it exists: src/components/selena/library/library-view.tsx already
// links old library items (dataBase64 only, no fileId) to this URL, but
// no route file existed, so every such download 404'd from Next.
// Behaviour (real, not a stub):
//   • same ownership rule as GET /selena/api/library/[id] — owner only,
//     plus the sandbox rule (uid "dev" may read legacy null-owner rows);
//     anyone else gets 404, never 403, so existence is not disclosed.
//   • only items that actually carry dataBase64 are served. Items with
//     only an external `url` are NOT redirected/fetched (that would be
//     an open redirect / server-side fetch of a user-supplied URL) —
//     they get 404 with a clear message instead.
//   • bytes are served as a forced download (attachment +
//     application/octet-stream + nosniff, sanitised filename, mirroring
//     the F5 download rule in files/[fileId]/download), so a stored
//     HTML/SVG can never execute inline in the app origin. The stored
//     mime is deliberately NOT reflected.
//   • no new disclosure: GET /selena/api/library/[id] already returns
//     the same dataBase64 to the same owner; this only changes the
//     delivery from JSON to a downloadable file.
// Revert: delete this file (the UI link then 404s again, as before).

// Ownership rule copied from library/[id]/route.ts (same semantics).
function canAccess(item: { userId: string | null }, uid: string | null): boolean {
  if (item.userId === uid) return true;
  if (uid === "dev" && item.userId === null) return true;
  return false;
}

export async function GET(req: NextRequest, { params }: Params) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  const { id } = await params;
  const item = await db.libraryItem.findUnique({ where: { id } });
  if (!item || !canAccess(item, uid)) {
    return NextResponse.json({ error: { code: 404, message: "العنصر مش موجود" } }, { status: 404 });
  }
  // DBLWRITE-20261116: an item with a fileId but no inline blob
  // (e.g. video-lecture artifacts, written fileId-only before this
  // fix) now resolves through the ownership-checked file path (disk,
  // else the single LibraryItem copy) instead of 404ing. Inline
  // bytes, when present, still win.
  let buf: Buffer | null = null;
  if (item.dataBase64) {
    buf = Buffer.from(item.dataBase64, "base64");
  } else if (item.fileId && uid) {
    const { readFileBytes } = await import("@/lib/selena/user-files");
    const raw = await readFileBytes(uid, item.fileId).catch(() => null);
    if (raw) buf = raw.buf;
  }
  if (!buf || buf.length === 0) {
    return NextResponse.json(
      { error: { code: 404, message: "العنصر ده مفيهوش محتوى قابل للتنزيل" } },
      { status: 404 }
    );
  }
  const safeName = String(item.name || "selena").replace(/[\r\n"\\]/g, "_").slice(0, 180);
  return new NextResponse(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(buf.length),
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(safeName)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
