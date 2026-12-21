// ═══════════════════════════════════════════════════════════════════
// حبة البتكس في الشات (V29-PET نقطة ٤١) — emoji البتكس + حالته
// العربية الحقيقية، مستنبطة من حالة الرسائل الحية في الـstore
// (useSelena) — مش أزرار وهمية ومش events جديدة من السيرفر:
//   idle «رايقة» · thinking «بيفكر…» · working «شغال على مهمة» ·
//   waiting «مستني مهمة في الخلفية» · happy «خلص! 🎉» ·
//   error «حصل غلطة» · sleeping «نايم 😴» · speaking «بيتكلم»
// بتظهر فوق الكومبوزر (جنب منتقي الموديل) — الضغط عليها بيفتح صفحة
// البتكس. لو البتكس اتقفل من الإعدادات → «نايم 😴».
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useEffect, useRef, useState } from "react";
import { useSelena, DRAFT_KEY } from "@/lib/selena/store";
import {
  derivePetState,
  petVisual,
  PET_SOUND_STATES,
  PET_STATE_META,
  type PetRuntimeState,
} from "@/lib/selena/pet-state";
import { petSoundPlay } from "@/lib/selena/pet-sound";
import { cn } from "@/lib/utils";

// ثيم المنصة (violet/emerald/amber — صفر أزرق)
const STATE_TONE: Record<PetRuntimeState, string> = {
  idle: "border-sl-line text-sl-dim",
  thinking: "border-violet-400/40 bg-violet-400/10 text-violet-200",
  working: "border-violet-400/50 bg-violet-400/15 text-violet-200",
  waiting: "border-amber-300/40 bg-amber-300/10 text-amber-200",
  happy: "border-emerald-300/50 bg-emerald-300/10 text-emerald-200",
  error: "border-red-400/40 bg-red-400/10 text-red-300",
  sleeping: "border-sl-line bg-white/[0.03] text-sl-dim",
  speaking: "border-amber-300/50 bg-amber-300/15 text-amber-200",
};

const STATE_ANIM: Record<PetRuntimeState, string> = {
  idle: "",
  thinking: "animate-pulse",
  working: "animate-pulse",
  waiting: "animate-pulse",
  happy: "sl-breathe",
  error: "",
  sleeping: "opacity-60",
  speaking: "sl-breathe",
};

/** نبضة تحديث بطيئة عشان «خلص! 🎉» ترجع idle بعد ٦٠ ثانية لوحدها */
const HAPPY_DECAY_TICK_MS = 10_000;

export function PetChip() {
  const petProfile = useSelena((s) => s.petProfile);
  const messages = useSelena((s) => s.messages);
  const activeId = useSelena((s) => s.activeConversationId);
  const speakingMessageId = useSelena((s) => s.speakingMessageId);
  const petState = useSelena((s) => s.petState); // آخر حالة من أحداث السيرفر (ثانوية)
  const openPage = useSelena((s) => s.openPage);
  const [online, setOnline] = useState(true);
  const [tick, setTick] = useState(0);
  const prevState = useRef<PetRuntimeState | null>(null);

  // حالة الاتصال الحقيقية (offline → البتكس نايم)
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  // نبضة بطيئة: نافذة «خلص!» (٦٠ث) بتنتهي لو مفيش أي تغيير في الرسايل
  useEffect(() => {
    const t = window.setInterval(() => setTick((n) => n + 1), HAPPY_DECAY_TICK_MS);
    return () => window.clearInterval(t);
  }, []);

  const list = activeId ? messages[activeId] : messages[DRAFT_KEY];
  const enabled = petProfile?.enabled ?? false;
  const state = derivePetState(list ?? [], enabled, {
    speaking: speakingMessageId !== null,
    online,
  });
  const meta = PET_STATE_META[state];
  const visual = petVisual(petProfile?.petId ?? "neko-sleepy");

  // صوت البتكس (نقطة ٤٢): انتقال حقيقي لحالة ليها صوت → جملة قصيرة
  // بصوت المستخدم نفسه (rpcTts بيرجع لصوته في voice-settings على السيرفر)
  useEffect(() => {
    const prev = prevState.current;
    prevState.current = state;
    if (prev === null || prev === state) return; // أول ظهور أو نفس الحالة → مفيش صوت
    if (!petProfile?.enabled || !petProfile.soundEnabled) return;
    if (!PET_SOUND_STATES.includes(state)) return;
    const phrase = PET_STATE_META[state].phrase;
    if (!phrase) return;
    void petSoundPlay(phrase, petProfile.voice);
  }, [state, petProfile?.enabled, petProfile?.soundEnabled, petProfile?.voice]);

  // البتكس مخفي بالكامل لحد ما المستخدم يلمس إعداداته (exists) —
  // وبعد كده بيظهر دايمًا: شغال أو «نايم 😴» لو اتقفل من الإعدادات
  if (!petProfile || !petProfile.exists) return null;

  // Owner request 2026-10-05: don't show the "نايم 😴" chip in the UI.
  if (state === "sleeping") return null;

  const petName = petProfile.name || visual.emoji;
  return (
    <button
      type="button"
      onClick={() => openPage("pets")}
      aria-label={`البتكس ${petName}: ${meta.labelAr} — افتح صفحة البتكس`}
      title={
        petState
          ? `${petName} — ${meta.labelAr} (آخر حالة من السيرفر: ${petState})`
          : `${petName} — ${meta.labelAr}`
      }
      className={cn(
        "inline-flex h-11 max-w-[46%] shrink-0 items-center gap-1.5 rounded-full border bg-sl-surface px-3 text-[11px] font-bold transition-colors focus-visible:outline-2 focus-visible:outline-violet-400",
        STATE_TONE[state]
      )}
      data-pet-state={state}
    >
      <span aria-hidden="true" className={cn("select-none text-lg leading-none", STATE_ANIM[state])}>
        {visual.emoji}
      </span>
      <span className="truncate" aria-live="polite">
        {meta.labelAr}
      </span>
    </button>
  );
}
