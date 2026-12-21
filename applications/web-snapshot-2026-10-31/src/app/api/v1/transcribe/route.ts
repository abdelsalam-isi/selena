// POST /api/v1/transcribe — تحويل كلام لنص (STT) — نفس مسار الإنتاج بالفوترة
// يقبل JSON {audioBase64, mime} أو FormData (audio/file)
import { NextRequest, NextResponse } from "next/server";
import { authenticateApiRequest, billingReq } from "@/lib/selena/api-auth";
import { reserveBillable, billingDeniedResponse, settleUsage } from "@/lib/selena/credits";
import { transcribe } from "@/lib/selena/tts";
import { classifyAudioError, primarySttError } from "@/lib/selena/audio-errors";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(req: NextRequest) {
  const auth = await authenticateApiRequest(req, "voice", "general");
  if (!auth.ok) return NextResponse.json({ error: { code: auth.code, message: auth.message } }, { status: auth.status });
  const { user } = auth.caller;
  const ct = req.headers.get("content-type") ?? "";
  let b64 = "";
  let mime = "audio/webm";
  if (ct.includes("multipart/form-data")) {
    const fd = await req.formData().catch(() => null);
    const file = fd?.get("audio") ?? fd?.get("file");
    if (file instanceof File) {
      mime = file.type || "audio/webm";
      const buf = Buffer.from(await file.arrayBuffer());
      if (buf.length > 14 * 1024 * 1024) {
        return NextResponse.json({ error: { code: 413, message: "التسجيل كبير أوي" } }, { status: 413 });
      }
      b64 = buf.toString("base64");
    }
  } else {
    const body = await req.json().catch(() => ({}));
    b64 = String(body.audioBase64 ?? "").replace(/^data:[^,]+,/, "");
    if (typeof body.mime === "string") mime = body.mime;
  }
  if (!b64) {
    return NextResponse.json({ error: { code: 400, message: "audioBase64 مطلوب" } }, { status: 400 });
  }
  const reserve = await reserveBillable({ user, req: billingReq(auth.caller), action: "asr", n: 1 });
  if (!reserve.ok) {
    const denied = billingDeniedResponse(reserve);
    return NextResponse.json(denied.body, { status: denied.status });
  }
  const startedAt = Date.now();
  try {
    const text = await transcribe(b64, mime);
    return NextResponse.json({ text }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    await settleUsage(reserve.usageId, "failed", {
      errorClass: (err as Error).name?.slice(0, 80),
      latencyMs: Date.now() - startedAt,
    });
    // PROMPT3-FINAL — خطأ مصنّف بدل 502 عامة (كما في مسار selena).
    // POST-LIVEFIX3 — التصنيف على خطأ المزود الأول الفعلي، لا على
    // النص المجمّع (الذي قد يحمل 429 لمزود لاحق فيُضلّل التصنيف)؛
    // أما detail فيحمل السلسلة كاملة.
    const sttAttempts = (err as { sttAttempts?: import("@/lib/selena/audio-errors").SttAttempt[] })?.sttAttempts;
    const primaryErr = sttAttempts ? primarySttError(sttAttempts) : null;
    const classified = classifyAudioError(primaryErr ? new Error(primaryErr) : err);
    return NextResponse.json(
      {
        error: {
          code: 502,
          message: classified.messageAr,
          kind: classified.kind,
          // POST-LIVEFIX3: 600 لا 200 — خطأ STT النهائي الآن يحمل
          // كل المزودين، وتقطيعه عند 200 كان سيقصّ ذيل السلسلة.
          detail: ((err as Error).message ?? "التفريغ فشل").slice(0, 600),
        },
      },
      { status: 502 }
    );
  }
}
