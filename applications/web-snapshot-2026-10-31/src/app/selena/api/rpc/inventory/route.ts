import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { RPC_INVENTORY, rpcInventorySummary } from "@/lib/selena/rpc-inventory";

export const dynamic = "force-dynamic";

// GET /selena/api/rpc/inventory — الجرد النهائي الموحد (حسم الأرقام):
// documented (223 بوابة الإنتاج) / internal (39) / الحالات لكل ميثود.
// V33 — مساعد اكتشاف القدرات لأي مستخدم موثوق (بلا مجهول).
export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  return NextResponse.json(
    {
      summary: rpcInventorySummary(),
      methods: RPC_INVENTORY,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
