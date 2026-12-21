// ═══════════════════════════════════════════════════════════════════
// صوت الماسكوت (أمر المالك 2026-11-08 ~03:22 EET: "لا اصوات جاهزه") —
// مقاطع مسجّلة جاهزة (pre-recorded) بصوت لطيف يناسب الماسكوت الدبدوب،
// بتتشغّل على الضغط/التفاعل بس — مش Text-to-Speech من المتصفح
// (speechSynthesis) ومش TTS من السيرفر (rpcTts). المقاطع ملفات
// MP3 ثابتة في public/mascot/voice/ وبتتشغّل من المتصفح (client-side)
// فمفيش أي حمل على السيرفر.
// • مشغّل واحد على مستوى الموديول (زي pet-sound.ts): مقطع واحد بس
//   في نفس اللحظة، والجديد بيتسقط (drop) لو مشغول — مش طابور.
// • صوت الماسكوت بياخد الأولوية على صوت البتكس (بيوقفه) لأنه
//   بيتشغّل بضغطة من المستخدم — مفيش صوتين فوق بعض أبدًا.
// • generation counter بيمنع تسريب الصوت: لو الإيقاف حصل أثناء
//   تحميل المقطع، الصوت اللي يبدأ بعد الإيقاف بيتكتم فورًا.
// • إيقاف فوري لما الصفحة تتقفل (visibilitychange).
// • الحجم منخفض (٠.٣٥) — خافت وودود.
// ═══════════════════════════════════════════════════════════════════

import { petSoundStop } from "./pet-sound";

export type MascotVoiceClip =
  | "greeting"
  | "thinking"
  | "working"
  | "success"
  | "error"
  | "cancelled";

export const MASCOT_VOICE_SRC: Record<MascotVoiceClip, string> = {
  greeting: "/mascot/voice/greeting.mp3",
  thinking: "/mascot/voice/thinking.mp3",
  working: "/mascot/voice/working.mp3",
  success: "/mascot/voice/success.mp3",
  error: "/mascot/voice/error.mp3",
  cancelled: "/mascot/voice/cancelled.mp3",
};

/** حجم صوت الماسكوت — خافت وودود (زي صوت البتكس) */
const MASCOT_VOICE_VOLUME = 0.35;

let current: HTMLAudioElement | null = null;
/** بيزيد مع كل إيقاف — بيلغي أي تحميل شغال (منع تسريب الصوت) */
let generation = 0;

/** هل فيه مقطع ماسكوت شغال/محمل دلوقتي؟ */
export function mascotVoiceBusy(): boolean {
  return current !== null;
}

/** إيقاف صوت الماسكوت فورًا (قفل العرض / تبديل) */
export function mascotVoiceStop(): void {
  generation++;
  if (current) {
    try {
      current.pause();
    } catch {
      // already gone
    }
    current = null;
  }
}

/**
 * تشغيل مقطع مسجّل للماسكوت — بيرجع false لو اتسقط (مشغول/صفحة
 * مقفولة/فشل) — بدون سبام أخطاء. التشغيل بيحصل على تفاعل المستخدم
 * بس (ضغطة)، فمفيش مشكلة autoplay.
 */
export async function mascotVoicePlay(clip: MascotVoiceClip): Promise<boolean> {
  // ممنوع تشغيل والصفحة مقفولة
  if (typeof document !== "undefined" && document.hidden) return false;
  // ممنوع التزاحم: مقطع واحد بس في نفس اللحظة (current بيتسجّل
  // بشكل متزامن قبل أول await، فمفيش نافذة سباق هنا)
  if (current !== null) return false;

  const myGen = generation;
  try {
    // صوت الماسكوت (بضغطة المستخدم) بياخد الأولوية على صوت البتكس
    petSoundStop();
    const audio = new Audio(MASCOT_VOICE_SRC[clip]);
    audio.volume = MASCOT_VOICE_VOLUME;
    current = audio;
    audio.onended = () => {
      if (current === audio) current = null;
    };
    audio.onerror = () => {
      if (current === audio) current = null;
    };
    await audio.play().catch(() => {
      if (current === audio) current = null;
      return false;
    });
    // إيقاف حصل أثناء التحميل — كتم الصوت اليتيم فورًا (مفيش
    // handle يوقفه بعد كده)
    if (myGen !== generation) {
      try {
        audio.pause();
      } catch {
        // already gone
      }
      if (current === audio) current = null;
      return false;
    }
    return current !== null;
  } catch {
    return false;
  }
}

// إيقاف فوري لما الصفحة تتقفل (مفيش playback خلفي)
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) mascotVoiceStop();
  });
}
