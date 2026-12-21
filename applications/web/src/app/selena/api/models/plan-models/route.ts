import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser } from "@/lib/selena/auth";

export const dynamic = "force-dynamic";

// ── موديلات الفئات (أمر المالك V26): «اضيف بردو اني اقدر اختار الموديل
// معين للمستخدمين المجانين ويبقي التدوير التلقائي يكون فوول باك فيبقي
// كدا بختار موديل للناس المجانين للشات بتاعهم وموديل للناس اللي دافعه
// وكدا كدا شات الشغل هيبقي عند الاثنين موحد» ──
// Setting keys: models.freeUser · models.paidUser · models.workUser
// (شات الشغل موحد للفئتين). التدوير التلقائي فوول باك جوا llm.ts.

interface PlanModels {
  freeUser: string | null;
  paidUser: string | null;
  workUser: string | null;
}

const FIELDS: { key: keyof PlanModels; label: string }[] = [
  { key: "freeUser", label: "موديل المجانين" },
  { key: "paidUser", label: "موديل المدفوعين" },
  { key: "workUser", label: "موديل شات الشغل (موحد)" },
];

async function readPlanModels(): Promise<PlanModels> {
  const rows = await Promise.all(
    FIELDS.map(async (f) => {
      const row = await db.setting
        .findUnique({ where: { key: `models.${f.key}` } })
        .catch(() => null);
      return [f.key, row?.value || null] as const;
    })
  );
  return Object.fromEntries(rows) as unknown as PlanModels;
}

export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const models = await readPlanModels();
  return NextResponse.json(models, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated || user.role !== "superadmin") {
    return NextResponse.json(
      { error: { code: 403, message: "تحديد موديلات الفئات للسوبر أدمن بس" } },
      { status: 403 }
    );
  }
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const patch: Partial<PlanModels> = {};
  for (const f of FIELDS) {
    if (f.key in body) {
      const v = body[f.key];
      patch[f.key] =
        typeof v === "string" && v && /^[a-z0-9][a-z0-9\/.:-]{2,160}$/i.test(v)
          ? v.slice(0, 160)
          : null;
    }
  }
  if (!Object.keys(patch).length) {
    return NextResponse.json({ error: { code: 400, message: "مفيش حاجة تتحدث" } }, { status: 400 });
  }
  for (const [key, value] of Object.entries(patch)) {
    const settingKey = `models.${key}`;
    if (value) {
      await db.setting.upsert({
        where: { key: settingKey },
        update: { value },
        create: { key: settingKey, value },
      });
    } else {
      await db.setting.delete({ where: { key: settingKey } }).catch(() => undefined);
    }
  }
  const models = await readPlanModels();
  return NextResponse.json({ ok: true, ...models });
}
