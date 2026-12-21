import { NextRequest, NextResponse } from "next/server";
import { resolveUser, forwardCookie } from "@/lib/selena/auth";
import { gatewayCall } from "@/lib/selena/gateway";

export const dynamic = "force-dynamic";

// ─── Phase 4 (Selena like Muse): مهام المشرف ─────────────────────────
// مسار رفيع فقط: المصادقة هنا، والتخزين كله في هيرمس (muse_tasks +
// muse_child_results + muse_events). GET ?run_id=: أبناء التشغيل.
// GET ?id=: مهمة واحدة. GET ?id=&view=result|events|tokens: النتيجة /
// الأحداث (after_id) / الرموز. POST ?id=&action=message {message}:
// توجيه. POST ?id=&action=cancel {reason?}: إلغاء تعاوني.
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
        { error: { code: res.status, message: "تعذر الوصول للمهام" } },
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
  const q = req.nextUrl.searchParams;
  const owner = ownerId(user);
  const runId = q.get("run_id") ?? "";
  const id = q.get("id") ?? "";
  const view = q.get("view") ?? "";
  if (runId) {
    return forward(req, "GET", "/v1/muse/tasks", undefined, { owner, run_id: runId });
  }
  if (id && view === "result") {
    return forward(req, "GET", `/v1/muse/tasks/${encodeURIComponent(id)}/result`, undefined, { owner });
  }
  if (id && view === "events") {
    return forward(req, "GET", `/v1/muse/tasks/${encodeURIComponent(id)}/events`, undefined, {
      owner,
      after_id: q.get("after_id") ?? "0",
    });
  }
  if (id && view === "tokens") {
    return forward(req, "GET", `/v1/muse/tasks/${encodeURIComponent(id)}/tokens`, undefined, { owner });
  }
  if (id) {
    return forward(req, "GET", `/v1/muse/tasks/${encodeURIComponent(id)}`, undefined, { owner });
  }
  return forward(req, "GET", "/v1/muse/tasks/runs", undefined, { owner });
}

export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const q = req.nextUrl.searchParams;
  const id = q.get("id") ?? "";
  const action = q.get("action") ?? "";
  if (!id || (action !== "message" && action !== "cancel")) {
    return NextResponse.json({ error: { code: 400, message: "id و action مطلوبان" } }, { status: 400 });
  }
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  if (action === "message") {
    const message = String(body.message ?? "").trim();
    if (!message) {
      return NextResponse.json({ error: { code: 400, message: "message مطلوب" } }, { status: 400 });
    }
    return forward(req, "POST", `/v1/muse/tasks/${encodeURIComponent(id)}/message`, {
      owner: ownerId(user),
      message,
    });
  }
  return forward(req, "POST", `/v1/muse/tasks/${encodeURIComponent(id)}/cancel`, {
    owner: ownerId(user),
    reason: String(body.reason ?? ""),
  });
}
