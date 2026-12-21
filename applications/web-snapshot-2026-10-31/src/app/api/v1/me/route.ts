// GET /api/v1/me — هوية المفتاح + المستخدم + الباقة + الحدود (صدق كامل)
import { NextRequest, NextResponse } from "next/server";
import { authenticateApiRequest, API_RATE_LIMITS } from "@/lib/selena/api-auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateApiRequest(req, "usage");
  if (!auth.ok) return NextResponse.json({ error: { code: auth.code, message: auth.message } }, { status: auth.status });
  const { principal, user } = auth.caller;
  return NextResponse.json(
    {
      key: {
        id: principal.keyId,
        prefix: principal.prefix,
        name: principal.appName ?? null,
        scopes: principal.scopes,
      },
      user: {
        id: user.userId,
        displayName: user.displayName,
        role: user.role,
        plan: user.plan,
        paying: user.paying,
        credits: user.credits,
        usesLeft: user.usesLeft,
        dailyLeft: user.dailyLeft,
      },
      limits: {
        chatPerMinute: API_RATE_LIMITS.chat.limit,
        generalPerMinute: API_RATE_LIMITS.general.limit,
        note: "الباقة والرصيد من نظام الاشتراكات نفسه — المفتاح لا يرفع أي حد",
      },
      api: { version: "v1", docs: "/api/v1", mcp: "/api/v1/mcp" },
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
