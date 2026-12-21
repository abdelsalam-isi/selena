// ═══════════════════════════════════════════════════════════════════
// V2-BUILD — روبوت سيلينا الكيوت (SVG/CSS فقط، بلا صورة ثابتة)، مستدلّ
// من هوية سيلينا الفعلية:
//  • public/brand/mascot.png — جسم Obsidian أسود، تاج ذهبي، هوائيان
//    بكرات ذهبية، واقي وجه بإطار ذهبي وعينان صفراوان متوهجتان.
//  • globals.css: --sl-grad (135deg, #F4DE8A → #DDB33F → #A97820).
//
// خريطة الحالات — مربوطة بمرحلة الدور ونتيجته فقط (لا تحليل مشاعر
// لمحتوى الرد، ولا مشاعر مدّعاة):
//   status streaming/waiting + بلا محتوى → thinking (بيفكر: طفو هادئ،
//     تلويح خفيف، ارتداد هوائيين، رمش، تبدّل وضعيات، رسائل تفكير دوّارة)
//   status streaming/waiting + مع محتوى → working (شغّال/متحمس: قفز
//     أسرع، تلويح كبير دائم، نفس الهوائيين والرمش، رسائل شغل دوّارة)
//   status done (بعد دور كان شغالًا) → happy (بيضحك: قوسا ابتسامة،
//     قفز، تلويح كبير، نص ثابت "تمام! الرد جاهز") — ثم تلاشٍ واختفاء
//   status failed/cancelled (بعد دور كان شغالًا) → upset (متضايق:
//     حواجب مائلة + عيون ضيقة + فم عابس + تمايل بطيء هابط، نص ثابت
//     حسب السبب) — ثم تلاشٍ واختفاء
//   رسالة قديمة مكتملة عند أول تصيير (سجل سابق) → لا روبوت أبدًا
//     (الغلاف RobotStatus لا يقدّم linger إلا إن راقب الدور شغالًا أولًا).
// التلاشي: 1100ms ظهور كامل + 400ms تلاشي (إجمالي 1500ms) ثم إزالة.
// prefers-reduced-motion: كل حركات الروبوت والتلاشي تتوقف (روبوت ثابت).
// الحجم (56px) والمكان الأساسي لم يتغيرا: صف الروبوت نفسه تحت نص
// التفكير/المحتوى داخل صف رسالة المساعد في message-item.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useEffect, useRef, useState } from "react";

export type RobotPhase = "thinking" | "working" | "happy" | "upset";

const MESSAGES = [
  "سيلينا بتفكر…",
  "بجمع لك الأفكار…",
  "بدوّر في اللي أعرفه…",
  "برتّب الرد…",
  "قربت أخلص…",
];

const WORKING_MESSAGES = [
  "سيلينا شغالة على الرد…",
  "بكتب لك الرد…",
  "لسه شغالة…",
];

const POSE_AR = ["ساكنة", "بتبص", "مبسوطة", "بتفكر بعمق"];

const PHASE_AR: Record<RobotPhase, string> = {
  thinking: "سيلينا بتفكر",
  working: "سيلينا شغالة على الرد",
  happy: "الرد جاهز",
  upset: "الرد متعثر",
};

