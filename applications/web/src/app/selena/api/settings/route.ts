import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { fastForbiddenBody } from "@/lib/selena/fast-gate";
import { rateLimit, rateKey, tooMany } from "@/lib/selena/rate-limit";
import { getUserVoiceList, PREVIEW_VOICES } from "@/lib/selena/voices";
import { sanitizeThemeId, DEFAULT_THEME_ID } from "@/lib/selena/theme-catalog";
import {
  THINKING_LEVELS as REAL_THINKING_LEVELS,
  type ThinkingLevel,
} from "@/lib/selena/llm";

export const dynamic = "force-dynamic";

// T6 — المستويات الحقيقية الثمانية (نفس عقد هيرمس: none/minimal/low/
// medium/high/xhigh/max/ultra). القائمة القديمة (off/light/deep) كانت
// بترد أي مستوى حقيقي → اختيار المستخدم مكانش بيتخزن خالص. القيم
// القديمة المخزنة بتتحول لأقرب مستوى حقيقي (off→none · light→low ·
// medium→medium · deep→high).
const LEGACY_LEVEL: Record<string, ThinkingLevel> = {
  off: "none",
  light: "low",
  medium: "medium",
  deep: "high",
};
function normalizeThinkingLevel(v: string | null | undefined): ThinkingLevel {
  const s = String(v ?? "").toLowerCase();
  if ((REAL_THINKING_LEVELS as string[]).includes(s)) return s as ThinkingLevel;
  return LEGACY_LEVEL[s] ?? "none";
}

// ═══════════════════════════════════════════════════════════════════
// P0.5 (أمر المالك): الإعدادات أصبحت user-scoped — صف خاص بكل مستخدم
// (id = "user:<uid>"). الصف المشترك القديم "local" ما بقاش يُقرأ ولا
// يُكتب: أي مستخدم يعدّل إعدادات غيره أو مجهول يعدّل إعدادات الجميع
// أصبح مستحيلًا. User A vs User B معزولين فعليًا.
// ═══════════════════════════════════════════════════════════════════
function settingsIdFor(uid: string): string {
  return `user:${String(uid).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64) || "anon"}`;
}

async function getSettings(uid: string) {
  return db.userSettings.upsert({
    where: { id: settingsIdFor(uid) },
    update: {},
    create: { id: settingsIdFor(uid) },
  });
}

async function resolveUid(req: NextRequest): Promise<string | null> {
  const user = await resolveUser(req);
  if (!user.authenticated) return null;
  return ownerFilterUserId(user);
}

function shape(s: {
  lang: string | null;
  voice: string | null;
  chatModel: string | null;
  workModel: string | null;
  chatModelProvider: string | null;
  workModelProvider: string | null;
  thinking: boolean | null;
  thinkingLevel: string | null;
  workMode: boolean | null;
  // PARITY-B4 (§1): chat | fast — تجربة الشات المستخدمة (الشغل العمود منفصل)
  chatKind: string | null;
  theme: string | null;
}) {
  const level = normalizeThinkingLevel(s.thinkingLevel);
  // T5 — مزوّد هيرمس (slug صغير/شرطات بس — زي openrouter/zai)
  const slug = (v: string | null | undefined) =>
    typeof v === "string" && /^[a-z0-9-]{1,40}$/.test(v) ? v : null;
  return {
    lang: s.lang ?? "ar",
    voice: s.voice ?? "tongtong",
    chatModel: s.chatModel ?? null,
    workModel: s.workModel ?? null,
    chatModelProvider: slug(s.chatModelProvider),
    workModelProvider: slug(s.workModelProvider),
    thinking: level !== "none" || (s.thinking ?? false),
    thinkingLevel: level,
    workMode: s.workMode,
    // PARITY-B4 (§1): chat (المساعد الكامل) | fast (ردود سريعة) — الافتراضي chat
    chatKind: s.chatKind === "fast" ? "fast" : "chat",
    // FIX-B2 — ثيم الواجهة per-user: id من الكتالوج أو null (الافتراضي)
    theme: sanitizeThemeId(s.theme) ?? DEFAULT_THEME_ID,
  };
}

