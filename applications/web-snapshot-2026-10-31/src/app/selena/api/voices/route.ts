import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import {
  getAudioProviders,
  getVoiceDefaults,
  getUserVoiceList,
  voicesForModel,
  isHermesTtsProvider,
  type AudioProvider,
} from "@/lib/selena/voices";
import {
  fetchHermesGroupedVoices,
  hermesVoiceOptions,
  type HermesVoiceProviderEntry,
} from "@/lib/selena/hermes-audio";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// ═══════════════════════════════════════════════════════════════════
// V36-3 — HERMES-FIRST: توحيد «رصيفان صوتيان» على هرمس /api/audio.
//
// GET — الكتالوج الموحد:
//   • مصدر النطق (tts) + قايمة أصوات المستخدمين = هرمس
//     /api/audio/voices/grouped (edge: ٣٢ صوتًا عربيًا / ١٠ لهجات) — نفس
//     مصدر صفحة «الصوت»، وكل voice_id بينطق فعليًا عبر هرمس
//     POST /api/audio/speak.
//   • المايك (stt) والموسيقى/الغناء (music): هرمس ما عندهوش كتالوج ليهم
//     (grouped = سطح نطق بس) → بيفضلوا من قايمة OpenRouter الموجودة،
//     وعلامة sections بتقول مصدر كل قسم بصدق.
//   • لو هرمش متاح → فولباك صادق: نفس رد ما قبل V36-3 بالظبط +
//     source:"fallback" + fallbackReason — ممنوع أي كتالوج هرمش وهمي.
//
// POST — تثبيت الافتراضيات (السوبر أدمن بس): نفس القواعد القديمة، مع
// قبول مزودات هرمس (edge/elevenlabs) للنطق وتحديث التحقق للكتالوج الموحد.
// ═══════════════════════════════════════════════════════════════════

/** تحويل مدخل مزود من كتالوج هرمس المجمّع لشكل AudioProvider المستهلك */
function hermesProviderToUi(p: HermesVoiceProviderEntry): AudioProvider {
  return {
    id: p.id,
    name: p.label_ar || p.id,
    provider: "hermes",
    kind: "tts",
    contextLength: 0,
    inputCost: "—",
    outputCost: "—",
    // edge مجاني وفوري على هرمس؛ elevenlabs محتاج مفتاح API هناك
    free: p.id === "edge",
    voiceCount: Number(p.count ?? 0) || 0,
    canSing: false,
  };
}

