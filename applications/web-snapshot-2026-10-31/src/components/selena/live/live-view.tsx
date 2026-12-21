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
import dynamic from "next/dynamic";
import { io, type Socket } from "socket.io-client";
import { Keyboard, Mic, Paperclip, Send, Square, VolumeX, X } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { useSelena } from "@/lib/selena/store";
import { blobToBase64 } from "@/lib/selena/client";
import type { RobotDriver, RobotState } from "./robot";
import { cn } from "@/lib/utils";

const RobotScene = dynamic(() => import("./robot").then((m) => m.RobotScene), {
  ssr: false,
});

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
  const [listening, setListening] = useState(false); // الوضع المستمر شغال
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
  useEffect(() => {
    const isProd = process.env.NEXT_PUBLIC_SELENA_BACKEND === "prod";
    let socket: ReturnType<typeof io> | null = null;
    let cancelled = false;
    (async () => {
      let authToken: string | undefined;
      try {
        const r = await fetch("/selena/api/live/token", { credentials: "include" });
        if (r.ok) {
          const d = (await r.json()) as { token?: string };
          authToken = d.token;
        }
      } catch {
        // جلب التذكرة فشل — المحرك هيرفض الاتصال لو التذكرة مطلوبة
      }
      if (cancelled) return;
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
    socket.on("user.transcript", (data: { text?: string; attachments?: { name: string; mime: string }[] }) => {
      if (typeof data?.text === "string" && data.text) {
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
    });
    // 🎵 وضع الغناء — مؤشر واضح إن سيلينا بتغني (نظام الغناء V27)
    socket.on("ai.singing", (data: { on?: boolean }) => {
      setSinging(Boolean(data?.on));
    });
    socket.on("ai.text", (data: { text?: string }) => {
      if (typeof data?.text === "string" && data.text) push("assistant", data.text);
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
      driver.current.state = listening ? "listening" : "idle";
      setStatus(listening ? "listening" : "idle");
      setSinging(false);
      if (!audioQueue.current.length) setSpeaking(false);
    });
    socket.on("live.error", (data: { messageAr?: string; code?: string }) => {
      toast({
        title: "الوضع الحي",
        description: typeof data?.messageAr === "string" ? data.messageAr : "جرّب تاني",
        variant: "destructive",
      });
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
      audio.onerror = advance;
      void audio.play().catch(() => {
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
  }, []);

  // transcript autoscroll
  useEffect(() => {
    const el = transcriptRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [transcript]);

  // ── المقاطعة (barge-in manual + auto) ──
  const interrupt = () => {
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
    const room = 4 - attachments.length;
    if (room <= 0) {
      toast({ title: "الحد الأقصى ٤ مرفقات في الرد" });
      return;
    }
    const picked = Array.from(files).slice(0, room);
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
    setAttachments((a) => [...a, ...next].slice(0, 4));
  };

  const closeLive = () => {
    stopListening();
    onClose();
  };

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
          {connected ? null : <span className="ms-2 text-[10px] opacity-70">(غير متصلة)</span>}
        </span>
      </div>
      {engineDown ? (
        <p className="absolute inset-x-0 top-16 z-10 text-center text-xs font-semibold text-amber-300">
          محرك الصوت مش متاح دلوقتي — جرّب تاني
        </p>
      ) : null}

      {/* المنتصف: الروبوت + الموجة الحية (زي جيميناي لايف) */}
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-4">
        <div className="pointer-events-none h-[34vh] max-h-[300px] w-[34vh] max-w-[300px]">
          <RobotScene driver={driver} />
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
        {/* المايك — دوسة واحدة = محادثة مكتفية إيدك */}
        <button
          type="button"
          onClick={() => {
            if (listening) stopListening();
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
