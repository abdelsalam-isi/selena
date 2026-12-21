import { NextRequest, NextResponse } from "next/server";
import { RPC_REGISTRY, rpcAuthLevel, RPC_SPEND_METHODS } from "@/lib/selena/rpc-registry";
import { GatewayError } from "@/lib/selena/gateway";
import { resolveUser } from "@/lib/selena/auth";
import { rateLimit, rateKey, tooMany } from "@/lib/selena/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// ═══════════════════════════════════════════════════════════════════
// POST /selena/api/rpc {method, params} — بوابة JSON-RPC الداخلية.
// P0.4 (أمر المالك): كل ميثود لازم تعدي الترخيص قبل التنفيذ —
//   • "user" (الافتراضي): لازم جلسة → 401 للمجهول
//   • "admin": لازم admin/superadmin → 403
//   • "public": كتالوجات ستاتيكية فقط
// + ميثودز الإنفاق عليها rate limit أضيق من الباقي.
// ═══════════════════════════════════════════════════════════════════
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const method = typeof body.method === "string" ? body.method : "";
  const params =
    body.params && typeof body.params === "object" && !Array.isArray(body.params)
      ? (body.params as Record<string, unknown>)
      : {};
  // ── هوية المستخدم — قبل الكتالوج عشان قائمة الميثودز (V33: بلا
  // تسريب لينا للمجهول — الليست بتترسل للموثوقين بس للـdiscovery)
  const user = await resolveUser(req);
  const known = user.authenticated ? Object.keys(RPC_REGISTRY) : undefined;

  const entry = RPC_REGISTRY[method];
  if (!entry) {
    return NextResponse.json(
      {
        error: {
          code: -32601,
          message: `الميثود «${method}» مش معروف`,
          data: { available: known },
        },
      },
      { status: 404 }
    );
  }

  // ── الترخيص (قبل أي handler) ──
  const level = rpcAuthLevel(method);
  if (level !== "public") {
    if (!user.authenticated || !user.userId) {
      return NextResponse.json(
        { error: { code: 401, message: "سجّل الدخول الأول" } },
        { status: 401 }
      );
    }
    if (level === "admin" && user.role !== "admin" && user.role !== "superadmin") {
      return NextResponse.json(
        { error: { code: 403, message: "الميثود ده للإدارة بس" } },
        { status: 403 }
      );
    }
  }

  // ── Rate limiting: الإنفاق أضيق من القراءة ──
  const uid = user.authenticated ? String(user.userId) : null;
  if (RPC_SPEND_METHODS.has(method)) {
    const v = rateLimit(`rpc-spend:${rateKey(req, uid)}`, 12, 60_000);
    if (!v.ok) return tooMany(v);
  } else {
    const v = rateLimit(`rpc:${rateKey(req, uid)}`, 60, 60_000);
    if (!v.ok) return tooMany(v);
  }

  try {
    const result = await entry.handler(params, req);
    return NextResponse.json(result ?? { ok: true });
  } catch (err) {
    if (err instanceof GatewayError) {
      const status =
        err.code === 401 || err.code === 403 || err.code === 404
          ? err.code
          : err.code === 429
            ? 429
            : 400;
      return NextResponse.json({ error: { code: err.code, message: err.message, data: err.detail } }, { status });
    }
    const message = (err as Error).message ?? "فشل تنفيذ الميثود";
    return NextResponse.json({ error: { code: -32000, message } }, { status: 500 });
  }
}
