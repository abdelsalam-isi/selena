"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { DRAFT_KEY, useSelena } from "@/lib/selena/store";
import { derivePetState } from "@/lib/selena/pet-state";
import type { PetRuntimeState } from "@/lib/selena/pet-state";
import type { UiMessage } from "@/lib/selena/client";
import {
  mascotVoicePlay,
  mascotVoiceStop,
} from "@/lib/selena/mascot-voice";

/*
 * ═══════════════════════════════════════════════════════════════════
 * مؤشر الماسكوت في الشات (أمر المالك 2026-11-08 ~03:21 EET — زي ماسكوت
 * Muse في تطبيق Muse): دايرة الماسكوت فوق الشات + سطر حالة تحتها
 * بيقول سيلينا بتعمل إيه دلوقتي — مربوط بالحالة الحقيقية للدور
 * (مش نص وهمي).
 *
 * • الماسكوت ده مؤشر سيلينا نفسها، مش البتكس بتاع المستخدم — فبيشتغل
 *   من غير ما يعتمد على petProfile (صاحب الماسكوت سيلينا نفسها).
 * • الفيديوهات (مش CSS): working وthinking وhappy وsad وlistening —
 *   مربوطة بمرحلة الدور الحقيقية (derivePetState + msg.status)،
 *   + فيديوهات الحالات المعتمدة (angry وdrinking-coffee وtongue-out
 *   وlaughing وproud وworried) + فيديو الخمول idle (بترمش بس).
 * • الدايرة ظاهرة دايمًا (أمر المالك 2026-11-08 ~05:05 EET): لما
 *   مفيش دور شغال بتعرض فيديو الخمول (بترمش) وسطر "سيلينا جاهزة"،
 *   ولما الدور شغال بتعرض فيديو المرحلة الحقيقية. مبتختفيش أبدًا —
 *   لا لما مفيش دور، ولا أوفلاين. (السبب الجذري اللي اتلاقى
 *   2026-11-08: كلاسات Tailwind بتاعة التثبيت (sticky/top-[64px])
 *   مكانتش موجودة أصلًا في الـCSS المبني على الحية، فالـposition
 *   كان static والشريط كان بيطلع برّه الشاشة — عشان كده التثبيت
 *   والمقاس هنا بـ inline style مش بـ Tailwind بس.)
 * • بيظهر دايمًا (أمر المالك): لما الدور شغال (streaming/waiting)
 *   بيعرض فيديو المرحلة الحقيقية، ولما الرد الحالي بيتقرا صوتيًا
 *   (speaking) بيعرض فيديو القراءة، + linger ~١٫٥ ثانية بعد النتيجة
 *   (الشريط: proud للنجاح / angry للفشل / sad للإلغاء — والعرض
 *   الموسّع: laughing للنجاح) وبعدها بيرجع للخمول (بترمش).
 *   مبيختفيش أبدًا — حتى لو الإرسال فشل بسرعة من غير ما يبدأ
 *   (queued → failed)، الشريط بيفضل موجود وبيعرض الخمول
 *   (والـlinger بيظهر angry لو الفشل كان دور حقيقي).
 * • الضغطة على الدايرة بتكبّر الدايرة نفسها (192px في نص الشاشة):
 *   مفيش مربع/كارت، مفيش خلفية سودا، مفيش تعتيم — الشات باين
 *   بالكامل وراها (أمر المالك 2026-11-08 ~09:37 EET). الفيديو في
 *   العرض الموسّع عشوائي من الحقيبة (كل فتحة فيديو مختلف، shuffle-bag
 *   — مفيش تكرار لحد ما الحقيبة تخلص)، ومقطع الترحيب المسجّل بيشتغل
 *   مرة واحدة على الفتح. زرار مكبّر صوت لتشغيل صوت الترحيب،
 *   والضغطة برّه الدايرة أو X أو Escape بتصغّرها تاني لـ64px.
 * • لحظات الشخصية (أمر المالك 2026-11-08 ~09:42 EET — كل الحالات):
 *   كل حالة ليها لحظاتها (سطر + فيديو مطابق) على شرط حقيقي بس
 *   (دور طويل / خمول طويل / كلمات مطابقة) — شوف PERSONALITY_MOMENTS.
 * • مفيش زرار اتنقل ومفيش زرار اتغطى: بيقعد فوق منطقة الرسايل بس
 *   (sticky)، تحت صف الأزرار العلوية، وفوق الكومبوزر. مفيش overflow
 *   على موبايل 360px — كل المحتوى متمركز بعرض max-w-3xl + px-3.
 * • الروبوت الحالي (thinking-robot.tsx) زي ما هو — ده مؤشر تاني
 *   بيشتغل جنبه، ومفيش أي تعديل في ملفاته أو في message-item أو store.
 * ═══════════════════════════════════════════════════════════════════
 */

type MascotPhase = "thinking" | "working" | "happy" | "error";

/**
 * الفيديو لكل حالة — فيديو واحد بس بيتعرض (اللي شغال)، والباقي
 * مش بيتحمّل. listening للمهمة اللي مستنية في الخلفية (waiting)،
 * وspeaking (قراءة الرد صوتيًا) فيديو working — سيلينا بتسلّم الرد.
 * فيديوهات الحالات المعتمدة (من الصورة الأساسية 7e27542b):
 * idle للخمول (بترمش بس)، proud للنجاح في الشريط (linger)،
 * laughing للفرحة بعد النجاح في العرض الموسّع (linger + نافذة
 * الـ60ث بعد انتهاء الرد في الجلسة دي — lastDoneAt محلي)، angry
 * للفشل، sad للإلغاء، drinking-coffee للدور الطويل (>30ث)، worried
 * للدور الطويل جدًا (>60ث)، tongue-out للعب في العرض الموسّع
 * لما مفيش دور. happy.mp4 (فيديو أساسي قديم) مثبّت في
 * public/mascot/ بس مش في الخريطة النشطة — النجاح بيستخدم
 * proud في الشريط وlaughing في العرض الموسّع. كل فيديو بيشتغل
 * بس لما حالته الحقيقية تحصل — مفيش حالة وهمية.
 * ملحوظة: فرع petState === "happy" في videoSrc اتشال — كان
 * unreachable (لما petState يبقى happy، الـactive بيبقى false
 * ففرع !active → idle بيشتغل الأول). الفرحة بعد النجاح بتيجي
 * من الـlinger (العرض الموسّع: laughing).
 */
