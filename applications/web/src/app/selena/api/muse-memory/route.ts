import { NextRequest, NextResponse } from "next/server";
import { resolveUser, forwardCookie } from "@/lib/selena/auth";
import { gatewayCall } from "@/lib/selena/gateway";

export const dynamic = "force-dynamic";

// ─── Phase 2 (Selena like Muse): طبقة الذاكرة الملفية ───────────────
// مسار رفيع فقط: المصادقة هنا، والتخزين كله في هيرمس
// (GET /v1/muse/memory/files | /v1/muse/memory/file).
// GET ?name= : محتوى ملف واحد. PUT {name, content}: حفظ ملف.
// DELETE ?name= : حذف صفحة شخص أو يومية (الملفات الأساسية لا تُحذف).
// ────────────────────────────────────────────────────────────────────

function ownerId(user: { userId: string | null }) {
  return String(user.userId ?? "");
}

export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const owner = ownerId(user);
  const name = req.nextUrl.searchParams.get("name") ?? "";
  const cookie = forwardCookie(req);
  try {
    const res = name
      ? await gatewayCall("hermes", "/v1/muse/memory/file", "GET", undefined, { owner, name }, cookie)
      : await gatewayCall("hermes", "/v1/muse/memory/files", "GET", undefined, { owner }, cookie);
    if (!res.ok) {
      return NextResponse.json(
        { error: { code: res.status, message: "تعذر تحميل ملفات الذاكرة" } },
        { status: res.status || 502 }
      );
    }
    return NextResponse.json(res.data, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: { code: 502, message: "البوابة غير متاحة" } }, { status: 502 });
  }
}

export async function PUT(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const body = (await req.json().catch(() => ({}))) as { name?: string; content?: string };
  const name = String(body.name ?? "").trim();
  const content = typeof body.content === "string" ? body.content : "";
  if (!name) {
    return NextResponse.json({ error: { code: 400, message: "name مطلوب" } }, { status: 400 });
  }
  const cookie = forwardCookie(req);
  try {
    const res = await gatewayCall(
      "hermes",
      "/v1/muse/memory/file",
      "PUT",
      { owner: ownerId(user), name, content },
      undefined,
      cookie
    );
    if (!res.ok) {
      return NextResponse.json(
        { error: { code: res.status, message: "تعذر حفظ الملف" } },
        { status: res.status || 502 }
      );
    }
    return NextResponse.json(res.data, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: { code: 502, message: "البوابة غير متاحة" } }, { status: 502 });
  }
}

export async function DELETE(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const name = req.nextUrl.searchParams.get("name") ?? "";
  if (!name) {
    return NextResponse.json({ error: { code: 400, message: "name مطلوب" } }, { status: 400 });
  }
  const cookie = forwardCookie(req);
  try {
    const res = await gatewayCall(
      "hermes",
      "/v1/muse/memory/file",
      "DELETE",
      undefined,
      { owner: ownerId(user), name },
      cookie
    );
    if (!res.ok) {
      return NextResponse.json(
        { error: { code: res.status, message: "تعذر حذف الملف" } },
        { status: res.status || 502 }
      );
    }
    return NextResponse.json(res.data, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: { code: 502, message: "البوابة غير متاحة" } }, { status: 502 });
  }
}
