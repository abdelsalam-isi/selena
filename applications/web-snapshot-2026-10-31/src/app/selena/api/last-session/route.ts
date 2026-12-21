import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import {
  resolveLastSession,
  saveLastSession,
  clearLastSession,
  type LastSessionPatch,
} from "@/lib/selena/last-session";
import { parseDeepLink } from "@/lib/selena/last-session-resolve";

export const dynamic = "force-dynamic";

// ═══════════════════════════════════════════════════════════════════
// PROMPT3-FINAL / الملحق 4 (البند 5) — استعادة آخر جلسة من مصدر موثوق:
// سجل لكل مستخدم في قاعدة البيانات (Setting: last-session.<userId>).
// لا localStorage وحده، ولا تغيير في مخطط قاعدة البيانات.
//
// GET  — قرار الاستعادة بعد التحقق من الوجود والملكية وحالة المهمة.
//        فشل الاستعادة نفسه لا يرجّع 500: يرجّع مسودة مع source=failed
//        حتى لا يُحظر الإقلاع أبدًا (المصادقة وحدها ما زالت 401).
//        الرابط المباشر (?conversation=&view=&page=) يُمرَّر من العميل
//        هنا أيضًا؛ الرابط الصالح يفوز، والتالف يُتجاهل مع سبب.
// PUT  — حفظ/دمج آخر جلسة (يُستدعى من المتجر عند كل تنقل حقيقي).
// DELETE — مسح السجل (إعادة بداية صريحة من المستخدم فقط — لا يُستدعى
//        عند تسجيل الخروج، لأن الخروج/الدخول يجب أن يستعيد).
// ═══════════════════════════════════════════════════════════════════

async function authUid(req: NextRequest): Promise<string | null> {
  const user = await resolveUser(req);
  if (!user.authenticated) return null;
  return ownerFilterUserId(user);
}

export async function GET(req: NextRequest) {
  const uid = await authUid(req);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const url = new URL(req.url);
  const deepLink = parseDeepLink(url.search);
  const hasDeepLink = Boolean(deepLink.conversationId || deepLink.view || deepLink.page);
  const decision = await resolveLastSession(uid, hasDeepLink ? deepLink : null);
  return NextResponse.json(
    {
      target: decision.target,
      source: decision.source,
      reasons: decision.reasons,
      conflict: decision.conflict,
      recordPresent: decision.recordPresent,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function PUT(req: NextRequest) {
  const uid = await authUid(req);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const patch: LastSessionPatch = {};
  if (body.conversationId === null || typeof body.conversationId === "string") {
    patch.conversationId = body.conversationId as string | null;
  }
  if (typeof body.mode === "string") patch.mode = body.mode as LastSessionPatch["mode"];
  if (typeof body.chatMode === "string") patch.chatMode = body.chatMode as LastSessionPatch["chatMode"];
  if (typeof body.view === "string") patch.view = body.view as LastSessionPatch["view"];
  if (body.page === null || typeof body.page === "string") patch.page = body.page as string | null;
  if (body.activeTaskId === null || typeof body.activeTaskId === "string") {
    patch.activeTaskId = body.activeTaskId as string | null;
  }
  if (typeof body.deviceId === "string") patch.deviceId = body.deviceId.slice(0, 80);
  const record = await saveLastSession(uid, patch);
  if (!record) {
    return NextResponse.json(
      { error: { code: 500, message: "تعذر حفظ آخر جلسة" } },
      { status: 500 }
    );
  }
  return NextResponse.json({ record });
}

export async function DELETE(req: NextRequest) {
  const uid = await authUid(req);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  await clearLastSession(uid);
  return NextResponse.json({ cleared: true });
}
