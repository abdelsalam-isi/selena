import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { getPetProfile, upsertPetProfile, bustPetProfileCache, type PetProfilePatch } from "@/lib/selena/pet-profile";

export const dynamic = "force-dynamic";

// ═══════════════════════════════════════════════════════════════════
// بروفايل البتكس في الشات (V29-PET نقطة ٤٠) — per-user حقيقي من
// resolveUser/ownerFilterUserId (زي voice-settings): كل مستخدم صفه
// الخاص في PetProfile. مفيش global singleton — pets-demo القديم
// للصفحة القديمة بس ومش بيتلمس هنا خالص.
// GET  → البروفايل (أو الافتراضي لو المستخدم لمسهوش)
// PUT  → حفظ التعديلات (upsert بالملكية)
// ═══════════════════════════════════════════════════════════════════

// GET — بروفايل بتكس المستخدم
export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  try {
    const profile = await getPetProfile(uid);
    return NextResponse.json(profile, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json(
      { error: { code: 500, message: "تعذر قراءة بروفايل البتكس" } },
      { status: 500 }
    );
  }
}

// PUT — حفظ التعديلات (per-user)
export async function PUT(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const body = (await req.json().catch(() => ({}))) as PetProfilePatch;
  try {
    const profile = await upsertPetProfile(uid, body);
    bustPetProfileCache(uid); // الأحداث الحية تشوف التغيير فورًا
    return NextResponse.json({
      saved: true,
      ...profile,
      messageAr: "إعدادات البتكس في الشات اتحفظت",
    });
  } catch {
    return NextResponse.json(
      { error: { code: 500, message: "تعذر حفظ بروفايل البتكس" } },
      { status: 500 }
    );
  }
}
