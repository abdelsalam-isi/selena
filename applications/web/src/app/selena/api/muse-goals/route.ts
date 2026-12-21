import { NextRequest, NextResponse } from "next/server";
import { resolveUser, forwardCookie } from "@/lib/selena/auth";
import { gatewayCall } from "@/lib/selena/gateway";

export const dynamic = "force-dynamic";

// ─── Phase 2 (Selena like Muse): الأهداف ────────────────────────────
// مسار رفيع فقط: المصادقة هنا، والتخزين كله في هيرمس (GOALS.md +
// صف Task دائم). GET: قائمة الأهداف. POST {title, plan, next_action,
// blocked_on}: إنشاء. PATCH ?id= {status?, plan?, next_action?,
// blocked_on?, title?}: تعديل. DELETE ?id=: حذف.
// ────────────────────────────────────────────────────────────────────

function ownerId(user: { userId: string | null }) {
  return String(user.userId ?? "");
}

async function forward(
  req: NextRequest,
  method: string,
  path: string,
  body?: unknown,
  query?: Record<string, unknown>
) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const cookie = forwardCookie(req);
  try {
    const res = await gatewayCall("hermes", path, method, body, query, cookie);
    if (!res.ok) {
      return NextResponse.json(
        { error: { code: res.status, message: "تعذر الوصول للأهداف" } },
        { status: res.status || 502 }
      );
    }
    return NextResponse.json(res.data, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: { code: 502, message: "البوابة غير متاحة" } }, { status: 502 });
  }
}

export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  return forward(req, "GET", "/v1/muse/goals", undefined, { owner: ownerId(user) });
}

export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const title = String(body.title ?? "").trim();
  if (!title) {
    return NextResponse.json({ error: { code: 400, message: "title مطلوب" } }, { status: 400 });
  }
  return forward(req, "POST", "/v1/muse/goals", {
    owner: ownerId(user),
    title,
    plan: String(body.plan ?? ""),
    next_action: String(body.next_action ?? ""),
    blocked_on: String(body.blocked_on ?? ""),
  });
}

export async function PATCH(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!id) {
    return NextResponse.json({ error: { code: 400, message: "id مطلوب" } }, { status: 400 });
  }
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const fields: Record<string, unknown> = { owner: ownerId(user) };
  for (const k of ["status", "plan", "next_action", "blocked_on", "title"]) {
    if (typeof body[k] === "string") fields[k] = body[k];
  }
  return forward(req, "PATCH", `/v1/muse/goals/${encodeURIComponent(id)}`, fields);
}

export async function DELETE(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!id) {
    return NextResponse.json({ error: { code: 400, message: "id مطلوب" } }, { status: 400 });
  }
  return forward(req, "DELETE", `/v1/muse/goals/${encodeURIComponent(id)}`, undefined, {
    owner: ownerId(user),
  });
}
