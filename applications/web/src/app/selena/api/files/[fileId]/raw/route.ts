import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { readFileBytes } from "@/lib/selena/user-files";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ fileId: string }> };

// FIXES-8-9 (file preview): the stored MIME was previously reflected
// verbatim with `Content-Disposition: inline`, so an uploaded HTML/SVG
// could be served inside the app origin. Now only a strict allowlist
// is ever previewed inline; anything else is forced to download as
// application/octet-stream, so it cannot execute in the app origin.
// The allowlist uses exact MIME matches (no parameters, no wildcards
// beyond the listed image/video/audio types) and never trusts the
// stored value for anything outside it.
const INLINE_MIME = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "audio/mpeg",
  "audio/ogg",
  "audio/wav",
  "audio/webm",
  "application/pdf",
]);

// GET /selena/api/files/:fileId/raw — عرض داخلي (inline) بملكية محققة:
// للصور/المعاينات جوه التطبيق. نفس قواعد الأمان بتاعة التنزيل.
export async function GET(req: NextRequest, { params }: Params) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const { fileId } = await params;
  const data = await readFileBytes(uid, fileId);
  if (!data) {
    return NextResponse.json({ error: { code: 404, message: "الملف غير موجود" } }, { status: 404 });
  }
  const buf = Buffer.from(data.buf);
  const storedMime = String(data.mime || "").split(";")[0].trim().toLowerCase();
  const inline = INLINE_MIME.has(storedMime);
  // F17-ARABIC-NAME (2026-11-11): the old `filename="<name>"` put the raw
  // (possibly Arabic) stored name in the header, and undici Headers throws
  // `TypeError: Cannot convert argument to a ByteString ... value of 1606`
  // for any char > 255 (live log: 5 occurrences, all in this route, chars
  // 1575/1606 at index 22 = first char of the filename). Same RFC 5987
  // construction as the /download route and the other download routes:
  // percent-encoded UTF-8 name in `filename*`, plus an ASCII-only
  // `filename` fallback for old clients.
  const safeName = String(data.name || "file").replace(/[\r\n"\\]/g, "_").slice(0, 180);
  const asciiName = safeName.replace(/[^\x20-\x7E]/g, "_") || "file";
  return new NextResponse(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": inline ? storedMime : "application/octet-stream",
      "Content-Length": String(buf.length),
      "Content-Disposition": inline
        ? "inline"
        : `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`,
      "Cache-Control": "private, max-age=60",
      "X-Content-Type-Options": "nosniff",
      // Note: no CSP sandbox header here — it can break the browser's
      // built-in PDF viewer for inline PDFs. The attachment fallback
      // above is the control that stops HTML/SVG executing in origin.
    },
  });
}
