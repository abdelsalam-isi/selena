// ═══════════════════════════════════════════════════════════════════
// صوت البتكس (V29-PET نقطة ٤٢) — مشغّل صوت واحد على مستوى الموديول:
// • duplicate audio: قفل isPlaying — مفيش أوديوين في نفس اللحظة أبدًا
// • overlapping: لو مشغول → الصوت الجديد بيتسقط (drop) مش طابور
// • wrong-user audio: الصوت بيتصنّع من صوت المستخدم نفسه — rpcTts
//   بصوت فاضي بيرجع لصوت المستخدم الشخصي في voice-settings على
//   السيرفر (voice.user.<uid>) — مفيش صوت مستخدم تاني خالص
// • playback بعد قفل الجلسة: visibilitychange → إيقاف فوري
// • الحجم منخفض (٠.٣٥) والنص كلمة واحدة قصيرة
// ═══════════════════════════════════════════════════════════════════
import { selenaApi } from "./client";

/** حجم صوت البتكس — خافت وودود (مش بيزعج) */
const PET_SOUND_VOLUME = 0.35;

let current: HTMLAudioElement | null = null;
let inFlight = false; // قفل الطلب (منع duplicate أثناء التحميل)
let soundErrorToasted = false; // toast واحد للجلسة بس (بدون سبام)

/** هل فيه صوت بتكس شغال/محمل دلوقتي؟ */
export function petSoundBusy(): boolean {
  return inFlight || current !== null;
}

/** إيقاف صوت البتكس فورًا (قفل الجلسة / تبديل) */
export function petSoundStop(): void {
  if (current) {
    try {
      current.pause();
    } catch {
      // already gone
    }
    current = null;
  }
  inFlight = false;
}

/**
 * تشغيل جملة قصيرة للبتكس (كلمة واحدة) — بصوت المستخدم نفسه.
 * voice: صوت البتكس من البروفايل ("" = صوت المستخدم من voice-settings).
 * بترجع false لو اتسقطت (مشغول/صفحة مقفولة/فشل) — بدون سبام أخطاء.
 */
export async function petSoundPlay(text: string, voice: string): Promise<boolean> {
  // ممنوع تشغيل والصفحة مقفولة (playback بعد قفل الجلسة)
  if (typeof document !== "undefined" && document.hidden) return false;
  // ممنوع التزاحم: صوت واحد بس في نفس اللحظة (duplicate/overlapping)
  if (inFlight || current !== null) return false;
  if (!text.trim()) return false;

  inFlight = true;
  try {
    // rpcTts بصوت فاضي → السيرفر بيسلسل من صوت المستخدم نفسه
    // (voice-settings) — صوت المستخدم بيتصنّع لصوت المستخدم
    const r = await selenaApi.rpcTts(text.slice(0, 40), voice || "");
    if (!r.audioBase64) return false;
    if (typeof document !== "undefined" && document.hidden) return false;

    const audio = new Audio(`data:${r.mime || "audio/wav"};base64,${r.audioBase64}`);
    audio.volume = PET_SOUND_VOLUME;
    current = audio;
    audio.onended = () => {
      current = null;
    };
    audio.onerror = () => {
      current = null;
    };
    await audio.play().catch(() => {
      current = null;
      return false;
    });
    return current !== null;
  } catch {
    // الصوت فشل — toast واحد بس للجلسة (البتكس مساعد مش أساسي)
    if (!soundErrorToasted && typeof window !== "undefined") {
      soundErrorToasted = true;
      import("@/hooks/use-toast").then(({ toast }) => {
        toast({ title: "صوت البتكس مش متاح دلوقتي", variant: "destructive" });
      }).catch(() => undefined);
    }
    return false;
  } finally {
    inFlight = false;
  }
}

// إيقاف فوري لما الصفحة تتقفل (قفل الجلسة → مفيش playback خلفي)
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) petSoundStop();
  });
}
