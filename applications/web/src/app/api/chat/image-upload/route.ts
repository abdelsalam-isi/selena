// Phase 1 (selena-webapp-merge) — POST /api/chat/image-upload.
// The shell pastes/drops images here as JSON {data_url, filename} and
// expects {path}. Same staging as file-upload: into the session user's own
// files root (see lib/selena/webapp-upload.ts). 16 MiB cap mirrors the
// browser's own check (BROWSER_UPLOAD_MAX_BYTES).
import { NextRequest, NextResponse } from "next/server";
import { resolveUser, forwardCookie } from "@/lib/selena/auth";
import { stageWebappUpload, WEBAPP_UPLOAD_MAX_BYTES } from "@/lib/selena/webapp-upload";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const user = await resolveUser(req);
  if (!user.authenticated || !user.userId) {
    return NextResponse.json({ detail: "Unauthorized" }, { status: 401 });
  }
  const payload = (await req.json().catch(() => null)) as {
    data_url?: unknown;
    filename?: unknown;
  } | null;
  const dataUrl = payload?.data_url;
  if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:")) {
    return NextResponse.json({ detail: "data_url required" }, { status: 400 });
  }
  const match = /^data:([^;,]+)?;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) {
    return NextResponse.json({ detail: "data_url must be base64" }, { status: 400 });
  }
  const mime = match[1] || "application/octet-stream";
  if (!mime.startsWith("image/")) {
    return NextResponse.json({ detail: "data_url must be an image" }, { status: 400 });
  }
  const bytes = Buffer.from(match[2], "base64");
  if (bytes.byteLength > WEBAPP_UPLOAD_MAX_BYTES) {
    return NextResponse.json({ detail: "Image is larger than 16 MiB" }, { status: 413 });
  }
  const filename =
    typeof payload?.filename === "string" && payload.filename ? payload.filename : "desktop-upload.png";
  const staged = await stageWebappUpload(forwardCookie(req), user.userId, filename, bytes);
  if (!staged.ok) {
    return NextResponse.json({ detail: staged.detail }, { status: staged.status });
  }
  return NextResponse.json({ path: staged.staged.path });
}