export default function ThinkingRobot({
  phase = "thinking",
  statusText,
  reason,
  fading = false,
  size = 56,
}: {
  phase?: RobotPhase;
  statusText?: string | null;
  reason?: "cancelled" | "failed";
  fading?: boolean;
  size?: number;
}) {
  const [pose, setPose] = useState(0);
  const [msgIdx, setMsgIdx] = useState(0);

  useEffect(() => {
    const p = setInterval(() => setPose((v) => (v + 1) % 4), 2400);
    const m = setInterval(() => setMsgIdx((v) => (v + 1) % MESSAGES.length), 3000);
    return () => {
      clearInterval(p);
      clearInterval(m);
    };
  }, []);

  const happy = phase === "happy" || (phase === "thinking" && pose === 2);
  const upset = phase === "upset";
  const lookRight = phase === "thinking" && pose === 1;
  const think = phase === "thinking" && pose === 3;
  const headTilt = upset ? 3 : think ? 7 : lookRight ? -6 : 0;
  const eyeDy = think ? -4 : 0;
  const eyeDx = lookRight ? 6 : think ? -3 : 0;

  const svgClass = upset
    ? "sl-robot-droop"
    : phase === "working" || phase === "happy"
      ? "sl-robot-bounce"
      : "sl-robot-bob";
  const armRightClass = upset
    ? undefined
    : phase === "working" || phase === "happy"
      ? "sl-robot-wave"
      : "sl-robot-wave-soft";
  const armLeftClass = upset ? undefined : "sl-robot-arm-left";

  const text =
    phase === "happy"
      ? "تمام! الرد جاهز"
      : phase === "upset"
        ? reason === "cancelled"
          ? "الرد اتلغى"
          : "حصلت مشكلة في الرد"
        : (statusText ?? (phase === "working" ? WORKING_MESSAGES[msgIdx % WORKING_MESSAGES.length] : MESSAGES[msgIdx]));

  return (
    <div
      className={`flex items-center gap-3 py-1 ${fading ? "sl-robot-fadeout" : ""}`}
      role="status"
      aria-live="polite"
      aria-label={`${PHASE_AR[phase]}${phase === "thinking" ? ` — ${POSE_AR[pose]}` : ""}`}
    >
      {/* الروبوت — SVG مرسوم بالكود من mascot.png (تاج + هوائيان + واقي ذهبي + عينان صفراوان) */}
      <svg viewBox="0 0 120 120" width={size} height={size} aria-hidden="true" className={svgClass}>
        <defs>
          <linearGradient id="sl-robot-gold" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#F4DE8A" />
            <stop offset="55%" stopColor="#DDB33F" />
            <stop offset="100%" stopColor="#A97820" />
          </linearGradient>
          <radialGradient id="sl-robot-eye" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#FFF3B0" />
            <stop offset="60%" stopColor="#FFD84D" />
            <stop offset="100%" stopColor="#F4DE8A" />
          </radialGradient>
        </defs>
        {/* هوائيان بكرات ذهبية — ارتداد متناوب مستمر (لا مشروط بوضعية)؛ يتوقف في حالة upset */}
        <g className={upset ? undefined : "sl-robot-antenna-bounce"}>
          <line x1="38" y1="30" x2="28" y2="12" stroke="url(#sl-robot-gold)" strokeWidth="3" strokeLinecap="round" />
          <circle cx="28" cy="10" r="7" fill="url(#sl-robot-gold)" className={think ? "sl-robot-antenna" : undefined} />
        </g>
        <g className={upset ? undefined : "sl-robot-antenna-bounce"} style={{ animationDelay: "0.75s" }}>
          <line x1="82" y1="30" x2="92" y2="12" stroke="url(#sl-robot-gold)" strokeWidth="3" strokeLinecap="round" />
          <circle cx="92" cy="10" r="7" fill="url(#sl-robot-gold)" />
        </g>
        <g transform={`rotate(${headTilt} 60 52)`}>
          {/* تاج ذهبي */}
          <path d="M44 26 L48 14 L54 22 L60 12 L66 22 L72 14 L76 26 Z" fill="url(#sl-robot-gold)" />
          {/* رأس Obsidian */}
          <ellipse cx="60" cy="54" rx="38" ry="32" fill="#10100F" stroke="#2A2926" strokeWidth="1.5" />
          <ellipse cx="46" cy="40" rx="12" ry="6" fill="#FFFFFF" opacity="0.08" />
          {/* واقي الوجه بإطار ذهبي */}
          <rect x="26" y="42" width="68" height="28" rx="13" fill="#050505" stroke="url(#sl-robot-gold)" strokeWidth="2.5" />
          {/* العينان الصفراوان — روح «الكورة الصفرا» القديمة، داخل الروبوت */}
          <g className="sl-robot-blink">
            {phase === "happy" ? (
              <>
                <path d="M38 58 Q44 48 50 58" fill="none" stroke="url(#sl-robot-eye)" strokeWidth="4" strokeLinecap="round" />
                <path d="M70 58 Q76 48 82 58" fill="none" stroke="url(#sl-robot-eye)" strokeWidth="4" strokeLinecap="round" />
              </>
            ) : upset ? (
              <>
                {/* حواجب مائلة للداخل + عيون ضيقة = متضايق */}
                <line x1="34" y1="46" x2="50" y2="50" stroke="url(#sl-robot-gold)" strokeWidth="3" strokeLinecap="round" />
                <line x1="86" y1="46" x2="70" y2="50" stroke="url(#sl-robot-gold)" strokeWidth="3" strokeLinecap="round" />
                <circle cx="44" cy="58" r="4" fill="url(#sl-robot-eye)" />
                <circle cx="76" cy="58" r="4" fill="url(#sl-robot-eye)" />
              </>
            ) : (
              <>
                <circle cx={44 + eyeDx} cy={56 + eyeDy} r="8" fill="url(#sl-robot-eye)" opacity="0.35" className="sl-robot-glow" />
                <circle cx={44 + eyeDx} cy={56 + eyeDy} r="5.5" fill="url(#sl-robot-eye)" />
                <circle cx={76 + eyeDx} cy={56 + eyeDy} r="8" fill="url(#sl-robot-eye)" opacity="0.35" className="sl-robot-glow" />
                <circle cx={76 + eyeDx} cy={56 + eyeDy} r="5.5" fill="url(#sl-robot-eye)" />
              </>
            )}
          </g>
          {/* فم عابس — يظهر فقط في حالة upset */}
          {upset ? (
            <path d="M52 80 Q60 72 68 80" fill="none" stroke="url(#sl-robot-gold)" strokeWidth="2.5" strokeLinecap="round" />
          ) : null}
        </g>
        {/* جسم صغير */}
        <rect x="42" y="84" width="36" height="22" rx="11" fill="#10100F" stroke="#2A2926" strokeWidth="1.5" />
        <rect x="42" y="88" width="36" height="3" rx="1.5" fill="url(#sl-robot-gold)" />
        {/* ذراعان — اليمنى تلوّح دائمًا (كبير في working/happy)، واليسرى تتمايل مقابلًا؛ ثابتتان في upset */}
        <g className={armRightClass} style={{ transformOrigin: "38px 92px" }}>
          <rect x="32" y="88" width="9" height="16" rx="4.5" fill="#10100F" stroke="#2A2926" strokeWidth="1" />
        </g>
        <g className={armLeftClass} style={{ transformOrigin: "84px 92px" }}>
          <rect x="79" y="88" width="9" height="16" rx="4.5" fill="#10100F" stroke="#2A2926" strokeWidth="1" />
        </g>
        {/* قدمان بقاعدة ذهبية */}
        <ellipse cx="50" cy="110" rx="9" ry="4.5" fill="#10100F" />
        <ellipse cx="70" cy="110" rx="9" ry="4.5" fill="#10100F" />
        <rect x="42" y="112" width="16" height="3" rx="1.5" fill="url(#sl-robot-gold)" />
        <rect x="62" y="112" width="16" height="3" rx="1.5" fill="url(#sl-robot-gold)" />
      </svg>
      <span key={statusText ?? `${phase}-${msgIdx}`} className="animate-fade-in text-sm font-bold text-sl-dim">
        {text}
      </span>
    </div>
  );
}

