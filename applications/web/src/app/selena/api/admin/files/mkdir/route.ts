// SELENA-PARITY (2026-10-05) — مساحة ملفات هيرمس (أمر المالك: تطابق ١٠٠٪).
import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { gatewayCall } from "@/lib/selena/gateway";
import { effectiveHermesCookie } from "@/lib/selena/hermes-agent";

export const dynamic = "force-dynamic";
const DASH = () => process.env.SELENA_API_BASE || "http://127.0.0.1:8000";

async function requireAdmin(req: NextRequest) {
  const u = await resolveUser(req);
  if (!u.authenticated) return { e: NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 }) };
  if (u.role !== "admin" && u.role !== "superadmin") return { e: NextResponse.json({ error: { code: 403, message: "للإدارة بس" } }, { status: 403 }) };
  return { e: null, cookie: req.headers.get("cookie") ?? "" };
}

export async function POST(req: NextRequest) {
  const a = await requireAdmin(req);
  if (a.e) return a.e;
  const body = await req.json().catch(() => ({}));
  const path = String((body as { path?: string }).path ?? "").trim();
  if (!path) return NextResponse.json({ error: { code: 400, message: "مسار مطلوب" } }, { status: 400 });
  // AUDIT-C: رفض تسلسل المسارات قبل التمرير للبوابة — نفس قاعدة
  // DELETE في /admin/files (كان المسار يُمرَّر بلا أي فحص من سيلينا).
  if (path.includes("..")) return NextResponse.json({ error: { code: 400, message: "مسار غير صالح" } }, { status: 400 });
  const res = await gatewayCall("dashboard", "/api/files/mkdir", "POST", { path }, undefined, a.cookie!);
  return NextResponse.json(res.data ?? {}, { status: res.status, headers: { "Cache-Control": "no-store" } });
}