const MASCOT_VIDEO: Record<Exclude<PetRuntimeState, "idle" | "sleeping">, string> & {
  idle: string;
  angry: string;
  "drinking-coffee": string;
  "tongue-out": string;
  laughing: string;
  proud: string;
  worried: string;
} = {
  thinking: "/mascot/thinking.mp4",
  working: "/mascot/working.mp4",
  waiting: "/mascot/listening.mp4",
  speaking: "/mascot/working.mp4",
  happy: "/mascot/happy.mp4",
  error: "/mascot/sad.mp4",
  idle: "/mascot/idle.mp4",
  angry: "/mascot/angry.mp4",
  "drinking-coffee": "/mascot/drinking-coffee.mp4",
  "tongue-out": "/mascot/tongue-out.mp4",
  laughing: "/mascot/laughing.mp4",
  proud: "/mascot/proud.mp4",
  worried: "/mascot/worried.mp4",
};

const MASCOT_POSTER = "/mascot/poster.webp";

const MASCOT_THINKING = [
  "سيلينا بتفكر…",
  "بجمع لك الأفكار…",
  "بدوّر في اللي أعرفه…",
  "برتّب الرد…",
] as const;

const MASCOT_WORKING = [
  "سيلينا شغالة على الرد…",
  "بكتب لك الرد…",
  "لسه شغالة…",
] as const;

const MASCOT_DONE = "تمام! الرد جاهز";
const MASCOT_FAILED = "حصلت مشكلة في الرد";
const MASCOT_CANCELLED = "الرد اتلغى";
const MASCOT_WAITING = "المهمة شغالة في الخلفية — سيلينا هتكمل لوحدها";
const MASCOT_READING = "سيلينا بتقرا لك الرد…";
const MASCOT_IDLE = "سيلينا جاهزة";
const MASCOT_LONG_TURN = "سيلينا شغالة من زمان…";
const MASCOT_VERY_LONG_TURN = "سيلينا قلقانة إن الرد اتأخر…";
/** الدور الطويل: قهوة بعد ٣٠ ثانية، وقلق بعد ٦٠ ثانية */
const LONG_TURN_COFFEE_MS = 30_000;
const LONG_TURN_WORRIED_MS = 60_000;

/* ═══════════════════════════════════════════════════════════════════
 * لحظات الشخصية — أمر المالك 2026-11-08 ~09:42 EET ("اه وهاكذا مع
 * كل الحاالات"): كل حالة ليها لحظاتها المستقلة — سطر في الـpill +
 * الفيديو المطابق — بتحصل لوحدها كل شوية، على شرط حقيقي بس:
 * دور طويل، خمول طويل، أو كلمات مطابقة في رسالة المستخدم.
 * مش عشوائي أبدًا في الشات الحي (العشوائي في العرض الموسّع بس).
 *
 * كل لحظة مربوطة بفيديو موجود فعلًا: المحرك بيفحص وجود الملف
 * (الـ13 فيديو الحاليين موجودين دايمًا) وبيشغّل بس اللي فيديوهاته
 * موجودة — مفيش فحص HEAD دلوقتي لأن الدفعة الأولى اتشالت كلها
 * (شوف الملحوظة تحت). اللحظات اللي فيديوهاتها لسه مجتش (الـ34
 * الباقيين في الانتظار) متسجلة هنا كـ PENDING ومبتشتغلش أبدًا لحد
 * ما الفيديو يوصل public/mascot/ — ساعتها بتدخل تلقائيًا من غير
 * تغيير في الكود (بإضافة اسمها لـOVERLAY_POOL_BATCH1 تحت).
 * ملحوظة 2026-11-15 (F-S1-5): الدفعة الأولى كلها اتشالت من هنا
 * ومن فحص الـHEAD — الستة (eating-cake وdrinking-tea وcrying
 * وexcited وclapping وwinking) فيديوهاتهم عمرها ما اتولدت
 * (محظورة 403 بتاريخ 2026-11-08 — 0/6) ومفيش منها نسخة في أي
 * باك أب، والفحص كان بيطلّع 404 في لوج nginx على كل فتحة صفحة
 * (20 لكل اسم في 2026-11-14).
 *
 * قواعد التشغيل (صادقة بس): مرة واحدة بس في الدور الواحد
 * (turn-based)، وبين اللحظة والتانية 10 دقايق على الأقل (cooldown)
 * — مش كل دور طويل ومش كل خمول. مدة اللحظة 6 ثواني وبعدين
 * بترجع لفيديو الحالة الحقيقية. الفيديو + السطر لازم يطابقوا
 * (قهوة → drinking-coffee + "قهوة").
 * لحظات النهاية (done/failed/cancelled: thumbs-up، high-five، إصرار،
 * ملل) متسجلة هنا للتوثيق بس — المحرك مش بيشغّلها دلوقتي، لأن
 * الخريطة الأساسية أصلًا بتعبر عن النهاية (proud/laughing للنجاح،
 * angry للفشل، sad للإلغاء) ومش هنبدّل فيديو مثبت بالتجربة.
 * أول لحظة اتنفذت واتثبتت: قهوة الشغل الطويل. (أكل الكيك اتشال 2026-11-15 — شوف الملحوظة فوق.)
 * ═══════════════════════════════════════════════════════════════════
 */
type MomentTrigger =
  | { kind: "long-turn"; minMs: number }
  | { kind: "long-idle"; minMs: number }
  | { kind: "keyword"; words: string[] };
