// ═══════════════════════════════════════════════════════════════════
// الوضع الحي — تجربة Gemini Live بالظبط (أمر المالك V26):
// «عاوزه زي بتاع جيميناي لايف بالظبط بتتكلم وهو بيرد ولو كلمته يقطع
// لحد ما يسمعني وبعدين يكمل».
// التنفيذ:
//  - استماع مستمر (VAD): دوسة واحدة على المايك → المحادثة مكتفية
//    إيدك — الكلام بيتقطع تلقائيًا عند الصمت (جملة كاملة مش مقطوعة
//    نص كلمة زي زمان — ده كان سبب «التسجيل مش مفهوم»).
//  - مقاطعة حية (barge-in): المايك بيفضل مفتوح وسيلينا بتتكلم — أول
//    ما تتكلم بتقف فورًا وتسمعك، وبعد ما تخلص ترد على الجديد.
//  - موجة صوت حية بتتحرك مع صوتك (وقت الكلام) وموجة تعبيرية وهي بتتكلم.
//  - رد فوري: أول جملة صوت بتوصل بعد لحظات (الصوت بيتقسم جمل).
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { Keyboard, Mic, Paperclip, Send, Square, VolumeX, X } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { useSelena } from "@/lib/selena/store";
import { blobToBase64 } from "@/lib/selena/client";
import type { RobotDriver, RobotState } from "./robot";
import ThinkingRobot, { type RobotPhase } from "../chat/thinking-robot";
import { DirectLiveClient, type DirectLiveState } from "./live-direct";
import { cn } from "@/lib/utils";

interface TranscriptEntry {
  id: number;
  role: "user" | "assistant";
  text: string;
  attachments?: { name: string; mime: string }[];
}

interface PendingAttachment {
  name: string;
  mime: string;
  dataBase64: string;
  dataUrl: string;
}

const STATE_PILL: Record<RobotState, { label: string; cls: string }> = {
  idle: { label: "الوضع الحي", cls: "bg-white/10 text-sl-dim border-sl-line" },
  listening: { label: "بتسمعك… اتكلم", cls: "bg-cyan-400/15 text-cyan-300 border-cyan-400/30" },
  thinking: { label: "بتفكر…", cls: "bg-violet-400/15 text-violet-300 border-violet-400/30" },
  speaking: { label: "بتتكلم — قول حاجة تقطعها", cls: "bg-emerald-400/15 text-emerald-300 border-emerald-400/30" },
  singing: { label: "بتغنيلك 🎵 — قول حاجة تقطعها", cls: "bg-amber-400/15 text-amber-300 border-amber-400/30" },
};

// ── عتبات VAD (اتمعايرت لكلام طبيعي قريب من المايك) ──
const VAD_START = 0.018; // بداية الكلام
const VAD_END = 0.008; // نهاية الكلام
const VAD_SPEECH_FRAMES = 3; // ~150ms تأكيد
const VAD_SILENCE_MS = 950; // صمت ٩٥٠ms = جملة خلصت
const BARGE_LEVEL = 0.055; // مقاطعة أعلى شوية (عشان صدى السبيكرز)
const BARGE_FRAMES = 5;

