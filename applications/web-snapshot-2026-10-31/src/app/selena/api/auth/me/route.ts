import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { isProdBackend } from "@/lib/selena/llm";
import { welcomeRemaining } from "@/lib/selena/credits";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  // P0-B (20261002): session-refresh propagation. When Hermes' auth
  // middleware refreshes an expired access token (30-day refresh cookie) it
  // answers with fresh Set-Cookie headers — forward them verbatim (manual
  // header list) so the browser keeps the live token instead of paying a
  // silent refresh on every subsequent request. Best-effort: the identity
  // answer stands regardless.
  let setCookies: string[] = [];
  if (isProdBackend()) {
    try {
      const upstream = await fetch(
        `${process.env.SELENA_API_BASE || "http://127.0.0.1:8000"}/api/auth/me`,
        {
          headers: { cookie: req.headers.get("cookie") ?? "" },
          cache: "no-store",
          redirect: "manual",
          signal: AbortSignal.timeout(8000),
        }
      );
      const h = upstream.headers as Headers & {
        getSetCookie?: () => string[];
      };
      if (typeof h.getSetCookie === "function") setCookies = h.getSetCookie();
    } catch {
      setCookies = [];
    }
  }
  const headers = new Headers();
  headers.set("Content-Type", "application/json");
  headers.set("Cache-Control", "no-store");
  for (const sc of setCookies) {
    try {
      headers.append("set-cookie", sc);
    } catch {
      // never break the identity probe on a bad upstream cookie
    }
  }
  // WELCOME-50 (أمر المالك 2026-10-19): المتبقي من الرسايل الترحيبية مع
  // هوية المستخدم — عشان الشارة تظهر من لحظة دخول المنصة (مش بعد أول
  // رسالة). الأدمن بياخد null (بلا قيود أصلًا).
  const isAdmin = user.role === "admin" || user.role === "superadmin";
  const welcome =
    user.authenticated && !isAdmin
      ? {
          total: 50,
          remaining: await welcomeRemaining(ownerFilterUserId(user) ?? "").catch(() => 0),
        }
      : null;
  const body = { ...user, ...(welcome ? { welcome } : {}) };
  return new NextResponse(JSON.stringify(body), { status: 200, headers });
}
