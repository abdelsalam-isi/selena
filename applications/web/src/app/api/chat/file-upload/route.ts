// Phase 1 (selena-webapp-merge) — POST /api/chat/file-upload.
// The shell stages composer attachments here (multipart `file`) and expects
// {path, staged_upload?}. Implemented in Selena: the file is staged into
// the session user's own files root (see lib/selena/webapp-upload.ts).
import { NextRequest, NextResponse } from "next/server";
import { resolveUser, forwardCookie } from "@/lib/selena/auth";
import { stageWebappUpload } from "@/lib/selena/webapp-upload";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const user = await resolveUser(req);
  if (!user.authenticated || !user.userId) {
    return NextResponse.json({ detail: "Unauthorized" }, { status: 401 });
  }
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ detail: "Multipart body required" }, { status: 400 });
  }
  const entry = form.get("file");
  if (!entry || typeof entry === "string" || typeof (entry as Blob).arrayBuffer !== "function") {
    return NextResponse.json({ detail: "file field required" }, { status: 400 });
  }
  const blob = entry as Blob;
  const name = (entry as unknown as { name?: string }).name || "upload";
  const bytes = Buffer.from(await blob.arrayBuffer());
  const staged = await stageWebappUpload(forwardCookie(req), user.userId, name, bytes);
  if (!staged.ok) {
    return NextResponse.json({ detail: staged.detail }, { status: staged.status });
  }
  return NextResponse.json({
    path: staged.staged.path,
    staged_upload: {
      install_id: staged.staged.installId,
      path: staged.staged.path,
      profile_home: staged.staged.profileHome,
    },
  });
}
