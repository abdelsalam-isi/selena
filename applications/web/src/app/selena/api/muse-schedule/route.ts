import { NextRequest, NextResponse } from "next/server";
import { resolveUser, forwardCookie } from "@/lib/selena/auth";
import { gatewayCall } from "@/lib/selena/gateway";

export const dynamic = "force-dynamic";

// ─── Phase 5 (Selena like Muse): المهام المجدولة + التغذية + قرص الاستباقية ─
// مسار رفيع فقط: المصادقة هنا، والتخزين كله في هيرمس (muse_scheduled_jobs +
// muse_scheduled_runs + muse_feed_items + muse_proactivity +
// muse_notifications). GET ?view=jobs|feed|proactivity. GET ?id=: مهمة واحدة.
// POST ?action=create {schedule_text, brief, name?, timezone?}: إنشاء مهمة.
// POST ?id=&action=pause|resume|cancel: إدارة المهمة. POST ?id=&action=read
// {item_id}: تمت قراءة عنصر تغذية. POST ?action=set-dial {mode, digest_hour?}.
// POST ?action=digest: فحص الملخّص اليومي الآن (لا يرسل شيئًا إن لم يحن وقته).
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
        { error: { code: res.status, message: "تعذّر الوصول للمهام المجدولة" } },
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
  const view = q.get("view") ?? "feed";
  const id = q.get("id") ?? "";
  if (view === "jobs" && id) {
    return forward(req, "GET", `/v1/muse/schedule/jobs/${encodeURIComponent(id)}`, undefined, { owner });
  }
  if (view === "jobs") {
    return forward(req, "GET", "/v1/muse/schedule/jobs", undefined, {
      owner,
      status: q.get("status") ?? "",
    });
  }
  if (view === "proactivity") {
    return forward(req, "GET", "/v1/muse/schedule/proactivity", undefined, { owner });
  }
  if (view === "runs" && id) {
    return forward(req, "GET", `/v1/muse/schedule/jobs/${encodeURIComponent(id)}/runs`, undefined, { owner });
  }
  return forward(req, "GET", "/v1/muse/schedule/feed", undefined, {
    owner,
    unread_only: q.get("unread_only") ?? "",
  });
}

export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const q = req.nextUrl.searchParams;
  const owner = ownerId(user);
  const id = q.get("id") ?? "";
  const action = q.get("action") ?? "";
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  if (action === "create") {
    const scheduleText = String(body.schedule_text ?? "").trim();
    const brief = String(body.brief ?? "").trim();
    if (!scheduleText || !brief) {
      return NextResponse.json({ error: { code: 400, message: "schedule_text و brief مطلوبان" } }, { status: 400 });
    }
    return forward(req, "POST", "/v1/muse/schedule/jobs", {
      owner,
      schedule_text: scheduleText,
      brief,
      name: String(body.name ?? ""),
      timezone: String(body.timezone ?? ""),
    });
  }
  if (action === "set-dial") {
    const mode = String(body.mode ?? "").trim();
    if (!["off", "digest", "notify"].includes(mode)) {
      return NextResponse.json({ error: { code: 400, message: "mode يجب أن يكون off أو digest أو notify" } }, { status: 400 });
    }
    return forward(req, "POST", "/v1/muse/schedule/proactivity", {
      owner,
      mode,
      digest_hour: body.digest_hour ?? null,
    });
  }
  if (action === "digest") {
    return forward(req, "POST", "/v1/muse/schedule/digest", { owner });
  }
  if (action === "read") {
    const itemId = String(body.item_id ?? "").trim();
    if (!itemId) {
      return NextResponse.json({ error: { code: 400, message: "item_id مطلوب" } }, { status: 400 });
    }
    return forward(req, "POST", `/v1/muse/schedule/feed/${encodeURIComponent(itemId)}/read`, { owner });
  }
  if (!id || (action !== "pause" && action !== "resume" && action !== "cancel")) {
    return NextResponse.json({ error: { code: 400, message: "id و action مطلوبان" } }, { status: 400 });
  }
  return forward(req, "POST", `/v1/muse/schedule/jobs/${encodeURIComponent(id)}/${action}`, {
    owner,
    reason: String(body.reason ?? ""),
  });
}
