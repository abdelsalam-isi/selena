import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { getUserVoiceList, PREVIEW_VOICES } from "@/lib/selena/voices";

export const dynamic = "force-dynamic";

// ═══════════════════════════════════════════════════════════════════
// صوت المستخدم (أمر المالك نقطة ٢٠): Settings → Voice — كل مستخدم
// حر في اختيار صوته من أصوات المزود **الحقيقية** (كتالوج حي)، وبيتخزن
// per-user في الداتابيز (Setting: voice.user.<userId>) — وبيستخدم في:
//   • Live Voice (الليف) — بيتنقل من الفرونت لمحرك اللايف مع كل جلسة
//   • TTS — زرار الصوت في الرسايل بيبعت صوت المستخدم
// مفيش رجوع للصوت الافتراضي من غير سبب — والافتراضي بيستخدم بس لما
// المستخدم ميبعتش اختياره.
// ═══════════════════════════════════════════════════════════════════

function voiceKey(uid: string): string {
  return `voice.user.${String(uid).replace(/[^a-zA-Z0-9_-]/g, "")}`;
}

async function readUserVoice(uid: string): Promise<{ liveVoice: string | null; ttsVoice: string | null }> {
  try {
    const row = await db.setting.findUnique({ where: { key: voiceKey(uid) } });
    if (!row?.value) return { liveVoice: null, ttsVoice: null };
    const parsed = JSON.parse(row.value) as { liveVoice?: string; ttsVoice?: string };
    return {
      liveVoice: typeof parsed.liveVoice === "string" ? parsed.liveVoice : null,
      ttsVoice: typeof parsed.ttsVoice === "string" ? parsed.ttsVoice : null,
    };
  } catch {
    return { liveVoice: null, ttsVoice: null };
  }
}

async function writeUserVoice(uid: string, v: { liveVoice?: string | null; ttsVoice?: string | null }): Promise<void> {
  const cur = await readUserVoice(uid);
  const next = {
    liveVoice: typeof v.liveVoice === "string" ? v.liveVoice.slice(0, 80) : cur.liveVoice,
    ttsVoice: typeof v.ttsVoice === "string" ? v.ttsVoice.slice(0, 80) : cur.ttsVoice,
  };
  await db.setting.upsert({
    where: { key: voiceKey(uid) },
    update: { value: JSON.stringify(next) },
    create: { key: voiceKey(uid), value: JSON.stringify(next) },
  });
}

// GET — أصوات المستخدم + الكتالوج الحقيقي من المزود
export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const mine = await readUserVoice(uid);
  const cookie = req.headers.get("cookie") ?? "";
  const catalog = await getUserVoiceList(cookie).catch(() => ({ voices: PREVIEW_VOICES, provider: null }));
  return NextResponse.json(
    {
      userId: uid,
      liveVoice: mine.liveVoice,
      ttsVoice: mine.ttsVoice,
      voices: catalog.voices, // أصوات حقيقية من المزود (أو قايمة معاينة أمينة في السندبوكس)
      provider: catalog.provider,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

// PUT — حفظ اختيار المستخدم (per-user في الداتابيز)
export async function PUT(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const body = (await req.json().catch(() => ({}))) as { liveVoice?: string; ttsVoice?: string };
  await writeUserVoice(uid, body);
  const mine = await readUserVoice(uid);
  return NextResponse.json({
    saved: true,
    liveVoice: mine.liveVoice,
    ttsVoice: mine.ttsVoice,
    messageAr: "صوتك اتحفظ — هيتستخدم في اللايف والـTTS من دلوقتي",
  });
}
