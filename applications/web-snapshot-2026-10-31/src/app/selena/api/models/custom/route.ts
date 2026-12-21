import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { getCustomModels, addCustomModel, removeCustomModel } from "@/lib/selena/openrouter";

export const dynamic = "force-dynamic";

// ─── الموديلات المخصصة (اللي المالك بيثبتها من الكتالوج) ───────────
// GET    → القائمة
// POST   → إضافة موديل { id, name?, provider?, contextWindow?, inputCost?, outputCost?, tested? }
// DELETE → حذف ?id=
export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  const isAdmin = user.role === "superadmin";
  if (!isAdmin) {
    return NextResponse.json({ models: [] });
  }
  const models = await getCustomModels();
  return NextResponse.json({ models }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  const isAdmin = user.role === "superadmin";
  if (!isAdmin) {
    return NextResponse.json(
      { error: { code: 403, message: "تثبيت الموديلات للمالك بس" } },
      { status: 403 }
    );
  }
  const body = (await req.json().catch(() => ({}))) as {
    id?: string;
    name?: string;
    provider?: string;
    contextWindow?: string;
    inputCost?: string;
    outputCost?: string;
    tested?: boolean;
  };
  const id = String(body.id ?? "").trim();
  if (!id) {
    return NextResponse.json({ error: { code: 400, message: "ID الموديل مطلوب" } }, { status: 400 });
  }
  try {
    const models = await addCustomModel({
      id,
      name: body.name,
      provider: body.provider,
      contextWindow: body.contextWindow,
      inputCost: body.inputCost,
      outputCost: body.outputCost,
      tested: body.tested,
    });
    return NextResponse.json({ models });
  } catch (err) {
    return NextResponse.json(
      { error: { code: 500, message: (err as Error).message ?? "فشل التثبيت" } },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const user = await resolveUser(req);
  const isAdmin = user.role === "superadmin";
  if (!isAdmin) {
    return NextResponse.json(
      { error: { code: 403, message: "إدارة الموديلات للمالك بس" } },
      { status: 403 }
    );
  }
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!id) {
    return NextResponse.json({ error: { code: 400, message: "id مطلوب" } }, { status: 400 });
  }
  const models = await removeCustomModel(id);
  return NextResponse.json({ models });
}
