import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { reserveBillable, billingDeniedResponse, settleUsage } from "@/lib/selena/credits";
import {
  dockerAvailable,
  buildCapabilityManifest,
  createSandbox,
  execInSandbox,
  installInSandbox,
  collectOutputs,
  destroySandbox,
} from "@/lib/selena/sandbox";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// ═══════════════════════════════════════════════════════════════════
// Full Capability User Docker — API:
//   GET  → حالة Docker + الـmanifest الديناميكي + جلسات المستخدم
//   POST → {action: create|exec|install|write|outputs|destroy|manifest}
// كل عملية ownership-checked على userId (User A مش بيوصل لجلسات User B)
// ═══════════════════════════════════════════════════════════════════

export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const available = await dockerAvailable();
  const manifest = await buildCapabilityManifest(req.headers.get("cookie") ?? undefined);
  const sessions = await db.sandboxSession.findMany({
    where: { userId: uid },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  return NextResponse.json(
    {
      available,
      availableNoteAr: available
        ? "Docker شغال على البيئة دي — إنشاء الساندبوكس الحقيقي متاح."
        : "Docker daemon مش متاح على البيئة دي (بيئة معاينة التطوير). الـmanifest والجلسات بيتعرضوا بأمانة — التنفيذ الفعلي متاح على سيرفر الإنتاج.",
      manifest,
      sessions: sessions.map((s) => ({
        id: s.id,
        status: s.status,
        image: s.image,
        outputsCount: s.outputsCount,
        ttlExpiresAt: s.ttlExpiresAt?.toISOString() ?? null,
        createdAt: s.createdAt.toISOString(),
        lastError: s.lastError,
      })),
      limits: { ttlHours: 24, memory: "512m", cpus: "1", packageInstall: "in-container only" },
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const body = (await req.json().catch(() => ({}))) as {
    action?: string;
    sessionId?: string;
    command?: string;
    package?: string;
    manager?: string;
  };
  const cookie = req.headers.get("cookie") ?? "";
  switch (String(body.action ?? "")) {
    case "create": {
      // FIX-C2: إنشاء الساندبوكس هو الوحدة الخاضعة للفوترة (sandbox —
      // حصة محلية عدّاد أدمني). exec/install/write جوه جلسة موجودة
      // مغطاة بحصص الشات/الشغل عبر أدوات الوكيل — مفيش حجز مزدوج.
      // الحجز قبل إنشاء الكونتينر — 429 عند استنفاد الحصة اليومية.
      const reserve = await reserveBillable({ user, req, action: "sandbox", n: 1 });
      if (!reserve.ok) {
        const denied = billingDeniedResponse(reserve);
        return NextResponse.json(denied.body, { status: denied.status });
      }
      const startedAt = Date.now();
      const r = await createSandbox(uid, cookie);
      if (!r.ok) {
        // التسوية الصادقة: فشل الإنشاء (Docker غير متاح مثلًا) — الصف
        // بيتسجل failed بيزيستهمل للعدّ (localQuotaUsed بيعد executed|failed)
        await settleUsage(reserve.usageId, "failed", {
          errorClass: r.error?.slice(0, 80) ?? "create_failed",
          latencyMs: Date.now() - startedAt,
        });
        return NextResponse.json({ error: { code: 503, message: r.error ?? "فشل الإنشاء" } }, { status: 503 });
      }
      // النجاح بيفضل executed بلا تسوية — زي image-gen المرجع: صف
      // executed هو وحدة العدّ في حصة sandbox المحلية (localQuotaUsed
      // بيعد executed|failed) — التسوية لـ succeeded كانت هتشيل الصف
      // من العدّاد فالمستخدم يعمل كونتينرز بلا حد.
      return NextResponse.json({ sessionId: r.sessionId, manifest: r.manifest, messageAr: "الساندبوكس اتعمل فعليًا — بكل قدرات المنصة المكتشفة ديناميكيًا وبياناتك بس." }, { status: 201 });
    }
    case "manifest": {
      const manifest = await buildCapabilityManifest(cookie);
      return NextResponse.json({ manifest });
    }
    case "exec": {
      if (!body.sessionId) return NextResponse.json({ error: { code: 400, message: "sessionId مطلوب" } }, { status: 400 });
      const r = await execInSandbox(uid, body.sessionId, String(body.command ?? ""), 90000);
      return NextResponse.json(r, { status: r.ok ? 200 : 400 });
    }
    case "install": {
      if (!body.sessionId) return NextResponse.json({ error: { code: 400, message: "sessionId مطلوب" } }, { status: 400 });
      const manager = body.manager === "apt" ? "apt" : "pip";
      const r = await installInSandbox(uid, body.sessionId, String(body.package ?? ""), manager);
      return NextResponse.json(r, { status: r.ok ? 200 : 400 });
    }
    case "write": {
      if (!body.sessionId) return NextResponse.json({ error: { code: 400, message: "sessionId مطلوب" } }, { status: 400 });
      const content = String(body.command ?? "");
      const r = await execInSandbox(uid, body.sessionId, `printf '%s' ${shellQuote(content)} > /workspace/generated/note.txt && cat /workspace/generated/note.txt`, 30000);
      return NextResponse.json(r, { status: r.ok ? 200 : 400 });
    }
    case "outputs": {
      if (!body.sessionId) return NextResponse.json({ error: { code: 400, message: "sessionId مطلوب" } }, { status: 400 });
      const r = await collectOutputs(uid, body.sessionId);
      return NextResponse.json({ ...r, messageAr: `اتجمعت ${r.saved} ملف ل مساحتك الدايمة + مكتبتك` });
    }
    case "destroy": {
      if (!body.sessionId) return NextResponse.json({ error: { code: 400, message: "sessionId مطلوب" } }, { status: 400 });
      const r = await destroySandbox(uid, body.sessionId, { collect: true });
      if (!r.ok) return NextResponse.json({ error: { code: 400, message: r.error ?? "فشل الدمار" } }, { status: 400 });
      return NextResponse.json({
        destroyed: true,
        collected: r.collected,
        messageAr: `الكونتينر اتمسح — واتجمعت ${r.collected?.saved ?? 0} ملف لمساحتك الدايمة قبل الدمار`,
      });
    }
    default:
      return NextResponse.json({ error: { code: 400, message: "action غير معروف" } }, { status: 400 });
  }
}

function shellQuote(s: string): string {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}