export async function GET(req: NextRequest) {
  const uid = await resolveUid(req);
  if (!uid) {
    return NextResponse.json(
      { error: { code: 401, message: "سجّل الدخول الأول" } },
      { status: 401 }
    );
  }
  const s = await getSettings(uid);
  const list = await getUserVoiceList(req.headers.get("cookie") ?? "").catch(() => ({
    voices: PREVIEW_VOICES,
    provider: null,
  }));
  return NextResponse.json(
    {
      settings: shape(s),
      voices: list.voices,
      voiceProvider: list.provider,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function PATCH(req: NextRequest) {
  // C4 — نحتاج الدور هنا (resolveUid بيرجع uid بس): chatKind:"fast"
  // للسوبر أدمن فقط.
  const patchUser = await resolveUser(req);
  const uid = patchUser.authenticated ? ownerFilterUserId(patchUser) : null;
  if (!uid) {
    return NextResponse.json(
      { error: { code: 401, message: "سجّل الدخول الأول" } },
      { status: 401 }
    );
  }
  const v = rateLimit(`settings:${rateKey(req, uid)}`, 30, 60_000);
  if (!v.ok) return tooMany(v);
  const body = await req.json().catch(() => ({}));
  // C4 — fast server-side: chatKind:"fast" للسوبر أدمن فقط (fail-closed).
  if (body.chatKind === "fast" && patchUser.role !== "superadmin") {
    return NextResponse.json(fastForbiddenBody(), { status: 403 });
  }
  const data: {
    chatModel?: string | null;
    workModel?: string | null;
    chatModelProvider?: string | null;
    workModelProvider?: string | null;
    voice?: string;
    lang?: string;
    thinking?: boolean;
    thinkingLevel?: string;
    workMode?: boolean;
    // PARITY-B4 (§1): chat | fast — بيتخزن جنب workMode (شات الشغل عمود مستقل)
    chatKind?: string;
    theme?: string | null;
  } = {};
  if ("chatModel" in body) {
    // T5 — معرّفات كتالوج هيرمس (نفس سقف الـ200 اللي الترطيب بيقبله)
    data.chatModel = typeof body.chatModel === "string" && body.chatModel ? body.chatModel.slice(0, 200) : null;
  }
  // موديل شات الشغل (أمر المالك: «اقدر اختار موديل تاني ل شات الشغل»)
  if ("workModel" in body) {
    data.workModel = typeof body.workModel === "string" && body.workModel ? body.workModel.slice(0, 200) : null;
  }
  // T5 — مزوّد هيرمس المختار مع الموديل (كتالوج هيرمس الحقيقي):
  // slug صالح بس أو null (المحلي بيفضل متزامن مع الموديل في المتجر).
  if ("chatModelProvider" in body) {
    data.chatModelProvider =
      typeof body.chatModelProvider === "string" && /^[a-z0-9-]{1,40}$/.test(body.chatModelProvider)
        ? body.chatModelProvider
        : null;
  }
  if ("workModelProvider" in body) {
    data.workModelProvider =
      typeof body.workModelProvider === "string" && /^[a-z0-9-]{1,40}$/.test(body.workModelProvider)
        ? body.workModelProvider
        : null;
  }
  // الصوت: أي id من قائمة المزود الافتراضي (ديناميكي — أمر المالك V26)
  if (typeof body.voice === "string" && body.voice) data.voice = body.voice.slice(0, 60);
  if (typeof body.lang === "string" && ["ar", "en"].includes(body.lang)) data.lang = body.lang;
  if (typeof body.thinking === "boolean") data.thinking = body.thinking;
  // T6 — مستوى التفكير: أحد المستويات الحقيقية الثمانية (أو أحد
  // الأسماء القديمة بتتحول لأقرب مستوى). أي قيمة تانية بتتجاهل.
  if (typeof body.thinkingLevel === "string") {
    const raw = body.thinkingLevel.toLowerCase();
    const level = (REAL_THINKING_LEVELS as string[]).includes(raw)
      ? (raw as ThinkingLevel)
      : LEGACY_LEVEL[raw];
    if (level) {
      data.thinkingLevel = level;
      // none → thinking = false (توافق قديم)
      data.thinking = level !== "none";
    }
  }
  if (typeof body.workMode === "boolean") data.workMode = body.workMode;
  // PARITY-B4 (§1): تجربة الشات — chat أو fast بس (أي قيمة تانية تتجاهل)
  if (typeof body.chatKind === "string") {
    data.chatKind = body.chatKind === "fast" ? "fast" : "chat";
  }
  // FIX-B2 — الثيم per-user: allowlist صارم (كتالوج الثيمات، ≤40 حرف).
  // القيمة null/غير الصالحة بترجّع الافتراضي — مفيش أي نص حر بيتخزن.
  if ("theme" in body) {
    data.theme = sanitizeThemeId(body.theme) ?? DEFAULT_THEME_ID;
  }
  await getSettings(uid);
  const s = await db.userSettings.update({ where: { id: settingsIdFor(uid) }, data });
  const list = await getUserVoiceList(req.headers.get("cookie") ?? "").catch(() => ({
    voices: PREVIEW_VOICES,
    provider: null,
  }));
  return NextResponse.json({
    settings: shape(s),
    voices: list.voices,
    voiceProvider: list.provider,
  });
}