/** الموجة الحية — قضبان بتتحرك مع مستوى الصوت الفعلي (أو تعبيرية وهي بتتكلم) */
function LiveWave({
  analyserRef,
  listening,
  speaking,
  thinking,
}: {
  analyserRef: React.RefObject<AnalyserNode | null>;
  listening: boolean;
  speaking: boolean;
  thinking: boolean;
}) {
  const barsRef = useRef<(HTMLSpanElement | null)[]>([]);
  const rafRef = useRef(0);
  const levels = useRef<number[]>(Array.from({ length: 32 }, () => 0.06));
  const active = listening || speaking || thinking;

  useEffect(() => {
    if (!active) return;
    let frame = 0;
    const buf = new Uint8Array(512);
    const tick = () => {
      let rms = 0;
      const analyser = analyserRef.current;
      if (analyser) {
        analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = (buf[i] - 128) / 128;
          sum += v * v;
        }
        rms = Math.min(1, Math.sqrt(sum / buf.length) * 3.4);
      }
      const t = Date.now() / 130;
      const n = levels.current.length;
      for (let i = 0; i < n; i++) {
        const center = 1 - Math.abs(i - n / 2) / (n / 2);
        let target: number;
        if (speaking && !rms) {
          // موجة تعبيرية (سيلينا بتتكلم) — تموج هادي منتظم
          target = 0.22 + Math.abs(Math.sin(t * 0.7 + i * 0.35)) * 0.38 * (0.4 + center);
        } else if (thinking) {
          target = 0.1 + Math.abs(Math.sin(t * 0.35 + i * 0.2)) * 0.14;
        } else {
          // موجة صوت المستخدم الحية
          const phase = Math.sin(t + i * 0.55) * 0.26;
          target = Math.max(0.05, rms * (0.35 + center * 0.9) + phase * rms + 0.05);
        }
        levels.current[i] = levels.current[i] * 0.55 + target * 0.45;
        const el = barsRef.current[i];
        if (el) el.style.transform = `scaleY(${Math.min(1.7, levels.current[i]).toFixed(3)})`;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [active, listening, speaking, thinking, analyserRef]);

  return (
    <div
      className="pointer-events-none flex h-12 items-center justify-center gap-[3px]"
      role="img"
      aria-label={speaking ? "سيلينا بتتكلم" : listening ? "موجة صوتك الحية" : "موجة الوضع الحي"}
    >
      {Array.from({ length: 32 }).map((_, i) => (
        <span
          key={i}
          ref={(el) => {
            barsRef.current[i] = el;
          }}
          className={cn(
            "w-[4px] origin-center rounded-full transition-colors duration-500",
            speaking ? "bg-emerald-400/80" : thinking ? "bg-violet-400/70" : "sl-grad-bg"
          )}
          style={{
            height: `${Math.min(44, 14 + (i % 8) * 4)}px`,
            transform: "scaleY(0.06)",
            opacity: active ? 1 : 0.25,
          }}
          aria-hidden="true"
        />
      ))}
    </div>
  );
}

export function LiveView({ onClose }: { onClose: () => void }) {
  const driver = useRef<RobotDriver>({
    state: "idle",
    emotion: "friendly",
    gesture: "none",
    gaze: "user",
    level: 0,
  });
  const socketRef = useRef<Socket | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef(0);
  const audioQueue = useRef<{ b64: string; mime: string }[]>([]);
  const playingRef = useRef(false);
  const currentAudio = useRef<HTMLAudioElement | null>(null);
  const idRef = useRef(0);
  // Phase A — Idea 6 (flash voice): id رسالة المساعد الجارية التي
  // تُبنى تدريجيًا من ai.text.partial، حتى يستبدلها ai.text النهائي
  // بدل إضافة رسالة مكررة.
  const partialMsgId = useRef<number | null>(null);

  // ── VAD (كشف الكلام التلقائي) ──
  const vad = useRef({
    inSpeech: false,
    speechFrames: 0,
    silenceMs: 0,
    bargeFrames: 0,
    lastCut: 0,
  });
  const utteranceChunks = useRef<BlobPart[]>([]);
  const cuttingRef = useRef(false);

  const [status, setStatus] = useState<RobotState>("idle");
  const [connected, setConnected] = useState(false);
  const [engineDown, setEngineDown] = useState(false);
  // SIDEBAR-AUDIT-FIX — بوابة رصيد الوضع الحي: جلب تذكرة المحرك
  // (/selena/api/live/token) يرجّع 402 عندما لا يغطي رصيد المستخدم
  // إجراء live_voice. قبل هذا الإصلاح كان الفشل صامتًا: الشاشة تفتح
  // والروبوت يظهر لكن الوسم يقول "(غير متصلة)" بلا أي تفسير. الآن
  // تُعرض ملاحظة صريحة طالما لم يتصل المحرك، وتختفي عند الاتصال.
  const [tokenGateCredits, setTokenGateCredits] = useState(false);
  // LIVEFIX (S5): token-fetch failure state — the socket is NOT opened
  // tokenless in prod anymore (see socket lifecycle), so the user sees
  // why Live is not connected instead of a later AUTH_REQUIRED rejection.
  const [tokenError, setTokenError] = useState(false);
  // LIVE-TRIAL-1MIN (أمر المالك 2026-11-07): رسالة الرفض الصريحة من
  // الخادم عند فشل جلب تذكرة المحرك (مثال: الدقيقة المجانية مستهلَكة)
  // — تُعرض بدل الملاحظة العامة. بلغة المستخدم فقط، كما ترد من الخادم.
  const [tokenDenyMessage, setTokenDenyMessage] = useState<string | null>(null);
  // LIVEFIX (S4): effective-voice disclosure note from the engine.
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  // LIVEFIX (S3): direct-mode turn pending persistence + its session.
  const directTurnRef = useRef<{ user: string; assistant: string }>({ user: "", assistant: "" });
  const directSessionRef = useRef<string | null>(null);
  // TRACK-G (2026-11-18): commitDirectTurn reentrancy guard + user-only
  // follow-up set. closeLive() and stopDirect() both fire `void
  // commitDirectTurn()`; without a guard two concurrent calls both commit
  // the same turn (proven live: two "هاي" sessions 3 ms apart, Nov 16).
  const commitInFlightRef = useRef<Promise<boolean> | null>(null);
  const followedUpLiveRef = useRef<Set<string>>(new Set());
  const [directVoice, setDirectVoice] = useState("");
  // LIVEFIX (S2): one playback-failure toast per turn, not per chunk.
  const audioErrorToasted = useRef(false);
  const [listening, setListening] = useState(false); // الوضع المستمر شغال
  // ── الوضع الحي الموحّد: نفس روبوت الشات (ThinkingRobot) بحالاته
  // التعبيرية — لا شكل ثلاثي مختلف بعد الآن. خريطة الحالات (من حالة
  // الدور الفعلية فقط): idle/listening/thinking → thinking، speaking/
  // singing → working، اكتمال → happy (1.5s ثم عودة)، خطأ/إلغاء →
  // upset (1.5s ثم عودة). livePhase هي حالة الروبوت المعروضة.
  const [livePhase, setLivePhase] = useState<RobotPhase>("thinking");
  const lingerTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const setPhaseLinger = (phase: "happy" | "upset") => {
    setLivePhase(phase);
    if (lingerTimer.current) clearTimeout(lingerTimer.current);
    lingerTimer.current = setTimeout(() => setLivePhase("thinking"), 1500);
  };
  // ── LIVE-TRIAL-1MIN (أمر المالك 2026-11-07: دقيقة واحدة لكل مستخدم)
  // السكّ الذي يستهلك الدقيقة التجريبية يعيد trialMinute + عدد ثواني
  // الجلسة (60). مؤقت العميل هو القطع: جلسات المباشر تعمل متصفح ←
  // Google فلا يستطيع الخادم قطعها، والتوكن القصير (90ث) حدّ خلفي
  // فقط. يبدأ العدّ عند بدء الميكروفون فعلًا، لا عند السكّ؛ ويُلغى
  // عند أي إيقاف يدوي أو إزالة للمكوّن. نص القطع بلغة المستخدم فقط.
  const trialTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const trialSecondsRef = useRef<number | null>(null);
  const clearTrialTimer = () => {
    if (trialTimerRef.current) clearTimeout(trialTimerRef.current);
    trialTimerRef.current = null;
  };
  const armTrialTimer = (seconds: number, cut: () => void) => {
    clearTrialTimer();
    trialTimerRef.current = setTimeout(() => {
      trialTimerRef.current = null;
      cut();
      toast({
        title: "الوضع الحي",
        description:
          "انتهت دقيقتك المجانية في الوضع الحي — دقيقة واحدة لكل مستخدم. للمتابعة في الوضع الحي، افتح صفحة الاشتراكات واختر باقة مدفوعة.",
      });
    }, seconds * 1000);
  };
  // ── النقل المباشر (Gemini Live عبر توكن مؤقت) مقابل محرك سيلينا
  // (socket.io على 3103). المرحلة ب: المباشر هو الافتراضي؛ المحرك
  // احتياطي يدوي + تلقائي عند فشل المباشر (انظر fallbackToEngine).
  const [direct, setDirect] = useState(true);
  const directClient = useRef<DirectLiveClient | null>(null);
  // Phase B: automatic engine fallback — set when the direct session
  // reaches setup (listening); a pre-setup direct failure falls back
  // to the engine once per attempt (never loops back to direct).
  const directReadyRef = useRef(false);
  const directFallbackRef = useRef(false);
  const directIds = useRef<{ user?: number; assistant?: number }>({});
  // Phase B: TTFA is NOT kept in React state and NOT shown in the UI
  // (owner rule: no technical details / status numbers on user
  // surfaces). It is reported via console.info + window.__selenaLiveTTFA
  // for harness measurement — see onFirstAudio in startDirect.
  // PROMPT3-FINAL — مؤشر صامت للتسجيلات القصيرة المسقطة (blob < 2200):
  // بلا توست وبلا صوت وبلا تغيير حالة — سطر خافت فقط، ويختفي عند
  // أول مقطع ناجح يُرسل. (العتبة وسلوك الإسقاط لم يتغيرا.)
  const [shortDroppedAt, setShortDroppedAt] = useState<number | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [singing, setSinging] = useState(false);
  const [userTalking, setUserTalking] = useState(false);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [textDraft, setTextDraft] = useState("");
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [showText, setShowText] = useState(false);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // ── socket lifecycle ──
  // نقطة 19: لازم تذكرة موقّعة قبل فتح السوكت — /selena/api/live/token
  // (جلسة المستخدم) → auth.token. بدون تذكرة المحرك بيرفض في الإنتاج.
  // Phase B: lazy engine socket — المباشر هو الافتراضي، فلا تُجلب
  // تذكرة المحرك ولا يُفتح سوكته إلا عند اختيار المحرك فعلًا (يدويًا
  // أو بالسقوط التلقائي). جلب التذكرة يحجز دقيقة live لكل مرة؛ جلبه
  // عند كل فتح كان يحرق دقيقة حتى لجلسات مباشرة فقط (10/10 في إثبات
  // المرحلة ب قبل هذا الإصلاح — الدور 5 فشل 429 بسببه).
  useEffect(() => {
    if (direct) return;
    const isProd = process.env.NEXT_PUBLIC_SELENA_BACKEND === "prod";
    let socket: ReturnType<typeof io> | null = null;
    let cancelled = false;
    (async () => {
      let authToken: string | undefined;
      try {
        const r = await fetch("/selena/api/live/token", { credentials: "include" });
        if (r.ok) {
          const d = (await r.json()) as { token?: string; trialMinute?: boolean; liveSessionSeconds?: number };
          authToken = d.token;
          // LIVE-TRIAL-1MIN: خزّن مدة التجربة — يبدأ العدّ عند ضغطة
          // الميكروفون (startListening)، لا عند جلب التذكرة.
          trialSecondsRef.current =
            d.trialMinute === true && typeof d.liveSessionSeconds === "number" ? d.liveSessionSeconds : null;
          setTokenGateCredits(false);
          setTokenError(false);
          setTokenDenyMessage(null);
        } else if (r.status === 402) {
          // بوابة الرصيد — لا تذكرة، والاتصال بلا تذكرة لن ينجح في
          // الإنتاج؛ الملاحظة تحت الوسم تشرح السبب للمستخدم.
          setTokenGateCredits(true);
        } else {
          // LIVEFIX (S5): أي فشل تاني في جلب التذكرة — اظهره فورًا ولا
          // تفتح سوكت بلا تذكرة في الإنتاج (كان بيتفتح وبيترفض بعدين
          // بـ AUTH_REQUIRED بعد ما الواجهة بانت جاهزة).
          setTokenError(true);
          // LIVE-TRIAL-1MIN: اعرض رسالة الرفض الصريحة من الخادم
          // (مثال: الدقيقة المجانية مستهلَكة) بدل الملاحظة العامة.
          const e = (await r.json().catch(() => null)) as { error?: { messageAr?: string } } | null;
          const msg = typeof e?.error?.messageAr === "string" ? e.error.messageAr : null;
          if (msg) setTokenDenyMessage(msg);
        }
      } catch {
        // LIVEFIX (S5): فشل الشبكة في جلب التذكرة — نفس الفشل السريع.
        setTokenError(true);
      }
      if (cancelled) return;
      // LIVEFIX (S5): fail fast in prod — no token, no socket. Sandbox
      // keeps the old tokenless-dev behaviour (engine allows dev identity
      // there when no secret is configured).
      if (isProd && !authToken) return;
      socket = io({
        path: isProd ? "/app-ws" : "/",
        query: isProd ? undefined : { XTransformPort: 3103 },
        transports: ["websocket", "polling"],
        auth: authToken ? { token: authToken } : {},
      });
      socketRef.current = socket;
      attachHandlers(socket);
    })();
    function attachHandlers(sock: Socket) {
    const socket = sock;
    const push = (role: "user" | "assistant", text: string, attachments?: { name: string; mime: string }[]) => {
      setTranscript((list) => {
        const last = list[list.length - 1];
        if (last && last.role === role && last.text === text) return list;
        return [...list.slice(-40), { id: ++idRef.current, role, text, attachments }];
      });
    };

    socket.on("connect", () => {
      setConnected(true);
      setEngineDown(false);
      socket.emit("session.start", { sessionId: useSelena.getState().activeConversationId ?? null });
      // ── صوت المستخدم (V28): بنبعت صوت المستخدم المختار من الإعدادات
      // لمحرك اللايف مع كل اتصال — بيتطبق على كل TTS (كلام + غناء) ──
      void fetch("/selena/api/voice-settings", { credentials: "include" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { liveVoice?: string | null } | null) => {
          if (d?.liveVoice) socket.emit("voice.set", { voice: d.liveVoice });
        })
        .catch(() => undefined);
    });
    socket.on("disconnect", () => setConnected(false));
    socket.on("connect_error", () => {
      setConnected(false);
      setEngineDown(true);
    });

    socket.on("session.ready", () => setEngineDown(false));
    // LIVEFIX (S4): engine now reports the EFFECTIVE voice + whether the
    // requested name was substituted — disclose it, don't just accept it.
    socket.on("voice.ready", (data: { voice?: string | null; requested?: string | null; substituted?: boolean }) => {
      if (data?.substituted && data.requested && data.voice) {
        const note = `صوت ${data.requested} مش متاح في اللايف — بنستخدم ${data.voice}`;
        setVoiceNote(note);
        toast({ title: "الوضع الحي", description: note });
      } else {
        setVoiceNote(null);
      }
    });
    // LIVEFIX: non-blocking warnings (partial TTS loss, commit failure,
    // history degradation) — visible, but they never fake a live state
    // and never flip the robot to upset the way live.error does.
    socket.on("live.warning", (data: { messageAr?: string; code?: string }) => {
      toast({
        title: "الوضع الحي",
        description: typeof data?.messageAr === "string" ? data.messageAr : "تنبيه في الوضع الحي",
      });
    });
    socket.on("user.transcript", (data: { text?: string; attachments?: { name: string; mime: string }[] }) => {
      if (typeof data?.text === "string" && data.text) {
        // Phase A: دور جديد — أي نص جزئي سابق لم يعد جاريًا.
        partialMsgId.current = null;
        push("user", data.text, data.attachments);
        setUserTalking(false);
      }
    });
    socket.on("ai.state", (data: { state?: string }) => {
      const st = String(data?.state ?? "idle");
      const mapped: RobotState =
        st === "listening" || st === "thinking" || st === "speaking" || st === "singing" ? st : "idle";
      driver.current.state = mapped;
      setStatus(mapped);
      if (mapped !== "speaking" && mapped !== "singing") setSpeaking(false);
      // توحيد الروبوت: حالة المحرك → حالة تعبيرية
      if (mapped === "speaking" || mapped === "singing") setLivePhase("working");
      else setLivePhase("thinking");
    });
    // 🎵 وضع الغناء — مؤشر واضح إن سيلينا بتغني (نظام الغناء V27)
    socket.on("ai.singing", (data: { on?: boolean }) => {
      setSinging(Boolean(data?.on));
    });
    // Phase A — Idea 6 (flash voice): نص جزئي تدريجي أثناء التوليد —
    // الدلتا تُلحق برسالة المساعد الجارية (نفس id) حتى لا تتضاعف
    // الرسائل؛ وai.text النهائي يستبدل نصها لا أن يضيف رسالة جديدة.
    socket.on("ai.text.partial", (data: { text?: string }) => {
      const delta = typeof data?.text === "string" ? data.text : "";
      if (!delta) return;
      setTranscript((list) => {
        const last = list[list.length - 1];
        const id = partialMsgId.current;
        if (id !== null && last && last.role === "assistant" && last.id === id) {
          return [...list.slice(0, -1), { ...last, text: last.text + delta }];
        }
        const nid = ++idRef.current;
        partialMsgId.current = nid;
        return [...list.slice(-40), { id: nid, role: "assistant", text: delta }];
      });
    });
    socket.on("ai.text", (data: { text?: string }) => {
      if (typeof data?.text === "string" && data.text) {
        const text = data.text;
        const id = partialMsgId.current;
        partialMsgId.current = null;
        setTranscript((list) => {
          const last = list[list.length - 1];
          if (id !== null && last && last.role === "assistant" && last.id === id) {
            return [...list.slice(0, -1), { ...last, text }];
          }
          if (last && last.role === "assistant" && last.text === text) return list;
          return [...list.slice(-40), { id: ++idRef.current, role: "assistant", text }];
        });
      }
    });
    socket.on("ai.emotion", (data: {
      emotion?: string;
      gesture?: string;
      gaze?: string;
      intensity?: number;
    }) => {
      if (data?.emotion) driver.current.emotion = String(data.emotion);
      if (data?.gesture) driver.current.gesture = String(data.gesture);
      if (data?.gaze) driver.current.gaze = String(data.gaze);
    });
    socket.on("ai.audio", (data: { audioBase64?: string; mime?: string }) => {
      if (typeof data?.audioBase64 === "string" && data.audioBase64) {
        audioQueue.current.push({ b64: data.audioBase64, mime: data.mime ?? "audio/wav" });
        playNext();
      }
    });
    socket.on("ai.done", () => {
      audioErrorToasted.current = false;
      partialMsgId.current = null;
      driver.current.state = listening ? "listening" : "idle";
      setStatus(listening ? "listening" : "idle");
      setSinging(false);
      if (!audioQueue.current.length) setSpeaking(false);
      setPhaseLinger("happy");
    });
    socket.on("live.error", (data: { messageAr?: string; code?: string }) => {
      toast({
        title: "الوضع الحي",
        description: typeof data?.messageAr === "string" ? data.messageAr : "جرّب تاني",
        variant: "destructive",
      });
      setPhaseLinger("upset");
    });

    const playNext = () => {
      if (playingRef.current) return;
      const next = audioQueue.current.shift();
      if (!next) {
        setSpeaking(false);
        return;
      }
      playingRef.current = true;
      setSpeaking(true);
      const audio = new Audio(`data:${next.mime};base64,${next.b64}`);
      currentAudio.current = audio;
      const advance = () => {
        playingRef.current = false;
        if (audioQueue.current.length) playNext();
        else setSpeaking(false);
      };
      audio.onended = advance;
      // LIVEFIX (S2): a failed chunk used to advance silently — the user
      // heard nothing with no message. Now the first failure per turn is
      // a loud toast; the queue still advances (partial reply, disclosed).
      audio.onerror = () => {
        if (!audioErrorToasted.current) {
          audioErrorToasted.current = true;
          toast({ title: "الوضع الحي", description: "تعذر تشغيل جزء من الصوت — جرّب تاني", variant: "destructive" });
        }
        advance();
      };
      void audio.play().catch(() => {
        if (!audioErrorToasted.current) {
          audioErrorToasted.current = true;
          toast({ title: "الوضع الحي", description: "تعذر تشغيل الصوت — اتأكد إن الصوت مش محظور في المتصفح", variant: "destructive" });
        }
        playingRef.current = false;
        setSpeaking(false);
      });
    };
    } // end attachHandlers

    return () => {
      cancelled = true;
      socket?.emit("session.end");
      socket?.disconnect();
      socketRef.current = null;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      cancelAnimationFrame(rafRef.current);
      currentAudio.current?.pause();
      currentAudio.current = null;
      audioQueue.current = [];
      playingRef.current = false;
    };
  }, [direct]);

  // transcript autoscroll
  useEffect(() => {
    const el = transcriptRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [transcript]);

  // ── المقاطعة (barge-in manual + auto) ──
  const interrupt = () => {
    if (directClient.current) {
      directClient.current.cutAudio();
      setSpeaking(false);
      setLivePhase("thinking");
      return;
    }
    socketRef.current?.emit("interrupt");
    audioQueue.current = [];
    currentAudio.current?.pause();
    currentAudio.current = null;
    playingRef.current = false;
    setSpeaking(false);
  };

  // ── قطع الجملة (نهاية الكلام) → إرسال للـASR → استماع تاني فوري ──
  const cutUtterance = () => {
    const rec = recRef.current;
    if (!rec || rec.state === "inactive" || cuttingRef.current) return;
    cuttingRef.current = true;
    setUserTalking(false);
    rec.onstop = async () => {
      const chunks = utteranceChunks.current;
      utteranceChunks.current = [];
      const blob = new Blob(chunks, { type: rec.mimeType || "audio/webm" });
      // EXECUTION-R5 (L-1, verified in code): startRecorder() refuses
      // to run while recRef.current is set, and cutUtterance() never
      // cleared it — so after the first utterance the recorder was a
      // stopped MediaRecorder and no later utterance was ever recorded
      // (composer.tsx / voice-lab.tsx clear it in onstop; live did not).
      // Clear first, then restart immediately so listening continues.
      recRef.current = null;
      startRecorder();
      cuttingRef.current = false;
      // PROMPT3-FINAL: صمت قصير — متبعتش، لكن بلا صمت تام عن المستخدم:
      // المؤشر الصامت أعلاه فقط (لا توست — VAD بيولّد صمتًا كثيرًا).
      if (blob.size < 2200) {
        setShortDroppedAt(Date.now());
        return;
      }
      try {
        const b64 = await blobToBase64(blob);
        socketRef.current?.emit("voice.segment", {
          audioBase64: b64,
          mime: blob.type || "audio/webm",
        });
        setShortDroppedAt(null); // مقطع ناجح — المؤشر يختفي
        driver.current.state = "thinking";
        setStatus("thinking");
      } catch {
        // الجزء ده ضاع — اللي جاي بيكمّل
      }
    };
    rec.stop();
  };

  // ── المسجل المستمر (chunks ٢٥٠ms بيتخزنوا لجملة دلوقتي) ──
  const startRecorder = () => {
    const stream = streamRef.current;
    if (!stream || recRef.current) return;
    const rec = new MediaRecorder(stream);
    rec.ondataavailable = (e) => {
      if (e.data.size > 0) utteranceChunks.current.push(e.data);
    };
    recRef.current = rec;
    rec.start(250);
  };

  // ── حلقة VAD: كشف الكلام تلقائيًا + مقاطعة سيلينا ──
  const startVadLoop = () => {
    const buf = new Uint8Array(512);
    let lastT = performance.now();
    const tick = () => {
      const analyser = analyserRef.current;
      if (!analyser) return;
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = (buf[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / buf.length);
      driver.current.level = Math.min(1, rms * 3.2);
      const now = performance.now();
      const dt = now - lastT;
      lastT = now;
      const v = vad.current;

      if (!v.inSpeech) {
        // صمت → دور على بداية كلام
        if (rms >= VAD_START) {
          v.speechFrames += 1;
          if (v.speechFrames >= VAD_SPEECH_FRAMES) {
            v.inSpeech = true;
            v.silenceMs = 0;
            v.speechFrames = 0;
            setUserTalking(true);
            // ── مقاطعة حية (barge-in): سيلينا بتتكلم + اتكلمت → تقف فورًا ──
            if (playingRef.current || audioQueue.current.length) {
              if (rms >= BARGE_LEVEL) {
                v.bargeFrames += 1;
              } else {
                v.bargeFrames = Math.max(0, v.bargeFrames - 1);
              }
              if (v.bargeFrames >= BARGE_FRAMES) {
                interrupt();
                v.bargeFrames = 0;
              }
            } else {
              v.bargeFrames = 0;
            }
          }
        } else {
          v.speechFrames = Math.max(0, v.speechFrames - 1);
        }
      } else {
        // كلام شغال → دور على الصمت الختامي
        if (rms < VAD_END) {
          v.silenceMs += dt;
          if (v.silenceMs >= VAD_SILENCE_MS) {
            v.inSpeech = false;
            v.silenceMs = 0;
            cutUtterance();
          }
        } else {
          v.silenceMs = 0;
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  };

  // ── بدء الاستماع المستمر (دوسة واحدة) ──
  const startListening = async () => {
    if (listening) return;
    // EXECUTION-R5: previously listening could start while the socket
    // was disconnected, so the user "talked" into nothing and segments
    // were lost silently. Refuse with a clear toast until connected.
    // (Provider routing / voice selection logic untouched.)
    if (!connected || !socketRef.current?.connected) {
      toast({
        title: "الوضع الحي غير متصل",
        description: "استنى لحد ما القناة تتصل، وبعدين دوس الميكروفون تاني",
        variant: "destructive",
      });
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      streamRef.current = stream;
      const ctx = new AudioContext();
      audioCtxRef.current = ctx;
      // LIVEFIX (mic-resume): see live-direct.ts — a context created
      // after an async gap can start suspended; resume explicitly.
      if (ctx.state === "suspended") await ctx.resume();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);
      analyserRef.current = analyser;
      utteranceChunks.current = [];
      startRecorder();
      setListening(true);
      driver.current.state = "listening";
      setStatus("listening");
      startVadLoop();
      // LIVE-TRIAL-1MIN: جلسة محرك بدقيقتها التجريبية تُقطع عند 60ث
      // من بدء الميكروفون (المدة خُزّنت عند جلب التذكرة).
      if (trialSecondsRef.current) {
        const s = trialSecondsRef.current;
        armTrialTimer(s, () => stopListening());
      }
      toast({ title: "الوضع الحي شغال 🎙", description: "اتكلم براحتك — وسيلينا هترد، ولو كلمتها وهي بتتكلم هتقف تسمعك" });
    } catch (err) {
      // PROMPT3-P5: أخطاء الميكروفون منفصلة بدل رسالة عامة واحدة —
      // (توجيه المزود واختيار الصوت لم يُمسّا؛ ده نص خطأ فقط).
      const name = (err as { name?: string } | null)?.name ?? "";
      const description =
        name === "NotAllowedError" || name === "SecurityError"
          ? "المتصفح رفض الوصول للميك — اسمح بالوصول من إعدادات الموقع ثم جرّب تاني"
          : name === "NotFoundError" || name === "OverconstrainedError"
            ? "مفيش ميكروفون متاح على الجهاز ده — وصّل ميك أو استخدم الكتابة"
            : name === "NotReadableError"
              ? "الميكروفون مشغول بتطبيق تاني — اقفل التطبيق التاني ثم جرّب تاني"
              : name === "AbortError"
                ? "بدء التسجيل اتلغى — دوس الميكروفون تاني"
                : "الميكروفون مش متاح — اسمح بالوصول للميك من المتصفح أو استخدم الكتابة";
      toast({
        title: "الميكروفون مش متاح",
        description,
        variant: "destructive",
      });
    }
  };

  // ── إيقاف الاستماع المستمر ──
  const stopListening = () => {
    clearTrialTimer();
    trialSecondsRef.current = null;
    cancelAnimationFrame(rafRef.current);
    analyserRef.current = null;
    if (vad.current.inSpeech) {
      // كلمة بتقولها؟ ابعتها قبل ما نقفل
      cutUtterance();
    }
    const rec = recRef.current;
    if (rec && rec.state !== "inactive") {
      rec.onstop = null;
      rec.stop();
    }
    recRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    void audioCtxRef.current?.close().catch(() => undefined);
    audioCtxRef.current = null;
    setListening(false);
    setUserTalking(false);
    driver.current.state = "idle";
    driver.current.level = 0;
    setStatus("idle");
  };

  const sendText = () => {
    const text = textDraft.trim();
    if (!text && !attachments.length) return;
    if (directClient.current) {
      // النقل المباشر: نص عبر نفس جلسة Live (بلا مرفقات في هذا المسار)
      if (text) directClient.current.sendText(text);
      directTurnRef.current.user = text;
      setTranscript((list) => [
        ...list.slice(-40),
        { id: ++idRef.current, role: "user", text: text || "(مرفقات)" },
      ]);
      setTextDraft("");
      setAttachments([]);
      return;
    }
    socketRef.current?.emit("text.input", {
      text,
      attachments: attachments.length
        ? attachments.map((a) => ({ name: a.name, mime: a.mime, dataBase64: a.dataBase64 }))
        : undefined,
    });
    setTranscript((list) => [
      ...list.slice(-40),
      {
        id: ++idRef.current,
        role: "user",
        text: text || "(مرفقات)",
        attachments: attachments.map((a) => ({ name: a.name, mime: a.mime })),
      },
    ]);
    setTextDraft("");
    setAttachments([]);
  };

  const addFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    // (QUOTA-LOCKS-REMOVAL 2026-11-18 — استكمال 2026-11-10) أُلغي سقف
    // الـ 4 مرفقات في الرد: كل الملفات المختارة تُقبل؛ الحارس الوحيد
    // سقف الطلب الواحد (200MB) على السيرفر.
    const picked = Array.from(files);
    const next: PendingAttachment[] = [];
    for (const f of picked) {
      try {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const r = new FileReader();
          r.onloadend = () => resolve(String(r.result ?? ""));
          r.onerror = () => reject(new Error("read error"));
          r.readAsDataURL(f);
        });
        next.push({
          name: f.name,
          mime: f.type || "application/octet-stream",
          dataBase64: dataUrl.slice(dataUrl.indexOf(",") + 1),
          dataUrl,
        });
      } catch {
        toast({ title: `تعذر قراءة ${f.name}`, variant: "destructive" });
      }
    }
    setAttachments((a) => [...a, ...next]);
  };

  // TRACK-G (2026-11-18): a live turn committed with user text but no
  // assistant text means the live session ended before any answer (trial
  // cut / close / empty model turn — e.g. session 94dae14a "بقولك اي",
  // Nov 17 02:06 EET, committed user-only and never answered). Answer it
  // as a normal chat turn reusing the SAME user row
  // (existingUserMessageId — no duplicate row in history). Best-effort:
  // a failed follow-up only warns; the message stays in history and the
  // user can re-send from chat.
  const followUpLiveTurn = (userMessageId: string, sessionId: string, text: string) => {
    if (followedUpLiveRef.current.has(userMessageId)) return;
    followedUpLiveRef.current.add(userMessageId);
    void (async () => {
      try {
        const r = await fetch("/selena/api/chat", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId, message: text, mode: "chat", existingUserMessageId: userMessageId }),
        });
        if (!r.ok) {
          toast({ title: "الوضع الحي", description: "الرد على رسالتك الأخيرة لسه مجاش — افتح الشات وابعتها تاني", variant: "destructive" });
        }
      } catch {
        toast({ title: "الوضع الحي", description: "الرد على رسالتك الأخيرة لسه مجاش — افتح الشات وابعتها تاني", variant: "destructive" });
      }
    })();
  };

  // LIVEFIX (S3): persist direct-mode turns via live-commit (cookie auth —
  // the browser holds the session, same as the engine's session semantics).
  // Without this, direct transcripts were UI-only and lost on close.
  // Returns true when nothing is pending or the commit succeeded.
  // TRACK-G: concurrent callers share one in-flight commit (see
  // commitInFlightRef above) instead of each committing the turn.
  const commitDirectTurn = async (): Promise<boolean> => {
    if (commitInFlightRef.current) return commitInFlightRef.current;
    const p = commitDirectTurnInner();
    commitInFlightRef.current = p;
    try {
      return await p;
    } finally {
      if (commitInFlightRef.current === p) commitInFlightRef.current = null;
    }
  };

  const commitDirectTurnInner = async (): Promise<boolean> => {
    const turn = directTurnRef.current;
    if (!turn.user && !turn.assistant) return true;
    try {
      let sid = directSessionRef.current;
      let userMessageId: string | null = null;
      if (turn.user) {
        const r = await fetch("/selena/api/live-commit", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId: sid ?? undefined, text: turn.user, role: "user" }),
        });
        if (!r.ok) throw new Error(`user commit ${r.status}`);
        const d = (await r.json().catch(() => null)) as { sessionId?: string; messageId?: string } | null;
        if (d?.sessionId) {
          sid = d.sessionId;
          directSessionRef.current = sid;
        }
        if (typeof d?.messageId === "string" && d.messageId) userMessageId = d.messageId;
      }
      if (turn.assistant) {
        const r = await fetch("/selena/api/live-commit", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId: sid ?? undefined, text: turn.assistant, role: "assistant" }),
        });
        if (!r.ok) throw new Error(`assistant commit ${r.status}`);
        const d = (await r.json().catch(() => null)) as { sessionId?: string } | null;
        if (d?.sessionId) {
          sid = d.sessionId;
          directSessionRef.current = sid;
        }
      }
      directTurnRef.current = { user: "", assistant: "" };
      // TRACK-G: user-only commit — the live session is over and no
      // answer is coming from it. Follow up as a chat turn on the same
      // user row so the message gets an answer instead of sitting dead
      // in history (session 94dae14a).
      if (turn.user && !turn.assistant && userMessageId && sid) {
        followUpLiveTurn(userMessageId, sid, turn.user);
      }
      return true;
    } catch {
      // Disclosed loss, not silent loss: the turn stays pending so a
      // close-flush can retry once, and the user sees the warning now.
      toast({ title: "الوضع الحي", description: "تحذير: الدور المباشر ده ممكن ما يتحفظش في السجل", variant: "destructive" });
      return false;
    }
  };

  const closeLive = () => {
    // LIVEFIX (S3): flush a mid-turn direct transcript before closing.
    void commitDirectTurn();
    stopListening();
    stopDirect();
    onClose();
  };

  // ── المرحلة ب: سقوط تلقائي لمحرك سيلينا عند فشل النقل المباشر
  // قبل إتمام الإعداد (سكّ توكن 502/503، خطأ WebSocket، مهلة إعداد).
  // رسالة صادقة بلا صمت؛ ولا عودة تلقائية للمباشر (منعًا للحلقة).
  const fallbackToEngine = () => {
    if (directFallbackRef.current) return;
    directFallbackRef.current = true;
    setDirect(false);
    toast({ title: "الوضع المباشر مش متاح دلوقتي", description: "هكمّل بمحرك سيلينا — اتكلم عادي" });
    // محرك سيلينا يتصل عند فتح الصفحة؛ لو لسه بيتصل، حاول لفترة قصيرة.
    let tries = 0;
    const tryStart = () => {
      if (socketRef.current?.connected) {
        void startListening();
        return;
      }
      if (++tries <= 10) {
        setTimeout(tryStart, 500);
        return;
      }
      toast({ title: "محرك سيلينا لسه بيتصل", description: "دوس الميكروفون تاني بعد ثواني", variant: "destructive" });
    };
    tryStart();
  };

  // ── النقل المباشر: توكن مؤقت → WebSocket مباشر → ميك ──
  const startDirect = async () => {
    if (listening) return;
    // LIVEFIX (mic-permission): check the mic permission BEFORE minting —
    // a denied mic burns the trial minute / live quota on a call that can
    // never work. If denied, tell the user exactly how to allow it and
    // stop here without minting. (prompt/granted proceed; getUserMedia
    // shows the prompt / reports any other failure as before.)
    try {
      const perm = await navigator.permissions?.query({ name: "microphone" as PermissionName });
      if (perm?.state === "denied") {
        toast({
          title: "الميكروفون محظور",
          description: "المتصفح حاظر الميك على الموقع ده — دوس على أيقونة القفل جنب اللينك فوق، واسمح بالميكروفون، وبعدين جرّب المكالمة تاني",
          variant: "destructive",
        });
        setPhaseLinger("upset");
        return;
      }
    } catch {
      // permissions API unavailable — proceed; getUserMedia reports.
    }
    directReadyRef.current = false;
    directFallbackRef.current = false;
    let token = "";
    let wsUrl = "";
    let model = "";
    let voice = "";
    let trialSeconds: number | null = null;
    try {
      const r = await fetch("/selena/api/live/ephemeral", { credentials: "include" });
      if (!r.ok) {
        // LIVE-TRIAL-1MIN: رفض الفوترة (402/403/429) ليس عطل نقل —
        // رسالة الخادم بلغة المستخدم هي الجواب، بلا سقوط للمحرك (سكّه
        // سيرفض بنفس الطريقة، وتوست السقوط سيضلّل المستخدم). باقي
        // الأعطال (502/503/شبكة) تسقط للمحرك كما في المرحلة ب.
        if (r.status === 402 || r.status === 403 || r.status === 429) {
          const e = (await r.json().catch(() => null)) as { error?: { messageAr?: string } } | null;
          const msg = typeof e?.error?.messageAr === "string" ? e.error.messageAr : null;
          toast({
            title: "الوضع الحي",
            description: msg ?? "الوضع الحي مش متاح لباقتك دلوقتي",
            variant: "destructive",
          });
          return;
        }
        // Phase B: mint failure (502/503) → engine fallback.
        fallbackToEngine();
        return;
      }
      const d = (await r.json()) as {
        token?: string; wsUrl?: string; model?: string; voice?: string;
        trialMinute?: boolean; liveSessionSeconds?: number;
      };
      token = String(d.token ?? "");
      wsUrl = String(d.wsUrl ?? "");
      model = String(d.model ?? "");
      voice = String(d.voice ?? "");
      // LIVE-TRIAL-1MIN: هذا السكّ استهلك الدقيقة التجريبية — يبدأ
      // عدّ 60ث عند بدء الميكروفون فعلًا أدناه.
      trialSeconds =
        d.trialMinute === true && typeof d.liveSessionSeconds === "number" ? d.liveSessionSeconds : null;
      trialSecondsRef.current = trialSeconds;
      // LIVEFIX (S4-direct): the direct voice is locked by the ephemeral
      // token constraints — record it so the UI discloses it (see note
      // under the transport toggle), instead of implying free choice.
      setDirectVoice(voice);
      if (!token || !wsUrl) throw new Error("empty token");
    } catch {
      // Phase B: mint threw (network/route) → engine fallback.
      fallbackToEngine();
      return;
    }
    const client = new DirectLiveClient(token, wsUrl, model, voice, {
      onState: (s: DirectLiveState) => {
        if (s === "listening") directReadyRef.current = true;
        if (s === "listening" || s === "thinking") {
          setStatus(s === "listening" ? "listening" : "thinking");
          setLivePhase("thinking");
        } else if (s === "speaking") {
          setStatus("speaking");
          setSpeaking(true);
          setLivePhase("working");
        } else if (s === "done") {
          setStatus("listening");
          setSpeaking(false);
          directIds.current = {};
          setPhaseLinger("happy");
          // LIVEFIX (S3): a completed direct turn is now persisted.
          void commitDirectTurn();
        }
      },
      onTranscript: (role, text) => {
        // LIVEFIX (S3): track the live turn text for persistence on done.
        if (role === "user") directTurnRef.current.user = text;
        else directTurnRef.current.assistant = text;
        const key = role === "user" ? "user" : "assistant";
        const id = directIds.current[key];
        if (id != null) {
          setTranscript((list) => list.map((e) => (e.id === id ? { ...e, text } : e)));
        } else {
          const nid = ++idRef.current;
          directIds.current[key] = nid;
          setTranscript((list) => [...list.slice(-40), { id: nid, role, text }]);
        }
      },
      onFirstAudio: (t) => {
        // Phase B: TTFA observable for measurement — console + window
        // hook read by the verification harness (no UI number).
        console.info("[live-direct] ttfa", t);
        const w = window as unknown as {
          __selenaLiveTTFA?: Array<{ transport: string; fromFirstMicMs: number | null; fromSetupMs: number | null; at: number }>;
        };
        (w.__selenaLiveTTFA ??= []).push({
          transport: "direct",
          fromFirstMicMs: t.fromFirstMicMs,
          fromSetupMs: t.fromSetupMs,
          at: Date.now(),
        });
      },
      onError: (message) => {
        // Phase B: a direct failure before setup falls back to the
        // engine automatically; a mid-session failure only toasts
        // (no surprise transport switch mid-conversation).
        if (!directReadyRef.current) {
          fallbackToEngine();
          return;
        }
        toast({ title: "الوضع المباشر", description: message, variant: "destructive" });
        setPhaseLinger("upset");
      },
      onClose: () => {
        setListening(false);
        setLivePhase("thinking");
        // Phase B: socket died before setup completed (user stops
        // close with closed=true, so they never reach here) → engine.
        if (!directReadyRef.current) fallbackToEngine();
      },
    });
    directClient.current = client;
    client.connect();
    try {
      await client.startMic();
      setListening(true);
      setStatus("listening");
      setLivePhase("thinking");
      // LIVE-TRIAL-1MIN: جلسة مباشرة بدقيقتها التجريبية تُقطع عند 60ث
      // من بدء الميكروفون.
      if (trialSeconds) armTrialTimer(trialSeconds, () => stopDirect());
      toast({ title: "الوضع المباشر شغال 🎙", description: "اتصال مباشر — اتكلم وسيلينا هترد صوتًا فورًا" });
    } catch (err) {
      const name = (err as { name?: string } | null)?.name ?? "";
      client.close();
      directClient.current = null;
      toast({
        title: "الميكروفون مش متاح",
        description:
          name === "NotAllowedError" || name === "SecurityError"
            ? "المتصفح رفض الوصول للميك — اسمح بالوصول من إعدادات الموقع ثم جرّب تاني"
            : "مفيش ميكروفون متاح على الجهاز ده — وصّل ميك أو استخدم الكتابة",
        variant: "destructive",
      });
      setPhaseLinger("upset");
    }
  };

  const stopDirect = () => {
    clearTrialTimer();
    trialSecondsRef.current = null;
    // LIVEFIX (S3): flush a pending direct turn before tearing down.
    void commitDirectTurn();
    directClient.current?.close();
    directClient.current = null;
    directIds.current = {};
    // LIVE-TRIAL-1MIN: end-state is UNCONDITIONAL — the trial timer
    // calls stopDirect from a closure captured before the session
    // started (stale `listening === false`), so the old `if (listening)`
    // guard skipped the reset and the session looked live after the
    // cut (proven in the probe: cut toast shown, mic never flipped).
    // Deliberate close() never fires onClose (closed=true suppresses
    // it), so this block is the only path that ends the UI session.
    // Setting the same values when already idle is a no-op.
    setListening(false);
    setStatus("idle");
    setLivePhase("thinking");
  };

  // تنظيف النقل المباشر عند إزالة المكوّن
  useEffect(
    () => () => {
      directClient.current?.close();
      directClient.current = null;
      clearTrialTimer();
      if (lingerTimer.current) clearTimeout(lingerTimer.current);
    },
    [],
  );

  const pill = STATE_PILL[status] ?? STATE_PILL.idle;
  const micSize = userTalking ? "h-[84px] w-[84px]" : "h-[72px] w-[72px]";

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-sl-bg"
      role="dialog"
      aria-label="الوضع الحي مع سيلينا — زي جيميناي لايف"
    >
      {/* خلفية متدرجة خفيفة */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(60% 45% at 50% 42%, rgba(167,139,250,0.16), transparent 70%), radial-gradient(40% 30% at 50% 20%, rgba(34,211,238,0.09), transparent 70%)",
        }}
      />

      {/* زر الإغلاق — أعلى الشمال */}
      <button
        type="button"
        onClick={closeLive}
        aria-label="إغلاق الوضع الحي"
        className="absolute end-4 top-4 z-20 flex h-11 w-11 items-center justify-center rounded-full border border-sl-line bg-black/30 text-sl-ink backdrop-blur-sm transition-colors hover:bg-white/10"
      >
        <X className="h-5 w-5" aria-hidden="true" />
      </button>

      {/* مقاطعة يدوية — أعلى اليمين (فوق ما تكون بتتكلم) */}
      {speaking ? (
        <button
          type="button"
          onClick={interrupt}
          aria-label="سكّت سيلينا"
          title="سكّتها واتكلم"
          className="absolute start-4 top-4 z-20 flex h-11 w-11 items-center justify-center rounded-full border border-red-400/40 bg-red-400/15 text-red-300 backdrop-blur-sm transition-colors hover:bg-red-400/25"
        >
          <VolumeX className="h-5 w-5" aria-hidden="true" />
        </button>
      ) : null}

      {/* الشريط العلوي: حالة + اتصال */}
      <div className="pointer-events-none absolute inset-x-0 top-4 z-10 flex justify-center">
        <span
          className={cn(
            "rounded-full border px-4 py-1.5 text-sm font-bold backdrop-blur-sm transition-colors",
            pill.cls
          )}
          role="status"
        >
          {pill.label}
          {connected || (direct && listening) ? null : (
            <span className="ms-2 text-[10px] opacity-70">(غير متصلة)</span>
          )}
        </span>
      </div>
      {engineDown ? (
        <p className="absolute inset-x-0 top-16 z-10 text-center text-xs font-semibold text-amber-300">
          محرك الصوت مش متاح دلوقتي — جرّب تاني
        </p>
      ) : null}
      {tokenGateCredits && !connected ? (
        <p className="absolute inset-x-0 top-16 z-10 text-center text-xs font-semibold text-amber-300">
          الوضع الحي محتاج رصيد كريدتس — اشحنه من صفحة «شحن الرصيد»
        </p>
      ) : null}
      {tokenError && !connected ? (
        <p className="absolute inset-x-0 top-16 z-10 text-center text-xs font-semibold text-amber-300">
          {tokenDenyMessage ?? "تعذر جلب تذكرة الوضع الحي — جرّب تاني"}
        </p>
      ) : null}
      {voiceNote ? (
        <p className="absolute inset-x-0 top-16 z-10 text-center text-xs font-semibold text-amber-300">
          {voiceNote}
        </p>
      ) : null}

      {/* المنتصف: روبوت سيلينا نفسه (موحّد مع الشات) + الموجة الحية */}
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-4">
        <div className="pointer-events-none flex h-[34vh] max-h-[300px] w-[34vh] max-w-[300px] items-center justify-center">
          <ThinkingRobot phase={livePhase} size={200} />
        </div>
        <LiveWave
          analyserRef={analyserRef}
          listening={listening && !speaking}
          speaking={speaking}
          thinking={status === "thinking"}
        />
        {listening && !speaking && !userTalking ? (
          <p className="text-center text-[11px] font-bold text-cyan-300/80">
            بيسمعك… اتكلم وسيبه لما تخلص
          </p>
        ) : null}
        {userTalking ? (
          <p className="text-center text-[11px] font-bold text-violet-300">بتتكلم… اسيبني أسمعك</p>
        ) : null}
        {listening && shortDroppedAt ? (
          <p
            className="text-center text-[11px] text-sl-dim/80"
            aria-live="off"
            role="note"
          >
            آخر مقطع قصير اتسقط (صمت أو كلام مقصوص) — اتكلم بصوت أوضح وأطول
          </p>
        ) : null}
      </div>

      {/* عمود النص — تحت الموجة (زي جيميناي: الرسايل في النص) */}
      <div className="relative z-10 mx-auto flex w-full max-w-lg flex-0 flex-col px-4 pb-1">
        <div
          ref={transcriptRef}
          className="slim-scroll sl-fade-top max-h-32 space-y-1.5 overflow-y-auto pe-1"
          role="log"
          aria-label="النص المباشر للمحادثة"
        >
          {transcript.map((e) => (
            <div
              key={e.id}
              className={cn(
                "animate-msg-in mx-auto max-w-[85%] rounded-2xl px-3 py-2 text-xs leading-6 backdrop-blur-sm",
                e.role === "user"
                  ? "bg-sl-userbubble text-sl-ink"
                  : "bg-white/[0.06] text-sl-ink/90"
              )}
            >
              {e.attachments?.length ? (
                <span className="mb-1 flex flex-wrap gap-1">
                  {e.attachments.map((a, i) => (
                    <span
                      key={i}
                      className="rounded-full bg-black/30 px-2 py-0.5 text-[10px] font-bold text-violet-200"
                    >
                      {a.mime.startsWith("image/") ? "🖼 " : "📎 "}
                      {a.name}
                    </span>
                  ))}
                </span>
              ) : null}
              {e.text}
            </div>
          ))}
        </div>
      </div>

      {/* شريط التحكم السفلي — المايك الكبير + الكتابة */}
      <div className="relative z-10 flex flex-col items-center gap-2 px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        {/* مفتاح النقل: محرك سيلينا (افتراضي) أو مباشر Gemini (توكن مؤقت) */}
        <div className="flex items-center gap-1 rounded-full border border-sl-line bg-black/25 p-1" role="group" aria-label="اختيار نقل الوضع الحي">
          <button
            type="button"
            aria-pressed={!direct}
            onClick={() => {
              if (listening) {
                if (direct) stopDirect();
                else stopListening();
              }
              setDirect(false);
            }}
            className={cn(
              "rounded-full px-3 py-1.5 text-[11px] font-bold transition-colors",
              !direct ? "sl-grad-bg text-white" : "text-sl-dim hover:text-sl-ink",
            )}
          >
            محرك سيلينا
          </button>
          <button
            type="button"
            aria-pressed={direct}
            onClick={() => {
              if (listening) {
                if (direct) stopDirect();
                else stopListening();
              }
              setDirect(true);
            }}
            className={cn(
              "rounded-full px-3 py-1.5 text-[11px] font-bold transition-colors",
              direct ? "sl-grad-bg text-white" : "text-sl-dim hover:text-sl-ink",
            )}
          >
            مباشر Gemini
          </button>
        </div>
        {direct && directVoice ? (
          <p className="text-center text-[11px] font-bold text-amber-300/90" role="note">
            الصوت المباشر مقفول على {directVoice} — مش الصوت المختار من الإعدادات
          </p>
        ) : null}
        {/* Phase B: TTFA number removed from the UI — owner rule:
            no technical details / status numbers on user surfaces.
            TTFA is measured via console + window.__selenaLiveTTFA. */}
        {/* المايك — دوسة واحدة = محادثة مكتفية إيدك */}
        <button
          type="button"
          onClick={() => {
            if (listening) {
              if (direct) stopDirect();
              else stopListening();
            } else if (direct) void startDirect();
            else void startListening();
          }}
          aria-label={listening ? "إيقاف الاستماع" : "ابدأ المحادثة الصوتية"}
          aria-pressed={listening}
          className={cn(
            "relative flex touch-none select-none items-center justify-center rounded-full text-white transition-all duration-200",
            micSize,
            listening
              ? "scale-105 bg-red-500/90 shadow-[0_0_44px_rgba(239,68,68,0.45)]"
              : "sl-grad-bg shadow-[0_0_36px_var(--sl-glow)] hover:scale-105"
          )}
        >
          {listening ? (
            <>
              <span className="sl-pulse-ring absolute inset-0 rounded-full bg-red-500/40" aria-hidden="true" />
              <Square className="h-6 w-6" aria-hidden="true" />
            </>
          ) : (
            <Mic className="h-8 w-8" aria-hidden="true" />
          )}
        </button>
        <p className="text-[10px] text-sl-dim/80">
          {listening
            ? "الاستماع مستمر — اتكلم وهي ترد فورًا · كلامك وهي بتتكلم بقطعها"
            : "دوس المايك واتكلم — زي جيميناي لايف بالظبط"}
        </p>

        {/* إدخال نصي احتياطي + مرفقات */}
        {showText ? (
          <div className="flex w-full max-w-sm flex-col gap-2 rounded-2xl border border-sl-line bg-black/35 p-1.5 backdrop-blur-md">
            {attachments.length ? (
              <div className="flex flex-wrap gap-1.5 px-1 pt-1">
                {attachments.map((a, i) => (
                  <span
                    key={i}
                    className="flex items-center gap-1.5 rounded-full bg-white/10 py-1 ps-1 pe-2.5 text-[10px] font-bold text-sl-ink"
                  >
                    {a.mime.startsWith("image/") ? (
                      <img src={a.dataUrl} alt={a.name} className="h-6 w-6 rounded-full object-cover" />
                    ) : (
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/10 text-[9px]">
                        ملف
                      </span>
                    )}
                    <span className="max-w-24 truncate">{a.name}</span>
                    <button
                      type="button"
                      aria-label={`إزالة ${a.name}`}
                      onClick={() => setAttachments((list) => list.filter((_, j) => j !== i))}
                      className="flex h-5 w-5 items-center justify-center rounded-full bg-black/40 text-white/80 hover:bg-black/60"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            ) : null}
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label="إرفاق صورة أو ملف"
                title="ارفع صورة أو ملف لسيلينا"
                onClick={() => fileInputRef.current?.click()}
                disabled={attachments.length >= 4}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink disabled:opacity-40"
              >
                <Paperclip className="h-5 w-5" aria-hidden="true" />
              </button>
              <input
                value={textDraft}
                onChange={(e) => setTextDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") sendText();
                }}
                placeholder="اكتب لسيلينا… أو ارفق صورة/ملف"
                aria-label="إدخال نصي في الوضع الحي"
                className="h-11 min-w-0 flex-1 bg-transparent px-3 text-sm text-sl-ink placeholder:text-sl-dim focus:outline-none"
              />
              <button
                type="button"
                onClick={sendText}
                disabled={!textDraft.trim() && !attachments.length}
                aria-label="إرسال النص"
                className="sl-grad-bg flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-white transition-opacity disabled:opacity-35"
              >
                <Send className="h-4 w-4 -scale-x-100" aria-hidden="true" />
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setShowText(true)}
            className="flex h-9 items-center gap-1.5 rounded-full border border-sl-line bg-black/25 px-4 text-[11px] font-bold text-sl-dim backdrop-blur-sm transition-colors hover:text-sl-ink"
            aria-label="فتح الكتابة"
          >
            <Keyboard className="h-3.5 w-3.5" aria-hidden="true" />
            اكتب بدل الكلام
          </button>
        )}

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*,.pdf,.txt,.doc,.docx,.md,.csv,.json"
          className="hidden"
          onChange={(e) => {
            void addFiles(e.target.files);
            e.target.value = "";
          }}
          aria-hidden="true"
          tabIndex={-1}
        />
      </div>
    </div>
  );
}
