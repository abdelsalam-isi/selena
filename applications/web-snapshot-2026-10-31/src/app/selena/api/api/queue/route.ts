// ═══════════════════════════════════════════════════════════════════
// KEY QUEUE — POST /api/selena/api/queue  (دخول النفق)
// العميل بيبعت هنا → يا إما ينفّذ فورًا (200) يا إما ياخد دور (202 + jobId).
// ═══════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { listApiKeys, createApiKey, API_SCOPES } from "@/lib/selena/api-keys";
import { enqueue, queueStats, getStatus, positionOf } from "@/lib/selena/key-queue";

export const dynamic = "force-dynamic";

const MAX_KEYS_PER_USER = 8;

export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }

  // PROMPT3-FINAL (الملحق 4/3): أُزيل حد «6 طلبات/دقيقة» من مدخل
  // الطابور — كان سقفًا ثابتًا بالدقيقة على تشغيل الأدوات، واستُبدل
  // بالجدولة العادلة نفسها: اندفاع مستخدم يُصفّ في دوره ولا يجوع
  // غيره (سقف تزامن لكل مالك في key-queue)، وسقف المفاتيح النشطة
  // (MAX_KEYS_PER_USER أدناه) ما زال يحمي من إنشاء مفاتيح بلا حد.
  // المصادقة أعلاه ما زالت مطلوبة لكل طلب.
  const body = (await req.json().catch(() => ({}))) as {
    name?: string;
    scopes?: string[];
    appName?: string;
    expiresInDays?: number;
  };

  // ── بناء الـhandler الحقيقي (نفس منطق /developer/keys) ──
  const buildRun = async () => {
    const name = String(body.name ?? "").trim().slice(0, 80) || "مفتاح API";
    const requested = Array.isArray(body.scopes)
      ? body.scopes.filter((s) => API_SCOPES.includes(s as (typeof API_SCOPES)[number]))
      : [];
    const scopes = requested.length ? requested : ["chat", "models", "usage"];
    const expiryRaw = Number(body.expiresInDays);
    const expiresInDays =
      Number.isFinite(expiryRaw) && expiryRaw >= 1 && expiryRaw <= 365 ? Math.floor(expiryRaw) : null;

    const existing = await listApiKeys(String(uid));
    if (existing.filter((k) => k.status === "active").length >= MAX_KEYS_PER_USER) {
      throw Object.assign(new Error(`الحد الأقصى ${MAX_KEYS_PER_USER} مفاتيح نشطة — ألغِ واحد الأول`), {
        code: 409,
      });
    }
    const { row, key } = await createApiKey(String(uid), {
      name,
      scopes: scopes as never,
      appName: body.appName ?? null,
      expiresInDays,
    });
    return { key, row, note: "احفظ المفتاح دلوقتي — مش هيتعرض تاني" };
  };

  const job = enqueue(`u:${uid}`, buildRun);

  if (job.status === "error") {
    return NextResponse.json({ error: job.error }, { status: job.error?.code ?? 500 });
  }

  // فورًا؟ → نفّذ وارجع النتيجة الحقيقية
  if (job.status === "running" || job.status === "done") {
    // استنى لحد ما يخلص (buildRun سريع — كتابة صف واحد)
    const started = Date.now();
    while ((job.status as string) === "running" && Date.now() - started < 25_000) {
      await new Promise((r) => setTimeout(r, 80));
    }
    if (job.status === "done") {
      return NextResponse.json(job.result, { status: 201 });
    }
    if ((job.status as string) === "error") {
      return NextResponse.json({ error: job.error }, { status: job.error?.code ?? 500 });
    }
    // لسه شغال — رجّعه queued برقمه
  }

  // في الطابور → 202 + jobId + رقم الدور (الحالي، لا المبدئي فقط).
  // لا تقدير انتظار مختلق (كان position×15 ثانية) ولا سقف دقيقة:
  // estimatedWaitSec مقاس من الإنتاجية الفعلية، أو null إن لم يُقَس
  // بعد — والواجهة تعرض «بالدور» بدل رقم وهمي.
  const stats = queueStats();
  const st = getStatus(job.id);
  const position = positionOf(job.id) ?? job.initialPosition;
  return NextResponse.json(
    {
      queued: true,
      jobId: job.id,
      position,
      ahead: Math.max(0, position - 1),
      estimatedWaitSec: st?.estimatedWaitSec ?? null,
      queueDepth: stats.queueDepth,
      message: `آسفين على التأخير 🙏 — فيه ضغط كبير على السيرفر حالياً. إنت رقم ${position} في الطابور، وطلبك هيتنفذ بالدور من غير سقف دقيقة. استنى شوية والمفتاح هيجيلك لوحده.`,
    },
    { status: 202, headers: { "Cache-Control": "no-store", "Retry-After": "5" } }
  );
}

export async function GET() {
  return NextResponse.json({ stats: queueStats() }, { headers: { "Cache-Control": "no-store" } });
}