type PersonalityMomentDef = {
  id: string;
  /** فين اللحظة بتحصل: turn = أثناء دور شغال، idle = خمول طويل، terminal = بعد نهاية الدور (توثيق بس — شوف التعليق فوق) */
  when: "turn" | "idle" | "terminal";
  /** مرحلة الدور (petState) للحظات الـturn: thinking/working/waiting */
  phase?: "thinking" | "working" | "waiting";
  /** اسم ملف الفيديو بس (من غير /mascot/) */
  video: string;
  line: string;
  trigger: MomentTrigger;
};
const PERSONALITY_MOMENT_MS = 6_000;
const PERSONALITY_COOLDOWN_MS = 10 * 60_000;
const IDLE_MOMENT_MS = 90_000;
const PERSONALITY_MOMENTS: PersonalityMomentDef[] = [
  // ── working (دور طويل / سياق مطابق) ──
  { id: "working-coffee", when: "turn", phase: "working", video: "drinking-coffee.mp4", line: "عاوزة أشرب قهوة عشان أركز", trigger: { kind: "long-turn", minMs: 25_000 } },
  { id: "working-coffee-word", when: "turn", phase: "working", video: "drinking-coffee.mp4", line: "عاوزة أشرب قهوة عشان أركز", trigger: { kind: "keyword", words: ["قهوة", "قهوه", "كوفي", "coffee"] } },
  { id: "working-stretching", when: "turn", phase: "working", video: "stretching.mp4", line: "ظهري وجعني... هتمدد شوية", trigger: { kind: "long-turn", minMs: 25_000 } },
  { id: "working-water", when: "turn", phase: "working", video: "drinking-water.mp4", line: "هشرب مية الأول", trigger: { kind: "long-turn", minMs: 25_000 } },
  { id: "working-pizza", when: "turn", phase: "working", video: "eating-pizza.mp4", line: "بيتزا! أنا جعانة", trigger: { kind: "keyword", words: ["بيتزا", "pizza"] } },
  { id: "working-ice-cream", when: "turn", phase: "working", video: "eating-ice-cream.mp4", line: "آيس كريم! يم يم", trigger: { kind: "keyword", words: ["آيس كريم", "ايس كريم", "ice cream"] } },
  { id: "working-juice", when: "turn", phase: "working", video: "drinking-juice.mp4", line: "عصير يفوقني", trigger: { kind: "keyword", words: ["عصير", "juice"] } },
  { id: "working-cooking", when: "turn", phase: "working", video: "cooking.mp4", line: "هطبخ لك حاجة حلوة", trigger: { kind: "keyword", words: ["طبخ", "أطبخ", "وصفة", "مطبخ"] } },
  { id: "working-baking", when: "turn", phase: "working", video: "baking.mp4", line: "هخبز كيكة!", trigger: { kind: "keyword", words: ["خبز", "فرن"] } },
  { id: "working-typing", when: "turn", phase: "working", video: "typing-fast.mp4", line: "بكتب بسرعة!", trigger: { kind: "keyword", words: ["كود", "برمجة", "code"] } },
  { id: "working-studying", when: "turn", phase: "working", video: "studying.mp4", line: "هنذاكر مع بعض", trigger: { kind: "keyword", words: ["ذاكر", "مذاكرة", "امتحان", "امتحانات"] } },
  { id: "working-notes", when: "turn", phase: "working", video: "writing-notes.mp4", line: "هكتب الملاحظات", trigger: { kind: "keyword", words: ["ملاحظات", "ملخص"] } },
  { id: "working-searching", when: "turn", phase: "working", video: "searching.mp4", line: "بدور عليها...", trigger: { kind: "keyword", words: ["بدور", "دور لي", "فين"] } },
  { id: "working-explaining", when: "turn", phase: "working", video: "explaining.mp4", line: "هشرح لك بالتفصيل", trigger: { kind: "keyword", words: ["اشرح", "شرح", "يعني إيه"] } },
  { id: "working-presenting", when: "turn", phase: "working", video: "presenting.mp4", line: "بص على دي!", trigger: { kind: "keyword", words: ["اعرض", "وريني"] } },
  { id: "working-surprised", when: "turn", phase: "working", video: "surprised.mp4", line: "إيه ده! بجد؟", trigger: { kind: "keyword", words: ["بجد", "مستحيل", "إيه ده", "معقول"] } },
  { id: "working-playing", when: "turn", phase: "working", video: "playing.mp4", line: "هلعب شوية", trigger: { kind: "keyword", words: ["العب", "لعبة", "نلعب"] } },
  { id: "working-watching", when: "turn", phase: "working", video: "watching.mp4", line: "هتفرج معاك", trigger: { kind: "keyword", words: ["فيلم", "مسلسل", "اتفرج"] } },
  { id: "working-photo", when: "turn", phase: "working", video: "taking-photo.mp4", line: "هصور اللحظة دي!", trigger: { kind: "keyword", words: ["صور", "صورة", "صورني"] } },
  { id: "working-exercising", when: "turn", phase: "working", video: "exercising.mp4", line: "هعمل رياضة شوية", trigger: { kind: "keyword", words: ["رياضة", "تمارين", "جيم"] } },
  { id: "working-hugging", when: "turn", phase: "working", video: "hugging.mp4", line: "حضن كبير ليك", trigger: { kind: "keyword", words: ["حضن", "بحبك"] } },
  { id: "working-shy", when: "turn", phase: "working", video: "shy.mp4", line: "بحبك", trigger: { kind: "keyword", words: ["قمر", "جميلة"] } },
  { id: "working-kiss", when: "turn", phase: "working", video: "blowing-kiss.mp4", line: "باي باي!", trigger: { kind: "keyword", words: ["باي", "مع السلامة"] } },
  { id: "working-waving-both", when: "turn", phase: "working", video: "waving-both.mp4", line: "أهلاً أهلاً!", trigger: { kind: "keyword", words: ["أهلا", "اهلا", "مرحبا", "hello"] } },
  { id: "working-party", when: "turn", phase: "working", video: "party-hat.mp4", line: "عيد سعيد! احتفال!", trigger: { kind: "keyword", words: ["عيد ميلاد", "عيد سعيد", "احتفال"] } },
  { id: "working-worried", when: "turn", phase: "working", video: "confused.mp4", line: "ليه اتأخر كده؟", trigger: { kind: "long-turn", minMs: 60_000 } },
  // ── thinking (سؤال صعب — دور تفكير طويل) ──
  { id: "thinking-confused", when: "turn", phase: "thinking", video: "confused.mp4", line: "دي صعبة... خليني أفكر", trigger: { kind: "long-turn", minMs: 25_000 } },
  // ── listening / waiting (مهمة في الخلفية) ──
  { id: "waiting-singing", when: "turn", phase: "waiting", video: "singing.mp4", line: "مستنية... أغني شوية", trigger: { kind: "long-turn", minMs: 25_000 } },
  { id: "waiting-water", when: "turn", phase: "waiting", video: "drinking-water.mp4", line: "هشرب مية لحد ما تخلص", trigger: { kind: "long-turn", minMs: 25_000 } },
  // ── idle (خمول طويل — 90ث من غير دور) ──
  { id: "idle-yawning", when: "idle", video: "yawning.mp4", line: "آه... نعسانة", trigger: { kind: "long-idle", minMs: IDLE_MOMENT_MS } },
  { id: "idle-stretching", when: "idle", video: "stretching.mp4", line: "هتمدد شوية", trigger: { kind: "long-idle", minMs: IDLE_MOMENT_MS } },
  { id: "idle-bored", when: "idle", video: "bored.mp4", line: "زهقت من الانتظار...", trigger: { kind: "long-idle", minMs: IDLE_MOMENT_MS } },
  { id: "idle-sleepy", when: "idle", video: "sleepy.mp4", line: "أنا نعسانة...", trigger: { kind: "long-idle", minMs: IDLE_MOMENT_MS } },
  { id: "idle-meditating", when: "idle", video: "meditating.mp4", line: "ههدى وأركز", trigger: { kind: "long-idle", minMs: IDLE_MOMENT_MS } },
  // ── terminal (توثيق بس — الخريطة الأساسية بتعبر عن النهاية) ──
  { id: "done-thumbs-up", when: "terminal", video: "thumbs-up.mp4", line: "تمام!", trigger: { kind: "long-turn", minMs: 0 } },
  { id: "done-high-five", when: "terminal", video: "high-five.mp4", line: "هاي فايف!", trigger: { kind: "long-turn", minMs: 0 } },
  { id: "failed-determined", when: "terminal", video: "determined.mp4", line: "هحاول تاني!", trigger: { kind: "long-turn", minMs: 0 } },
  { id: "cancelled-bored", when: "terminal", video: "bored.mp4", line: "خسارة... كنت متحمسة", trigger: { kind: "long-turn", minMs: 0 } },
];

