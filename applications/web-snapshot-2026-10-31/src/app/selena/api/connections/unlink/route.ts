import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { gatewayCall } from "@/lib/selena/gateway";
import { isProdBackend } from "@/lib/selena/llm";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// ═══════════════════════════════════════════════════════════════════
// POST /selena/api/connections/unlink — فصل حقيقي (V36-6c).
//
// الـendpoint الحقيقي موجود وده للمستخدم نفسه: DELETE /api/channels/
// {identity_id} (selena_platform.py:1437 «Disconnect one of the
// CALLER'S OWN linked identities» — بيفضّل ملكية الهوية بجلسة الكوكي).
// المسار هنا: نقرأ هويات المتصل من GET /api/channels → نلاقي هوية
// المزوّد → نحوّل DELETE لها → نحدّث الصف المحلي صادقًا.
//
// بديل أمين للمستخدم: أمر البوت نفسه («فك الربط» / /unlink) — بيفصل
// من جوه المحادثة مباشرة. الصفحة بذكره.
// ═══════════════════════════════════════════════════════════════════
export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const body = (await req.json().catch(() => ({}))) as { provider?: string };
  const provider = String(body.provider ?? "").trim().toLowerCase();
  if (!["whatsapp", "telegram"].includes(provider)) {
    return NextResponse.json({ error: { code: 400, message: "مزوّد غير معروف" } }, { status: 400 });
  }

  if (!isProdBackend()) {
    return NextResponse.json(
      {
        preview: true,
        messageAr:
          "وضع معاينة — الفصل بيتنفذ على الإنتاج (DELETE /api/channels/{id} في هرمس). جرّبه هناك.",
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  // قراءة هويات المتصل نفسه (owner-scoped في هرمس بجلسة الكوكي)
  const markLocalDisconnected = async () => {
    const existing = await db.integrationConnection.findFirst({ where: { userId: uid, provider } });
    if (existing) {
      await db.integrationConnection.update({
        where: { id: existing.id },
        data: {
          status: "disconnected",
          connectedAt: null,
          meta: JSON.stringify({ disconnectedAt: new Date().toISOString(), via: "hermes-unlink" }),
        },
      });
    }
  };

  try {
    const list = await gatewayCall(
      "dashboard",
      "/api/channels",
      "GET",
      undefined,
      undefined,
      req.headers.get("cookie") ?? ""
    );
    if (!list.ok) {
      const detail = (list.data as { detail?: string } | null)?.detail;
      return NextResponse.json(
        { error: { code: list.status, message: detail ?? `تعذر قراءة هوياتك (${list.status})` } },
        { status: list.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    const identities = ((list.data as { identities?: unknown } | null)?.identities ?? []) as {
      id?: number;
      provider?: string;
    }[];
    const mine = identities.find((i) => String(i.provider ?? "").toLowerCase() === provider && i.id);
    if (!mine?.id) {
      // مفيش هوية هرمسية للمزوّد ده — نطفي الصف المحلي لو عالق ونقول الحقيقة
      await markLocalDisconnected();
      return NextResponse.json(
        {
          ok: true,
          unlinked: false,
          messageAr: "مفيش هوية مرتبطة للمزوّد ده في بوابة القنوات — الصف المحلي اتطفي (كان متعلق).",
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    const del = await gatewayCall(
      "dashboard",
      `/api/channels/${mine.id}`,
      "DELETE",
      undefined,
      undefined,
      req.headers.get("cookie") ?? ""
    );
    const detail = (del.data as { detail?: string } | null)?.detail;
    if (!del.ok) {
      return NextResponse.json(
        { error: { code: del.status, message: detail ?? `تعذر الفصل (${del.status})` } },
        { status: del.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    await markLocalDisconnected();
    return NextResponse.json(
      {
        ok: true,
        unlinked: true,
        provider,
        messageAr: "الهوية اتفصلت فعليًا من بوابة القنوات في هرمس.",
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    return NextResponse.json(
      { error: { code: 502, message: (err as Error).message ?? "مفيش اتصال ببوابة القنوات" } },
      { status: 502 }
    );
  }
}
