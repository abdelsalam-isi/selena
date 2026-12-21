// POST /selena/api/developer/keys/[id]/rotate — تدوير مفتاح (2026-10-18):
// مفتاح جديد بنفس الاسم والscopes (سر جديد يظهر مرة واحدة) + إلغاء
// القديم ذريًا في نفس المعاملة. بدون expiresInDays صريح بيتورتث
// نافذة انتهاء المفتاح القديم.
import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { rateLimit, rateKey, tooMany } from "@/lib/selena/rate-limit";
import { rotateApiKey } from "@/lib/selena/api-keys";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  // نفس حد إنشاء المفاتيح (التدوير = إنشاء + إلغاء)
  const v = rateLimit(`devkeys:${rateKey(req, uid)}`, 10, 60_000);
  if (!v.ok) return tooMany(v);

  const body = (await req.json().catch(() => ({}))) as { expiresInDays?: number };
  const expiryRaw = Number(body.expiresInDays);
  const expiresInDays =
    Number.isFinite(expiryRaw) && expiryRaw >= 1 && expiryRaw <= 365 ? Math.floor(expiryRaw) : null;

  const { id } = await ctx.params;
  const rotated = await rotateApiKey(String(uid), String(id).slice(0, 80), { expiresInDays });
  if (!rotated) {
    return NextResponse.json(
      { error: { code: 404, message: "المفتاح مش موجود أو ملغي — التدوير للمفاتيح النشطة فقط" } },
      { status: 404 }
    );
  }
  // السر الجديد يظهر هنا مرة واحدة فقط — القديم اتلغى فورًا
  return NextResponse.json(
    {
      key: rotated.key,
      row: rotated.row,
      oldId: rotated.oldId,
      note: "المفتاح القديم اتلغى فورًا — احفظ الجديد دلوقتي (مش هيتعرض تاني)",
    },
    { status: 201, headers: { "Cache-Control": "no-store" } }
  );
}