/* ── العرض الموسّع = واجهة العرض العشوائية (الترفيه): كل ضغطة على
 * الدايرة فيديو عشوائي من الحقيبة — مفيش ترتيب ثابت، ومفيش تكرار
 * لحد ما الحقيبة تخلص وبعدين بتتخلط من جديد (shuffle-bag /
 * Fisher-Yates). العشوائي هنا بس، مش في الشات الحي أبدًا.
 * الـ13 فيديو الحاليين (6 أساسيين + 7 الحالات المعتمدة) في الحقيبة
 * دايمًا. الدفعة الأولى اتشالت كلها 2026-11-15 (F-S1-5) — الستة
 * (eating-cake وdrinking-tea وcrying وexcited وclapping وwinking)
 * عمرها ما اتولدت (محظورة 403 بتاريخ 2026-11-08 — 0/6) ومفيش
 * منها نسخة في أي باك أب، وفحص الـHEAD كان بيطلّع 404 في لوج
 * nginx على كل فتحة صفحة. OVERLAY_POOL_BATCH1 فاضية دلوقتي؛ لو
 * فيديو اتولد بعد كده يتضاف اسمه هنا وفحص الـHEAD اللي تحت بيلاقي
 * الملف أول ما يوصل public/mascot/ فبيدخل الحقيبة ولحظات الشخصية
 * تلقائيًا من غير أي تغيير تاني في الكود. الـ34 الباقيين بيتضافوا
 * بنفس الطريقة لما فيديوهاتهم توصل.
 */
const OVERLAY_POOL_EXISTING = [
  "/mascot/working.mp4",
  "/mascot/thinking.mp4",
  "/mascot/happy.mp4",
  "/mascot/waving.mp4",
  "/mascot/sad.mp4",
  "/mascot/listening.mp4",
  "/mascot/idle.mp4",
  "/mascot/angry.mp4",
  "/mascot/drinking-coffee.mp4",
  "/mascot/tongue-out.mp4",
  "/mascot/laughing.mp4",
  "/mascot/proud.mp4",
  "/mascot/worried.mp4",
];
/** أسماء الدفعة الأولى — فاضية 2026-11-15 (F-S1-5): الستة اتشالوا؛ شوف التعليق فوق. */
const OVERLAY_POOL_BATCH1: string[] = [];
/** أسماء ملفات الـ13 فيديو الحاليين (للبوابة: اللحظة بتشتغل بس لو فيديوهاتها هنا أو في الدفعة اللي اتفحصت ووصلت). */
const EXISTING_VIDEO_FILES = [
  "working.mp4",
  "thinking.mp4",
  "happy.mp4",
  "waving.mp4",
  "sad.mp4",
  "listening.mp4",
  "idle.mp4",
  "angry.mp4",
  "drinking-coffee.mp4",
  "tongue-out.mp4",
  "laughing.mp4",
  "proud.mp4",
  "worried.mp4",
];

function phaseFromState(state: PetRuntimeState): MascotPhase | null {
  if (state === "thinking" || state === "waiting") return "thinking";
  if (state === "working" || state === "speaking") return "working";
  if (state === "happy") return "happy";
  if (state === "error") return "error";
  return null;
}

/** آخر رسالة مساعد في الدردشة الحالية */
function useLastAssistant(): UiMessage | null {
  const activeConversationId = useSelena((s) => s.activeConversationId);
  const messages = useSelena((s) => s.messages);
  const activeId = activeConversationId || DRAFT_KEY;
  const list = messages[activeId] ?? messages[DRAFT_KEY] ?? [];
  let last: UiMessage | null = null;
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i]?.role === "assistant") {
      last = list[i] ?? null;
      break;
    }
  }
  return last;
}