// ─── غلاف حالة الدور: يقرر متى يظهر الروبوت وأي حالة ──────────────────
// active (streaming/waiting) → ظاهر دائمًا: thinking بلا محتوى، working معه.
// اكتمال بعد دور مراقَب شغالًا → linger: happy عند done، upset عند
// failed/cancelled، 1100ms ثم تلاشي 400ms ثم إزالة (إجمالي 1500ms).
// رسالة مكتملة لم تُراقَب شغالة (سجل سابق/إعادة تحميل) → لا روبوت أبدًا.
export function RobotStatus({
  status,
  hasContent,
  statusText,
}: {
  status: string;
  hasContent: boolean;
  statusText?: string | null;
}) {
  const [linger, setLinger] = useState<null | { phase: "happy" | "upset"; reason?: "cancelled" | "failed" }>(null);
  const [fading, setFading] = useState(false);
  const wasActive = useRef(false);
  const active = status === "streaming" || status === "waiting";

  useEffect(() => {
    if (active) {
      wasActive.current = true;
      setLinger(null);
      setFading(false);
      return;
    }
    if (wasActive.current && (status === "done" || status === "failed" || status === "cancelled")) {
      setLinger({
        phase: status === "done" ? "happy" : "upset",
        reason: status === "done" ? undefined : status,
      });
      const fadeTimer = setTimeout(() => setFading(true), 1100);
      const goneTimer = setTimeout(() => {
        setLinger(null);
        setFading(false);
      }, 1500);
      return () => {
        clearTimeout(fadeTimer);
        clearTimeout(goneTimer);
      };
    }
  }, [active, status]);

  if (active) {
    return <ThinkingRobot phase={hasContent ? "working" : "thinking"} statusText={statusText ?? null} />;
  }
  if (linger) {
    return <ThinkingRobot phase={linger.phase} reason={linger.reason} fading={fading} />;
  }
  return null;
}
