// GET /selena/api/video-lectures/[id]/artifact/[kind] — بث النسخة المملوكة
// فقط (من generated/ عبر FileAsset)، مع دعم Range للفيديو. لا يُعاد توجيه
// لأي مسار forge أبدًا، ولا تُكشف مسارات forge.
import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { readVideoJob } from "@/lib/selena/video-lectures";
import { readFileBytes as readOwnedBytes } from "@/lib/selena/user-files";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string; kind: string }> };
const err = (status: number, message: string) =>
  NextResponse.json({ error: { code: status, message } }, { status });

const KIND_META: Record<string, { mime: string; disposition: "inline" | "attachment" }> = {
  video: { mime: "video/mp4", disposition: "inline" },
  poster: { mime: "image/jpeg", disposition: "inline" },
  srt: { mime: "text/plain", disposition: "attachment" },
  mp3: { mime: "audio/mpeg", disposition: "attachment" },
  companion: { mime: "application/pdf", disposition: "inline" },
};

export async function GET(req: NextRequest, { params }: Params) {
  const user = await resolveUser(req);
  if (!user.authenticated) return err(401, "سجّل الدخول الأول");
  const uid = ownerFilterUserId(user);
  if (!uid) return err(401, "سجّل الدخول الأول");
  const { id, kind } = await params;
  const meta = KIND_META[kind];
  if (!meta) return err(404, "نوع المخرج غير معروف");
  const job = await readVideoJob(uid, id);
  if (!job) return err(404, "الشغلانة مش موجودة");
  const fileId = job.artifacts[kind as keyof typeof job.artifacts];
  if (!fileId) return err(404, "المخرج ده لسه مش متاح (الشغلانة لم تكتمل أو النسخ فشل)");
  const data = await readOwnedBytes(uid, fileId);
  if (!data) return err(404, "ملف المخرج غير موجود");
  const buf = Buffer.from(data.buf);
  const safeName = String(data.name || kind).replace(/[\r\n"\\]/g, "_").slice(0, 180);
  const baseHeaders: Record<string, string> = {
    "Content-Type": meta.mime,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Disposition": meta.disposition === "inline"
      ? "inline"
      : `attachment; filename*=UTF-8''${encodeURIComponent(safeName)}`,
  };
  const range = req.headers.get("range");
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (m) {
      const start = m[1] ? parseInt(m[1], 10) : 0;
      const end = m[2] ? parseInt(m[2], 10) : buf.length - 1;
      if (!Number.isNaN(start) && !Number.isNaN(end) && start <= end && end < buf.length) {
        const chunk = buf.subarray(start, end + 1);
        return new NextResponse(new Uint8Array(chunk), {
          status: 206,
          headers: {
            ...baseHeaders,
            "Content-Length": String(chunk.length),
            "Content-Range": `bytes ${start}-${end}/${buf.length}`,
          },
        });
      }
      return new NextResponse(null, { status: 416, headers: { "Content-Range": `bytes */${buf.length}` } });
    }
  }
  return new NextResponse(new Uint8Array(buf), {
    status: 200,
    headers: { ...baseHeaders, "Content-Length": String(buf.length) },
  });
}