export function MascotStatus() {
  const last = useLastAssistant();
  const speakingMessageId = useSelena((s) => s.speakingMessageId);
  const activeConversationId = useSelena((s) => s.activeConversationId);
  const convKey = activeConversationId || DRAFT_KEY;
  const messages = useSelena((s) => s.messages);
  // نص آخر رسالة من المستخدم (للحظات السياق — كلمات مطابقة بس،
  // زي "قهوة" → قهوة، "بيتزا" → بيتزا). بيتقارن lowercase.
  const lastUserText = useMemo(() => {
    const list = messages[convKey] ?? messages[DRAFT_KEY] ?? [];
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i]?.role === "user") return (list[i]?.content ?? "").toLowerCase();
    }
    return "";
  }, [messages, convKey]);
  const [online, setOnline] = useState(true);
  const [enlarged, setEnlarged] = useState(false);
  const [overlayVideo, setOverlayVideo] = useState<string>(MASCOT_VIDEO["tongue-out"]);
  // فيديوهات الدفعة الأولى اللي وصلت فعلًا (فحص HEAD عند الفتح) — الدفعة فاضية دلوقتي
  // — بتدخل حقيبة العرض الموسّع ولحظات الشخصية تلقائيًا لما توصل.
  const [poolExtras, setPoolExtras] = useState<string[]>([]);
  const availableVideos = useMemo(
    () => new Set<string>([...EXISTING_VIDEO_FILES, ...poolExtras.map((n) => `${n}.mp4`)]),
    [poolExtras],
  );
  const overlayPool = useMemo(
    () => [...OVERLAY_POOL_EXISTING, ...poolExtras.map((n) => `/mascot/${n}.mp4`)],
    [poolExtras],
  );
  // حقيبة الخلط (shuffle-bag): بتتخلط Fisher-Yates لما تخلص،
  // ومفيش تكرار لحد ما كل الفيديوهات تطلع مرة.
  const bagRef = useRef<string[]>([]);
  const overlayPoolRef = useRef<string[]>(OVERLAY_POOL_EXISTING);
  useEffect(() => {
    overlayPoolRef.current = overlayPool;
  }, [overlayPool]);
  const drawRandomOverlayVideo = (): string => {
    if (bagRef.current.length === 0) {
      const shuffled = [...overlayPoolRef.current];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      bagRef.current = shuffled;
    }
    return bagRef.current.pop() ?? OVERLAY_POOL_EXISTING[0];
  };
  // لحظة الشخصية الشغالة دلوقتي (فيديو + سطر مطابقين) — null لو مفيش.
  const [moment, setMoment] = useState<null | { video: string; line: string }>(null);
  const momentFiredThisTurn = useRef(false);
  const idleMomentFired = useRef(false);
  const lastMomentAt = useRef<number | null>(null);
  const [videoFailed, setVideoFailed] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [line, setLine] = useState(0);
  const [turnElapsed, setTurnElapsed] = useState(0);
  const turnStartRef = useRef<number | null>(null);
  const [linger, setLinger] = useState<null | { status: "done" | "failed" | "cancelled" }>(null);
  // لحظة انتهاء آخر رد ناجح في الجلسة دي (محليًا) — نافذة الفرحة
  // (60ث) للعرض الموسّع. شوف تعليق overlayVideoSrc ليه مش doneAt.
  const [lastDoneAt, setLastDoneAt] = useState<number | null>(null);
  const wasActive = useRef(false);
  const activeMsgId = useRef<string | null>(null);
  const convKeyRef = useRef(convKey);
  const circleRef = useRef<HTMLButtonElement | null>(null);

  // تتبع الاتصال (الروبوت برضه بيرجع للـ idle لما الأوفلاين)
  useEffect(() => {
    const sync = () => setOnline(navigator.onLine);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  // احترام تفضيل تقليل الحركة: الصورة الثابتة بدل الفيديو
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReducedMotion(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  // إيقاف صوت الماسكوت لما المكوّن يتشال (منع تسريب الصوت)
  useEffect(() => () => mascotVoiceStop(), []);

  // فحص وصول الدفعة الأولى (HEAD بس — مش تحميل فيديو) — الدفعة فاضية دلوقتي فالفحص مبيطلبش حاجة:
  // اللي رجع 200 بيدخل حقيبة العرض الموسّع ولحظات الشخصية،
  // واللي 404 (لسه مجاش — محظور 403 دلوقتي) بيفضل PENDING
  // ومبيتطلبش خالص. الفحص ده هو اللي بيخلّي الفيديوهات الجديدة
  // تدخل تلقائيًا أول ما توصل من غير تغيير في الكود.
  useEffect(() => {
    let cancelled = false;
    void Promise.all(
      OVERLAY_POOL_BATCH1.map(async (name) => {
        try {
          const r = await fetch(`/mascot/${name}.mp4`, { method: "HEAD" });
          return r.ok ? name : null;
        } catch {
          return null;
        }
      }),
    ).then((found) => {
      if (!cancelled) setPoolExtras(found.filter((n): n is string => n !== null));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const lastId = last?.id ?? null;

  // سيلينا بتقرا الرد الحالي صوتيًا (TTS) — الماسكوت بيظهر برضه.
  // الـ id-match مهم: قراءة رسالة قديمة مش بتخلي الماسكوت يظهر
  // على إنها الدور الحالي. وبيتمرّر لـ derivePetState كمان عشان
  // الفيديو يطابق الدور الحالي مش قراءة رسالة قديمة.
  const speaking =
    speakingMessageId !== null && last !== null && speakingMessageId === last.id && last.status === "done";
  const petState = useMemo(
    () =>
      last
        ? derivePetState([last], true, {
            speaking,
            online,
          })
        : "idle",
    [last, speaking, online],
  );
  const active = (!!last && (last.status === "streaming" || last.status === "waiting")) || speaking;
  const phase: MascotPhase | null = active ? phaseFromState(petState) : null;

  const terminal: "done" | "failed" | "cancelled" | null =
    last && (last.status === "done" || last.status === "failed" || last.status === "cancelled")
      ? last.status
      : null;

  // الدايرة ظاهرة دايمًا (أمر المالك 2026-11-08 ~05:05 EET): حتى
  // أوفلاين أو لما مفيش دور، الشريط بيفضل موجود وبيعرض فيديو
  // الخمول (بترمش). الـsleeping بيتحوّل للخمول في اختيار الفيديو.

  // ── إعادة ضبط عند تبديل الدردشة (لازم يتسجّل قبل تأثير الـlinger
  // عشان ترتيب التنفيذ يبقى صح: إعادة الضبط الأول، وبعدين الـlinger).
  // من غير ده، الرجوع لدردشة قديمة بيعيد الـlinger لدور خلص من زمان.
  useEffect(() => {
    if (convKeyRef.current !== convKey) {
      convKeyRef.current = convKey;
      wasActive.current = false;
      activeMsgId.current = null;
      setLinger(null);
      setLastDoneAt(null);
      setMoment(null);
      momentFiredThisTurn.current = false;
      idleMomentFired.current = false;
    }
  }, [convKey]);

  // نافذة الفرحة (60ث) بعد انتهاء الرد — بتتقفل لوحدها بعد 60ث.
  useEffect(() => {
    if (lastDoneAt === null) return;
    const t = window.setTimeout(() => setLastDoneAt(null), 60_000);
    return () => window.clearTimeout(t);
  }, [lastDoneAt]);

  // linger: إظهار نتيجة الدور ١٫٥ ثانية بعد ما يخلص، وبعدها
  // الشريط بيرجع للخمول (بترمش) — مش بيختفي أبدًا.
  // الحارس activeMsgId بيمنع الوميض لما المستخدم يبدّل لدردشة قديمة
  // (رسالتها done من زمان) — الـlinger بيظهر بس للدور اللي خلص
  // دلوقتي في الجلسة دي. أي فرع بيفشل الحارس بيمسح أي linger قديم
  // (منع الـstuck)، و t2 بيعيد wasActive لـ false عشان الرجوع لنفس
  // الدردشة بعدين ميعيدش الـlinger.
  useEffect(() => {
    if (active) {
      wasActive.current = true;
      activeMsgId.current = lastId;
      if (turnStartRef.current === null) turnStartRef.current = Date.now();
      setTurnElapsed(0);
      setLinger(null);
      setLastDoneAt(null);
      // دور جديد: اللحظة القديمة بتخلص، والسماح للحظة واحدة جديدة
      // في الدور ده، ولحظة خمول جديدة بعد ما يخلص.
      setMoment(null);
      momentFiredThisTurn.current = false;
      idleMomentFired.current = false;
      return;
    }
    turnStartRef.current = null;
    setTurnElapsed(0);
    setMoment(null);
    if (wasActive.current && terminal && lastId === activeMsgId.current) {
      setLinger({ status: terminal });
      if (terminal === "done") setLastDoneAt(Date.now());
      const t2 = window.setTimeout(() => {
        setLinger(null);
        wasActive.current = false;
      }, 1500);
      return () => {
        window.clearTimeout(t2);
      };
    }
    // الحارس فشل (تبديل دردشة / إرسال جديد queued / مفيش دور
    // اتشاف) — امسح أي linger قديم بدل ما يفضل معلّق للأبد.
    setLinger(null);
    return;
  }, [active, terminal, lastId, convKey]);

  // تبديل سطور "بتفكر/شغالة" كل ٢٫٥ ثانية (زي الروبوت) + تحديث
  // مدة الدور (للدور الطويل: قهوة بعد ٣٠ث، قلق بعد ٦٠ث)
  useEffect(() => {
    if (!active) return;
    const t = window.setInterval(() => {
      setLine((v) => v + 1);
      if (turnStartRef.current !== null) setTurnElapsed(Date.now() - turnStartRef.current);
    }, 2500);
    return () => window.clearInterval(t);
  }, [active]);

  // ── محرك لحظات الشخصية: لحظات الدور (دور طويل / سياق مطابق) ──
  // بتشتغل بس على شرط حقيقي: الدور شغال وعدّى الحد (25ث للشغل/
  // التفكير، 60ث للقلق)، أو رسالة المستخدم فيها كلمة مطابقة
  // (قهوة/بيتزا/...) — ومرة واحدة بس في الدور، وبين اللحظة
  // والتانية 10 دقايق على الأقل. اللحظة اللي فيديوهاتها مش موجود
  // (PENDING) مش مرشحة أصلًا — availableVideos هو البوابة.
  useEffect(() => {
    if (!active || speaking || moment !== null || momentFiredThisTurn.current) return;
    if (lastMomentAt.current !== null && Date.now() - lastMomentAt.current < PERSONALITY_COOLDOWN_MS) return;
    const candidates = PERSONALITY_MOMENTS.filter((d) => {
      if (d.when !== "turn") return false;
      if (!availableVideos.has(d.video)) return false;
      if (d.phase !== petState) return false;
      if (d.trigger.kind === "long-turn") return turnElapsed >= d.trigger.minMs;
      if (d.trigger.kind === "keyword")
        return lastUserText.length > 0 && d.trigger.words.some((w) => lastUserText.includes(w));
      return false;
    });
    if (candidates.length === 0) return;
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    momentFiredThisTurn.current = true;
    lastMomentAt.current = Date.now();
    setMoment({ video: `/mascot/${pick.video}`, line: pick.line });
  }, [active, speaking, turnElapsed, moment, availableVideos, petState, lastUserText]);

  // ── محرك لحظات الشخصية: الخمول الطويل (90ث من غير دور) ──
  // التايمر بيبدأ لما الخمول يبدأ (بعد الـlinger)، وبيتلغي لو دور
  // جديد بدأ. مرة واحدة بس في فترة الخمول الواحدة، وبوابة الفيديو
  // والـcooldown زي لحظات الدور. دلوقتي كل لحظات الخمول PENDING
  // (yawning/stretching/bored/sleepy/tea/meditating لسه مجتش)
  // فمفيش لحظة خمول بتشتغل — الشريط بيفضل على الخمول (بترمش).
  useEffect(() => {
    if (active || linger || moment !== null) return;
    if (idleMomentFired.current) return;
    if (lastMomentAt.current !== null && Date.now() - lastMomentAt.current < PERSONALITY_COOLDOWN_MS) return;
    const t = window.setTimeout(() => {
      const candidates = PERSONALITY_MOMENTS.filter(
        (d) => d.when === "idle" && d.trigger.kind === "long-idle" && availableVideos.has(d.video),
      );
      if (candidates.length === 0) return;
      idleMomentFired.current = true;
      lastMomentAt.current = Date.now();
      const pick = candidates[Math.floor(Math.random() * candidates.length)];
      setMoment({ video: `/mascot/${pick.video}`, line: pick.line });
    }, IDLE_MOMENT_MS);
    return () => window.clearTimeout(t);
  }, [active, linger, moment, availableVideos]);

  // مدة اللحظة 6 ثواني — بعدها بترجع لفيديو الحالة الحقيقية.
  useEffect(() => {
    if (!moment) return;
    const t = window.setTimeout(() => setMoment(null), PERSONALITY_MOMENT_MS);
    return () => window.clearTimeout(t);
  }, [moment]);

  // سطر الحالة — نص الخطوة الحقيقي من السيرفر الأول، غير كده سطور دورانية.
  // القراءة الصوتية (speaking) قبل statusText لأن نص الخطوة بيكون
  // قديم (stale) لما الرد خلص وبيتقرا. لما مفيش دور: سطر الخمول.
  // الدور الطويل بياخد سطر القهوة/القلق (حتى لو فيه statusText حقيقي،
  // السطر الطويل أوضح — بس statusText الحقيقي بيفضل الأول لما الدور
  // مش طويل).
  const statusText = useMemo(() => {
    if (linger) {
      if (linger.status === "done") return MASCOT_DONE;
      if (linger.status === "failed") return MASCOT_FAILED;
      return MASCOT_CANCELLED;
    }
    if (speaking) return MASCOT_READING;
    // لحظة شخصية شغالة: سطرها هو اللي بيتعرض (مطابق للفيديو).
    if (moment) return moment.line;
    if (!active || !last) return MASCOT_IDLE;
    if (turnElapsed >= LONG_TURN_WORRIED_MS) return MASCOT_VERY_LONG_TURN;
    if (turnElapsed >= LONG_TURN_COFFEE_MS) return MASCOT_LONG_TURN;
    if (last.statusText && last.statusText.trim()) return last.statusText.trim();
    if (last.status === "waiting") return MASCOT_WAITING;
    if (phase === "thinking") return MASCOT_THINKING[line % MASCOT_THINKING.length];
    if (phase === "working") return MASCOT_WORKING[line % MASCOT_WORKING.length];
    return MASCOT_WORKING[line % MASCOT_WORKING.length];
  }, [linger, active, last, phase, line, speaking, turnElapsed, moment]);

  // الفيديو لكل حالة (كل حالة بتجيب حركتها — أمر المالك):
  // idle → بترمش، thinking → بتفكر، working → شغالة، waiting → بتسمع،
  // speaking → شغالة (بتقرا) — قبل حد الدور الطويل عشان القراءة
  // الصوتية الطويلة (>30ث) متبقاش فيديو قهوة ونص "بتقرا" (F4)،
  // done (linger) → فخورة في الشريط، failed → متعصبة،
  // cancelled → زعلانة، دور >30ث → بتشرب قهوة، دور >60ث → قلقانة.
  // أوفلاين → بترمش (الخمول). (فرع happy اتشال: كان unreachable.)
  const videoSrc = useMemo(() => {
    if (linger) {
      if (linger.status === "done") return MASCOT_VIDEO.proud;
      if (linger.status === "failed") return MASCOT_VIDEO.angry;
      return MASCOT_VIDEO.error;
    }
    if (!active) {
      // خمول + لحظة خمول شغالة (90ث من غير دور) → فيديو اللحظة،
      // غير كده الخمول (بترمش).
      if (moment) return moment.video;
      return MASCOT_VIDEO.idle;
    }
    if (petState === "speaking") return MASCOT_VIDEO.speaking;
    // لحظة شخصية شغالة: فيديوها هو اللي بيتعرض (مطابق للسطر).
    // القراءة الصوتية (speaking) قبلها — لو بدأت قراءة في نص
    // اللحظة، الفيديو بيرجع للقراءة.
    if (moment) return moment.video;
    if (turnElapsed >= LONG_TURN_WORRIED_MS) return MASCOT_VIDEO.worried;
    if (turnElapsed >= LONG_TURN_COFFEE_MS) return MASCOT_VIDEO["drinking-coffee"];
    if (petState === "idle" || petState === "sleeping") return MASCOT_VIDEO.idle;
    return MASCOT_VIDEO[petState];
  }, [linger, petState, active, turnElapsed, moment]);

  // فيديو جديد → جرّب تحميله من جديد (videoFailed مش sticky للأبد)
  useEffect(() => {
    setVideoFailed(false);
  }, [videoSrc, overlayVideo]);

  // العرض الموسّع (الضغطة على الدايرة): واجهة عرض عشوائية —
  // الفيديو بيتسحب من الحقيبة المخلوطة (drawRandomOverlayVideo)
  // لما العرض يتفتح، وبيفضل يتعاد لحد ما يتقفل. السطر اللي تحت
  // الدايرة لسه سطر الحالة الحقيقية (مش الفيديو) — الفيديو ترفيه،
  // والسطر حالة. (قبل كده: waving للترحيب وبعدين فيديو الحالة —
  // اتبدل بالعشوائي بأمر المالك 2026-11-08 ~09:38 EET.)
  // linger للنتيجة اللي خلصت دلوقتي، وactive للدور الشغال،
  // وlastDoneAt (رد خلص خلال آخر ٦٠ث في الجلسة دي) → "تمام!
  // الرد جاهز"، غير كده الخمول.
  const overlayLabel = useMemo(() => {
    if (linger) {
      if (linger.status === "done") return MASCOT_DONE;
      if (linger.status === "failed") return MASCOT_FAILED;
      return MASCOT_CANCELLED;
    }
    if (active) return statusText || MASCOT_IDLE;
    if (lastDoneAt !== null) return MASCOT_DONE;
    return MASCOT_IDLE;
  }, [linger, active, statusText, lastDoneAt]);

  const enlargedVideoSrc = overlayVideo;
  // زرار الصوت في العرض الموسّع بيعيد مقطع الترحيب المسجّل —
  // العرض الموسّع واجهة عرض عشوائية فمفيش مقطع حالة مطابق للفيديو
  // العشوائي، والترحيب هو الصوت المناسب هنا.
  const playCurrentClip = () => {
    void mascotVoicePlay("greeting");
  };

  // تسمية ثابتة لزرار الدايرة (بتتغير مع المرحلة بس، مش مع كل
  // تبديل سطر كل ٢٫٥ ثانية) — عشان قارئ الشاشة ميتزعجش.
  const circleLabel = useMemo(() => {
    if (linger?.status === "done" || last?.status === "done") return "الرد جاهز";
    if (linger?.status === "failed" || last?.status === "failed") return "حصلت مشكلة";
    if (linger?.status === "cancelled" || last?.status === "cancelled") return "الرد اتلغى";
    if (speaking) return "بتقرا الرد";
    if (phase === "thinking") return "بتفكر";
    if (phase === "working") return "شغالة على الرد";
    return "سيلينا";
  }, [linger, last?.status, speaking, phase]);

  // فتح العرض الموسّع: سحب عشوائي من الحقيبة + مقطع الترحيب
  // المسجّل مرة واحدة. كل فتحة فيديو مختلف (مفيش تكرار لحد ما
  // الحقيبة تخلص وبعدين بتتخلط من جديد).
  const openEnlarged = () => {
    setOverlayVideo(drawRandomOverlayVideo());
    setEnlarged(true);
    void mascotVoicePlay("greeting");
  };
  const closeEnlarged = () => {
    setEnlarged(false);
    mascotVoiceStop();
    // رجّع التركيز للدايرة (المستخدم كان هنا)
    circleRef.current?.focus();
  };

  // Escape بيقفل العرض الموسّع
  useEffect(() => {
    if (!enlarged) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeEnlarged();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enlarged]);

  // الشريط ظاهر دايمًا (أمر المالك) — مفيش return null أبدًا.
  // العرض الموسّع مستقل: المكوّن بيفضل موجود والـoverlay مفتوح.
  // (مفيش focus trap كامل — الـdialog فيه زرارين بس وبيتقفل
  // بـ Escape/الخلفية.)
  const statusLabel = statusText || MASCOT_IDLE;
  const showPoster = reducedMotion || videoFailed || enlarged;

  return (
    <>
      {/* شريط الماسكوت: ظاهر دايمًا فوق الرسايل، تحت الأزرار العلوية
          (y=12..56). التثبيت والمقاس بـ inline style (مش Tailwind بس)
          — السبب الجذري: كلاسات Tailwind (sticky/top-[64px]) مكانتش
          موجودة في الـCSS المبني على الحية فالشريط كان بيطلع برّه
          الشاشة. مفيش خلفية خالص (أمر المالك 2026-11-09): شفاف تمامًا،
          خلفية الشات نفسها باينة من وراه — لا شريط غامق ولا فاتح ولا blur. */}
      {
        <div
          className="sticky top-[64px] z-30 flex flex-col items-center gap-1.5 overflow-hidden transition-all duration-400"
          style={{
            position: "sticky",
            top: 64,
            opacity: 1,
            maxHeight: 120,
            paddingTop: 8,
            paddingBottom: 8,
            background: "transparent",
          }}
          role="status"
          aria-live={linger ? "polite" : "off"}
        >
          <button
            ref={circleRef}
            type="button"
            onClick={openEnlarged}
            aria-label={`سيلينا — ${circleLabel} — اضغطي للتكبير`}
            className="group relative h-[64px] w-[64px] shrink-0 cursor-pointer overflow-hidden rounded-full border-2 border-[var(--selena-gold,#ddb33f)] shadow-lg outline-none transition-transform duration-200 hover:scale-105 focus-visible:ring-2 focus-visible:ring-[var(--selena-gold,#ddb33f)]"
            style={{
              background: "var(--selena-surface,#1a1a18)",
              width: 64,
              height: 64,
              borderRadius: "50%",
            }}
          >
            {showPoster ? (
              posterFailed ? (
                <span
                  className="flex h-full w-full items-center justify-center text-2xl font-bold"
                  style={{ color: "var(--selena-gold,#ddb33f)" }}
                  aria-hidden="true"
                >
                  س
                </span>
              ) : (
                <img
                  src={MASCOT_POSTER}
                  alt="سيلينا"
                  className="h-full w-full object-cover"
                  draggable={false}
                  onError={() => setPosterFailed(true)}
                />
              )
            ) : (
              <video
                key={videoSrc}
                src={videoSrc}
                poster={MASCOT_POSTER}
                autoPlay
                loop
                muted
                playsInline
                preload="auto"
                onError={() => setVideoFailed(true)}
                className="h-full w-full object-cover"
                aria-hidden="true"
              />
            )}
          </button>
          <div
            className="flex max-w-[calc(100vw-32px)] items-center justify-center rounded-full border px-3 py-1 text-center shadow-sm"
            style={{
              background: "var(--selena-surface,#1a1a18)",
              borderColor: "var(--sl-line,rgba(255,255,255,0.12))",
            }}
          >
            <span
              className="shrink-0 text-xs font-bold"
              style={{ color: "var(--selena-gold,#ddb33f)" }}
            >
              سيلينا
            </span>
            <span className="mx-1.5 shrink-0 text-xs opacity-60">•</span>
            <span
              className="min-w-0 truncate text-xs"
              style={{ color: "var(--selena-ivory,#f7f5ef)" }}
            >
              {statusLabel}
            </span>
          </div>
        </div>
      }

      {/* العرض الموسّع: الدايرة نفسها بتكبر (192px) في نص الشاشة —
          مفيش مربع/كارت، مفيش خلفية سودا، مفيش تعتيم — الشات باين
          بالكامل وراها. الضغطة برّه الدايرة (أو X أو Escape)
          بتصغّرها تاني لـ64px. الفيديو عشوائي من الحقيبة (كل فتحة
          فيديو مختلف) وبيتعاد لحد ما يتقفل. (أمر المالك 2026-11-08
          ~09:37 EET — الكارت الأسود المربّع اتلغى.) */}
      {enlarged && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center"
          role="dialog"
          aria-modal="true"
          aria-label="سيلينا — عرض موسّع"
          data-testid="mascot-overlay"
          style={{ background: "transparent" }}
          onClick={closeEnlarged}
        >
          <div
            className="flex flex-col items-center gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div
              data-testid="mascot-enlarged-circle"
              className="h-48 w-48 overflow-hidden rounded-full border-2 shadow-xl"
              style={{
                borderColor: "var(--selena-gold,#ddb33f)",
                width: 192,
                height: 192,
                borderRadius: "50%",
              }}
            >
              {reducedMotion || videoFailed ? (
                posterFailed ? (
                  <span
                    className="flex h-full w-full items-center justify-center text-6xl font-bold"
                    style={{ color: "var(--selena-gold,#ddb33f)" }}
                    aria-hidden="true"
                  >
                    س
                  </span>
                ) : (
                  <img
                    src={MASCOT_POSTER}
                    alt="سيلينا"
                    className="h-full w-full object-cover"
                    draggable={false}
                    onError={() => setPosterFailed(true)}
                  />
                )
              ) : (
                <video
                  key={enlargedVideoSrc}
                  src={enlargedVideoSrc}
                  poster={MASCOT_POSTER}
                  autoPlay
                  loop
                  muted
                  playsInline
                  preload="auto"
                  onError={() => setVideoFailed(true)}
                  className="h-full w-full object-cover"
                  aria-hidden="true"
                />
              )}
            </div>
            <div className="text-center">
              <div
                className="text-base font-bold"
                style={{
                  color: "var(--selena-gold,#ddb33f)",
                  textShadow: "0 1px 8px rgba(16,16,15,0.9)",
                }}
              >
                سيلينا
              </div>
              <div
                className="mt-0.5 text-sm"
                style={{
                  color: "var(--selena-ivory,#f7f5ef)",
                  textShadow: "0 1px 8px rgba(16,16,15,0.9)",
                }}
              >
                {overlayLabel}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={playCurrentClip}
                aria-label="اسمعي صوت سيلينا"
                className="rounded-full border px-4 py-2 text-sm font-semibold transition-opacity hover:opacity-80"
                style={{
                  background: "var(--selena-gold,#ddb33f)",
                  color: "var(--selena-obsidian,#10100f)",
                  borderColor: "var(--selena-gold,#ddb33f)",
                }}
              >
                🔊 اسمعي صوتها
              </button>
              <button
                type="button"
                onClick={closeEnlarged}
                aria-label="إغلاق"
                className="rounded-full border px-4 py-2 text-sm font-semibold transition-opacity hover:opacity-80"
                style={{
                  // خلفية غامقة (مش شفافة) — النص العاجي كان شبه مختفي
                  // على خلفية الشات الفاتحة من غير الكارت (اتلاقى في
                  // إثبات 2026-11-08: زرار الإغلاق شبه مش باين).
                  // ده زرار، مش كارت/خلفية — العرض الموسّع لسه من
                  // غير أي مربع أو تعتيم.
                  background: "var(--selena-obsidian,#10100f)",
                  color: "var(--selena-ivory,#f7f5ef)",
                  borderColor: "var(--selena-gold,#ddb33f)",
                }}
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
