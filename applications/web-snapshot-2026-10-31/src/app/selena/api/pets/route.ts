import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { hermesRpc, type PetGallery, type PetInfo } from "@/lib/selena/hermes-rpc";
import { isProdBackend } from "@/lib/selena/llm";

export const dynamic = "force-dynamic";

// V36 — أمانة المعاينة: مفيش معرض وهمي. في المعاينة بنرجّع معرض فاضي
// + ملاحظة صادقة إن بوابة هيرمس على الإنتاج. بروفايل بتكس الشات
// (PetProfile) الحقيقي في الداتابيز شغال من مساره المستقل.

// GET — المعرض + البتكس النشط (pet.info الكاملة مع الـspritesheet للعرض)
export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  if (!isProdBackend()) {
    return NextResponse.json({
      preview: true,
      ok: false,
      available: false,
      gallery: { enabled: false, active: "", pets: [] },
      info: null,
      error: "معرض البتكس بيجي من بوابة هيرمس — متاح على الإنتاج بس (مفيش بيانات وهمية)",
    });
  }
  const cookie = req.headers.get("cookie") ?? "";
  const [galleryRes, infoRes] = await Promise.all([
    hermesRpc<PetGallery>("pet.gallery", {}, cookie),
    hermesRpc<Record<string, unknown>>("pet.info", {}, cookie),
  ]);
  const info = infoRes.ok ? (infoRes.result as Record<string, unknown>) : null;
  // السبرايت بيتشال من الرد لو موجود (بيتبعت مرة واحدة للكانفس)
  const spritesheetBase64 = typeof info?.spritesheetBase64 === "string" ? info.spritesheetBase64 : null;
  const mime = typeof info?.mime === "string" ? info.mime : "image/png";
  const cleanInfo: Record<string, unknown> = { ...(info ?? {}) };
  delete cleanInfo.spritesheetBase64;
  return NextResponse.json({
    preview: false,
    ok: galleryRes.ok,
    gallery: galleryRes.ok
      ? galleryRes.result
      : { enabled: false, active: "", pets: [] },
    info: cleanInfo,
    spritesheet: spritesheetBase64 ? { base64: spritesheetBase64, mime, frameW: info?.frameW ?? null, frameH: info?.frameH ?? null, framesPerState: info?.framesPerState ?? null, loopMs: info?.loopMs ?? null, stateRows: info?.stateRows ?? null } : null,
    error: galleryRes.ok ? undefined : galleryRes.error,
  });
}

// POST — إجراء (تبني/تسمية/مسح/إطفاء/حجم)
export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const body = (await req.json().catch(() => ({}))) as {
    action?: string;
    slug?: string;
    name?: string;
    scale?: number;
  };
  const action = String(body.action ?? "");
  const slug = String(body.slug ?? "").slice(0, 80);
  const cookie = req.headers.get("cookie") ?? "";

  if (!isProdBackend()) {
    // V36 — ممنوع نجاح وهمي: إجراءات البتكس بتتخزن على بوابة هيرمس
    return NextResponse.json(
      {
        error: {
          code: 503,
          message: "إجراءات البتكس (تبنّي/تسمية/حجم/مسح) بتتخزن على بوابة هيرمس — متاحة على الإنتاج بس",
        },
      },
      { status: 503 }
    );
  }

  // الإنتاج — نداءات pet.* حقيقية على بوابة هيرمس
  const methodMap: Record<string, string> = {
    select: "pet.select",
    rename: "pet.rename",
    remove: "pet.remove",
    disable: "pet.disable",
    scale: "pet.scale",
  };
  const method = methodMap[action];
  if (!method) {
    return NextResponse.json({ error: { code: 400, message: "إجراء غير معروف" } }, { status: 400 });
  }
  const params: Record<string, unknown> = {};
  if (slug) params.slug = slug;
  if (action === "rename") params.name = String(body.name ?? "").slice(0, 40);
  if (action === "scale") {
    const n = Number(body.scale);
    if (!Number.isFinite(n)) {
      return NextResponse.json({ error: { code: 400, message: "الحجم لازم رقم" } }, { status: 400 });
    }
    params.scale = Math.min(3, Math.max(0.5, n));
  }
  const r = await hermesRpc(method, params, cookie);
  if (!r.ok) {
    return NextResponse.json(
      { error: { code: 502, message: r.error ?? "إجراء البتكس فشل على البوابة" } },
      { status: 502 }
    );
  }
  const [galleryRes, infoRes] = await Promise.all([
    hermesRpc<PetGallery>("pet.gallery", {}, cookie),
    hermesRpc<PetInfo>("pet.info.meta", {}, cookie),
  ]);
  return NextResponse.json({
    ok: true,
    result: r.result,
    gallery: galleryRes.ok ? galleryRes.result : { enabled: false, active: "", pets: [] },
    info: infoRes.ok ? infoRes.result : null,
  });
}
