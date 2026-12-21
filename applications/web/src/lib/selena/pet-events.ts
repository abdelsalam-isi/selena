// ═══════════════════════════════════════════════════════════════════
// أحداث البتكس TUI-ready (V29-PET نقاط ٤٣-٤٤) — بنفس خط الأحداث
// الموجود (pushEvent/buffer.ts): كل حدث JSON فيه {petId, userId,
// state, ts} وبيتبث كحدث SSE عادي (type:"pet") على نفس ستريم الرسالة
// الشغالة. الواجهة تتجاهلها لو مش مهتمة — بس هرمس TUI يقدر يشترك
// فيها لاحقًا. مفيش WS جديد خالص.
// الأحداث: PET_STATE_CHANGED · PET_MOOD_CHANGED · PET_SPEAK_START ·
// PET_SPEAK_END (الـSTART فيه نص الجملة القصيرة عشان الـTUI يعرضها).
// ═══════════════════════════════════════════════════════════════════
import { pushEvent, type TurnStream } from "./buffer";
import { getPetProfile, setPetProfileState } from "./pet-profile";
import { PET_STATE_META, type PetRuntimeState } from "./pet-state";

// آخر حالة/مزاج لكل بث (idempotency — مفيش تكرار لنفس الحالة)
const lastState = new WeakMap<TurnStream, PetRuntimeState>();
const lastMood = new WeakMap<TurnStream, string>();
const speakTimers = new WeakMap<TurnStream, ReturnType<typeof setTimeout>>();

/** مدة عرض الجملة القصيرة في الـTUI (كلمة واحدة ≈ ثانية ونص) */
const PET_SPEAK_DISPLAY_MS = 1600;

/**
 * إذاعة انتقال حالة البتكس على خط الأحداث بتاع الرسالة الشغالة.
 * - بتشتغل بس لو البتكس مفعّل في الشات (profile.enabled) per-user.
 * - dedupe: نفس الحالة مش بتتبث مرتين لنفس البث.
 * - مفيش أي استثناء بيوصل للدور نفسه — البتكس عمره ما يكسر التوليد.
 */
export async function emitPetState(
  st: TurnStream,
  userId: string | null | undefined,
  state: PetRuntimeState
): Promise<void> {
  if (!userId) return;
  try {
    // dedupe متزامن قبل أي await (يمنع التزاحم لو انتقالين جايين ورا بعض)
    if (lastState.get(st) === state) return;
    lastState.set(st, state);

    const profile = await getPetProfile(userId);
    if (!profile.enabled) return; // البتكس مقفول في الشات — مفيش أحداث

    const ts = Date.now();
    const petId = profile.petId;
    pushEvent(st, { type: "pet", event: "PET_STATE_CHANGED", petId, userId, state, ts });

    // المزاج بيتغير مع الحالة (PET_MOOD_CHANGED) — مرة واحدة لكل مزاج
    const mood = PET_STATE_META[state]?.moodAr ?? profile.mood;
    if (lastMood.get(st) !== mood) {
      lastMood.set(st, mood);
      pushEvent(st, { type: "pet", event: "PET_MOOD_CHANGED", petId, userId, state, mood, ts });
    }

    // بيتكلم (PET_SPEAK_START/END): بيتذاع بس لو «صوت البتكس» مفعّل —
    // نفس الجملة القصيرة اللي الواجهة بتشغلها TTS بتتقال هنا نصًا للـTUI
    const phrase = PET_STATE_META[state]?.phrase ?? null;
    if (phrase && profile.soundEnabled) {
      pushEvent(st, { type: "pet", event: "PET_SPEAK_START", petId, userId, state, text: phrase, ts });
      const prev = speakTimers.get(st);
      if (prev) clearTimeout(prev);
      speakTimers.set(
        st,
        setTimeout(() => {
          try {
            pushEvent(st, {
              type: "pet",
              event: "PET_SPEAK_END",
              petId,
              userId,
              state,
              ts: Date.now(),
            });
          } catch {
            // البث خلص خلاص — الحدث الاختياري ده بيسقط بسلام
          }
        }, PET_SPEAK_DISPLAY_MS)
      );
    }

    // تسجيل آخر حالة runtime في البروفايل (observability) — best-effort
    void setPetProfileState(userId, state).catch(() => undefined);
  } catch {
    // أحداث البتكس اختيارية — عمرها ما تكسر الدور
  }
}
