import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { getMoaConfig, saveMoaConfig, type MoaConfig } from "@/lib/selena/openrouter";

export const dynamic = "force-dynamic";

// ─── خلطة الوكلاء MoA (أمر المالك: «حتى الـMoA أنا بحدده… أفضل حبة
// أغير موديل») — GET الحالة، PATCH تعديل (أدمن بس) ─────────────────
export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const moa = await getMoaConfig();
  return NextResponse.json({ moa }, { headers: { "Cache-Control": "no-store" } });
}

export async function PATCH(req: NextRequest) {
  const user = await resolveUser(req);
  const isAdmin = user.role === "superadmin";
  if (!isAdmin) {
    return NextResponse.json(
      { error: { code: 403, message: "تعديل خلطة الوكلاء للمالك بس" } },
      { status: 403 }
    );
  }
  const body = (await req.json().catch(() => ({}))) as Partial<MoaConfig>;
  const moa = await saveMoaConfig(body);
  return NextResponse.json({ moa });
}
