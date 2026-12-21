import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { fetchCatalog } from "@/lib/selena/openrouter";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// GET — كتالوج OpenRouter كامل (أمر المالك: «تظهرلي كل الموديلات بتاعة
// OpenRouter») — الكتالوج عام لكن التصفح الكامل ده للأدمن/المالك بس.
export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  const isAdmin = user.role === "superadmin";
  if (!isAdmin) {
    return NextResponse.json(
      { error: { code: 403, message: "كتالوج OpenRouter الكامل للمالك بس — باقي المستخدمين شايفين التشكيلة المسموحة" } },
      { status: 403 }
    );
  }
  try {
    const q = req.nextUrl.searchParams.get("q")?.trim().toLowerCase() ?? "";
    const onlyFree = req.nextUrl.searchParams.get("free") === "1";
    let models = await fetchCatalog();
    if (onlyFree) models = models.filter((m) => m.free);
    if (q) {
      models = models.filter(
        (m) => m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q) || m.provider.toLowerCase().includes(q)
      );
    }
    return NextResponse.json(
      { models: models.slice(0, 400), total: models.length },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    return NextResponse.json(
      { error: { code: 502, message: `تعذر جلب كتالوج OpenRouter — ${(err as Error).message ?? ""}` } },
      { status: 502 }
    );
  }
}