// GET — كتالوج مزودين الصوت الموحد (هرمس أولًا للنطق والأصوات).
export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const cookie = req.headers.get("cookie") ?? "";
  const voicesFor = req.nextUrl.searchParams.get("voicesFor");
  if (voicesFor) {
    // V36-3: أصوات مزود هرمس (edge) من كتالوج هرمس الحي — لو هرمش متاح
    // بنرجّع قايمة فاضية (صادقة) بدل اختلاق «default» لمزود هرمس
    if (isHermesTtsProvider(voicesFor)) {
      const opts = await hermesVoiceOptions(cookie);
      return NextResponse.json(
        { voices: opts, source: opts.length ? "hermes" : "fallback" },
        { headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json({ voices: voicesForModel(voicesFor.slice(0, 160)) });
  }
  try {
    // كتالوج OpenRouter بيتحمل بره الـPromise.all عشان لو وقع وعندنا
    // كتالوج هرمس حي، الأقسام اللي منه (stt/music) بترجع فاضية بملاحظة
    // صادقة — مش إسقاط الرد كله
    let openrouterProviders: AudioProvider[] = [];
    let openrouterError: string | null = null;
    try {
      openrouterProviders = await getAudioProviders();
    } catch (err) {
      openrouterError = (err as Error).message ?? "كتالوج OpenRouter وقع";
    }
    const [defaults, list, hermes] = await Promise.all([
      getVoiceDefaults(),
      getUserVoiceList(req.headers.get("cookie") ?? ""),
      fetchHermesGroupedVoices(cookie),
    ]);

    if (hermes.ok) {
      // ── المصدر الموحد: هرمس حي ──────────────────────────────────
      // (ok:true من normalizeGrouped يعني groups غير فاضية بالضرورة)
      return NextResponse.json(
        {
          providers: {
            // النطق من هرمس (edge متاح + elevenlabs بمالصقها الصادق)
            tts: hermes.payload.providers.map(hermesProviderToUi),
            // هرمس ما عندهوش كتالوج موديلات تفريغ (تنفيذ التفريغ عنده عبر
            // /api/audio/transcribe بس مش كتالوج) → OpenRouter بيمسك القسم
            stt: openrouterProviders.filter((p) => p.kind === "stt"),
            // هرمس ما عندهوش فئة موسيقى/غناء (HERMES_TTS_GAP) → OpenRouter
            music: openrouterProviders.filter((p) => p.kind === "music"),
          },
          defaults,
          voices: list.voices,
          provider: list.provider,
          defaultVoice: list.defaultVoice,
          // أمانة المصدر — قسم قسم
          source: "hermes",
          sections: {
            tts: "hermes",
            stt: openrouterError ? "unavailable" : "openrouter",
            music: openrouterError ? "unavailable" : "openrouter",
            voices: list.engine,
          },
          hermes: {
            provider: hermes.payload.provider,
            count: hermes.payload.count,
            dialects: hermes.payload.dialects,
            sample_text: hermes.payload.sample_text ?? undefined,
          },
          ...(openrouterError ? { openrouterError } : {}),
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    // ── فولباك صادق: هرمش متاح → نفس رد ما قبل V36-3 + علامة المصدر ──
    // لو كتالوج OpenRouter كمان واقع → مفيش أي مصدر حي: 502 صادق
    if (openrouterError) {
      return NextResponse.json(
        {
          error: {
            code: 502,
            message: `مفيش مصدر صوتي متاح: هرمس (${hermes.reason}) + OpenRouter (${openrouterError})`,
          },
        },
        { status: 502 }
      );
    }
    return NextResponse.json(
      {
        providers: {
          tts: openrouterProviders.filter((p) => p.kind === "tts"), // نطق كلامي حقيقي بس
          stt: openrouterProviders.filter((p) => p.kind === "stt"),
          music: openrouterProviders.filter((p) => p.kind === "music"), // غناء/موسيقى — لنظام الغناء
        },
        defaults,
        voices: list.voices,
        provider: list.provider,
        defaultVoice: list.defaultVoice,
        source: "fallback",
        sections: { tts: "openrouter", stt: "openrouter", music: "openrouter", voices: list.engine },
        fallbackReason: hermes.reason,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    return NextResponse.json(
      { error: { code: 502, message: (err as Error).message ?? "تعذر جلب مزودين الصوت" } },
      { status: 502 }
    );
  }
}

// POST — تثبيت الافتراضيات (السوبر أدمن بس):
// { tts?: model|null, ttsVoice?: voice|null, stt?: model|null, music?: model|null }
// موديلات الموسيقى مرفوضة في tts (وترفض برسالة واضحة) — ومسموحة في music.
// V36-3: tts بيقبل كمان مزودات هرمس (edge/elevenlabs) — وttsVoice بتاع
// مزود هرمس بيتحقق من كتالوج هرمس الحي.
export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated || user.role !== "superadmin") {
    return NextResponse.json({ error: { code: 403, message: "تثبيت الافتراضيات للسوبر أدمن بس" } }, { status: 403 });
  }
  const cookie = req.headers.get("cookie") ?? "";
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const patch: { tts?: string | null; ttsVoice?: string | null; stt?: string | null; music?: string | null } = {};
  if ("tts" in body) patch.tts = typeof body.tts === "string" ? body.tts.slice(0, 160) : null;
  if ("ttsVoice" in body) patch.ttsVoice = typeof body.ttsVoice === "string" ? body.ttsVoice.slice(0, 80) : null;
  if ("stt" in body) patch.stt = typeof body.stt === "string" ? body.stt.slice(0, 160) : null;
  if ("music" in body) patch.music = typeof body.music === "string" ? body.music.slice(0, 160) : null;
  if (!Object.keys(patch).length) {
    return NextResponse.json({ error: { code: 400, message: "مفيش حاجة تتثبت" } }, { status: 400 });
  }
  // تحقق إن المزودين موجودين فعلًا في الكتالوج الموحد بالنوع الصح
  // (هرمس أولًا للنطق؛ المايك/الغناء من OpenRouter زي ما هما)
  let sttMusicProviders: Awaited<ReturnType<typeof getAudioProviders>> = [];
  let sttMusicCatalogOk = true;
  try {
    sttMusicProviders = await getAudioProviders();
  } catch {
    // الكتالوج وقع — نسمح بالتثبيت لو الـID سليم الشكل (سيتحقق وقت الاستخدام)
    sttMusicCatalogOk = false;
  }
  let ttsAllowed: Set<string> | null = null;
  let ttsSource: "hermes" | "openrouter" = "openrouter";
  try {
    const hermes = await fetchHermesGroupedVoices(cookie);
    if (hermes.ok) {
      ttsAllowed = new Set(hermes.payload.providers.map((p) => p.id));
      ttsSource = "hermes";
    } else if (sttMusicCatalogOk) {
      ttsAllowed = new Set(sttMusicProviders.filter((p) => p.kind === "tts").map((p) => p.id));
    }
  } catch {
    ttsAllowed = null; // كتالوج النطق كله وقع — نفس فلسفة السماح القديمة
  }
  if (patch.tts && ttsAllowed && !ttsAllowed.has(patch.tts)) {
    return NextResponse.json(
      {
        error: {
          code: 400,
          message:
            ttsSource === "hermes"
              ? `المزود ده مش من مزودات النطق على هرمس (${[...ttsAllowed].join(", ")}) — وموديلات الموسيقى بتتحط في تبويب الغناء`
              : "المزود ده مش موديل نطق كلامي (TTS) على OpenRouter — موديلات الموسيقى بتتحط في تبويب الغناء",
        },
      },
      { status: 400 }
    );
  }
  if (patch.stt && sttMusicCatalogOk) {
    const ok = sttMusicProviders.some((p) => p.id === patch.stt && p.kind === "stt");
    if (!ok) {
      return NextResponse.json({ error: { code: 400, message: "المزود ده مش بيقبل صوت (STT) على OpenRouter" } }, { status: 400 });
    }
  }
  if (patch.music && sttMusicCatalogOk) {
    const ok = sttMusicProviders.some((p) => p.id === patch.music && p.kind === "music");
    if (!ok) {
      return NextResponse.json({ error: { code: 400, message: "المزود ده مش موديل موسيقى/غناء على OpenRouter" } }, { status: 400 });
    }
  }
  // V36-3: الصوت الافتراضي لمزود هرمس لازم يكون من كتالوج هرمس الحي
  // (لو هرمش متاح بنكمل بنفس فلسفة «سيتحقق وقت الاستخدام»)
  if (patch.ttsVoice) {
    const currentDefaults =
      patch.tts === undefined ? await getVoiceDefaults().catch(() => null) : null;
    const effectiveTts = patch.tts !== undefined ? patch.tts : currentDefaults?.tts ?? null;
    if (effectiveTts && isHermesTtsProvider(effectiveTts)) {
      const opts = await hermesVoiceOptions(cookie);
      if (
        opts.length &&
        !opts.some((v) => v.id.toLowerCase() === String(patch.ttsVoice).toLowerCase())
      ) {
        return NextResponse.json(
          {
            error: {
              code: 400,
              message: `الصوت «${patch.ttsVoice}» مش من أصوات هرمس المتاحة (${opts.length} صوت — أول ١٥: ${opts
                .slice(0, 15)
                .map((v) => v.id)
                .join(", ")}…)`,
            },
          },
          { status: 400 }
        );
      }
    }
  }
  try {
    const { saveVoiceDefaults } = await import("@/lib/selena/voices");
    const defaults = await saveVoiceDefaults(patch);
    const list = await getUserVoiceList(req.headers.get("cookie") ?? "");
    return NextResponse.json({
      ok: true,
      defaults,
      voices: list.voices,
      provider: list.provider,
      defaultVoice: list.defaultVoice,
      source: list.engine,
    });
  } catch (err) {
    return NextResponse.json(
      { error: { code: 400, message: (err as Error).message ?? "التثبيت فشل" } },
      { status: 400 }
    );
  }
}
