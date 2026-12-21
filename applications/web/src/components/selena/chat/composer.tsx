// ═══════════════════════════════════════════════════════════════════
// الكومبوزر (أوامر المالك V24 + V26):
// V24: «حطه جوه صندوق كتابة… في أقصى الشمال زرار اللايف وجنبه زرار
//  المايك… كتبت كلام، زرار المايك بتحول لزرار رسالة… لحد ما شكله
//  ChatGPT وش».
// V26: (١) زرار «+» بقايمة ظاهرة مركزية (مش متاكلة) — صورة/ملف/كاميرا.
//  (٢) زرار التفكير جوه الصندوق — أي مستخدم يفتح/يقفل/يغير المستوى،
//  ولما يتفتح شريط التفكير يظهر جوه الصندوق نفسه. (٣) المايك بموجة
//  صوت حية بتتحرك مع الصوت (زي ChatGPT) وقت التسجيل.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp, AudioWaveform, Brain, Camera, Compass, FileText, FolderOpen, Gift, ImagePlus, Mic, Plug, Plus, Sparkles, Square, X,
} from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { useSelena, DRAFT_KEY, type SendAttachment } from "@/lib/selena/store";
import { selenaApi, THINKING_LEVELS_AR, type LibraryItem, type ThinkingLevel } from "@/lib/selena/client";
import { DUPLICATE_LIVE_TURN_AR } from "@/lib/selena/turn-error";
import { isDuplicateOfLiveTurn } from "@/lib/selena/duplicate-send";
import { sttErrorDescription, micErrorDescription } from "@/lib/selena/audio-errors";
import { ModelPicker } from "./model-picker";
import { PetChip } from "./pet-chip"; // V29-PET — حبة البتكس فوق الصندوق
import { Spinner } from "../ui-bits";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

// PARITY-B3 — ثابت رسايل فاضي (مرجع ثابت عشان تبعية الـselector تفضل مستقرة)
const EMPTY_MESSAGES: import("@/lib/selena/client").UiMessage[] = [];

// (UPLOAD-POLICY 2026-10-05 · أمر المالك) مفيش حد لعدد الملفات في الرسالة —
// السقف الحقيقي = 200MB إجمالي للطلب الواحد (مطبّق في الباك إند).
// (QUOTA-LOCKS-REMOVAL 2026-11-10 · أمر المالك) — أُلغي الحد العملي
// للواجهة (20 ملف/رسالة) وسقف ملفات المكتبة (8/مهمة): بلا حد عددي،
// وميزانية التوكنات هي الحاكم.
const UPLOAD_MAX_MB = 200; // إجمالي الطلب الواحد (نفس سقف الباك إند)
const THINKING_LEVELS: ThinkingLevel[] = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];

// ── موجة الصوت الحية (زي ChatGPT): قضبان بتتحرك مع مستوى الصوت ──
function LiveWaveform({
  analyserRef,
  active,
}: {
  analyserRef: React.RefObject<AnalyserNode | null>;
  active: boolean;
}) {
  const barsRef = useRef<(HTMLSpanElement | null)[]>([]);
  const rafRef = useRef(0);
  const levels = useRef<number[]>(Array.from({ length: 28 }, () => 0.08));

  useEffect(() => {
    if (!active) return;
    let frame = 0;
    const buf = new Uint8Array(512);
    const tick = () => {
      const analyser = analyserRef.current;
      let rms = 0;
      if (analyser) {
        analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = (buf[i] - 128) / 128;
          sum += v * v;
        }
        rms = Math.min(1, Math.sqrt(sum / buf.length) * 3.4);
      }
      // موجة عضوية: كل قضيب بياخد نص RMS + نبضة طورية مختلفة
      const t = Date.now() / 130;
      for (let i = 0; i < levels.current.length; i++) {
        const phase = Math.sin(t + i * 0.55) * 0.28;
        const center = 1 - Math.abs(i - levels.current.length / 2) / (levels.current.length / 2);
        const target = Math.max(0.06, rms * (0.35 + center * 0.85) + phase * rms + 0.06);
        levels.current[i] = levels.current[i] * 0.55 + target * 0.45;
        const el = barsRef.current[i];
        if (el) el.style.transform = `scaleY(${Math.min(1.6, levels.current[i]).toFixed(3)})`;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [active, analyserRef]);

  if (!active) return null;
  return (
    <div
      className="flex h-9 flex-1 items-center justify-center gap-[3px] px-1"
      role="img"
      aria-label="موجة الصوت الحية — بيسجل صوتك"
    >
      {Array.from({ length: 28 }).map((_, i) => (
        <span
          key={i}
          ref={(el) => {
            barsRef.current[i] = el;
          }}
          className="sl-grad-bg w-[3px] origin-center rounded-full"
          style={{ height: `${Math.min(30, 12 + i % 7 * 3)}px`, transform: "scaleY(0.1)" }}
          aria-hidden="true"
        />
      ))}
    </div>
  );
}

export function Composer() {
  const sendMessage = useSelena((s) => s.sendMessage);
  // SURVEY-REPLY-TO-CHAT — الرد الصريح على رسالة رد الاستطلاع.
  const activeConversationId = useSelena((s) => s.activeConversationId);
  const replyTarget = useSelena((s) => s.replyTarget);
  const setReplyTarget = useSelena((s) => s.setReplyTarget);
  // Track 5 — multi-message: busy بقى مؤشر عرض بس (زرار الإيقاف) —
  // لم يعد يقفل الإرسال: الرسالة الجديدة بتروح طابور المحادثة.
  // (PARITY-B3 §21-30 كان قيّده بالمحادثة النشطة بس؛ الطابور يلغي
  // القيد حتى في نفس المحادثة.)
  const activeMessages = useSelena(
    (s) => s.messages[s.activeConversationId ?? DRAFT_KEY] ?? EMPTY_MESSAGES,
  );
  const busy = useMemo(
    () => activeMessages.some((m) => m.role === "assistant" && m.status === "streaming"),
    [activeMessages],
  );
  const cancelActiveRun = useSelena((s) => s.cancelActiveRun);
  const chatMode = useSelena((s) => s.chatMode);
  const liveOpen = useSelena((s) => s.liveOpen);
  const setLiveOpen = useSelena((s) => s.setLiveOpen);
  const thinkingLevel = useSelena((s) => s.thinkingLevel);
  const setThinkingLevel = useSelena((s) => s.setThinkingLevel);
  // WELCOME-50 (أمر المالك 2026-10-19): شارة الرسايل الترحيبية
  const welcomeRemaining = useSelena((s) => s.welcomeRemaining);
  const [draft, setDraft] = useState("");
  const [attachments, setAttachments] = useState<SendAttachment[]>([]);
  // (UPLOAD-POLICY) قفل الإرسال لحد ما الرفع يكمّل 100% (العدّاد)
  const [uploading, setUploading] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [plusOpen, setPlusOpen] = useState(false);
  // COMPOSER-SIMPLIFY (2026-11-02): thinking levels live in a nested picker — top menu stays short.
  const [thinkingPickerOpen, setThinkingPickerOpen] = useState(false);
  // ═══ إخلاء المسؤولية (أمر المالك 2026-10-07) ═══
  // يظهر مرة واحدة بس لكل مستخدم: أول ما يفتح الشات أول مرة.
  // لازم يتخفي تلقائيًا بعد ثوانٍ — مفيش ضغطة مطلوبة من المستخدم.
  // الـflag بيتحفظ لحظة العرض (مش لحظة الضغط) عشان مايتكررش أبدًا.
  const [showDisclaimer, setShowDisclaimer] = useState(false);
  useEffect(() => {
    let seen = true;
    try { seen = window.localStorage.getItem("selena-disclaimer-seen") === "1"; } catch { seen = false; }
    if (seen) return;
    setShowDisclaimer(true);
    // نعلّم إنه اتشاف فورًا + نخفيه تلقائيًا (مفيش ضغطة مطلوبة)
    try { window.localStorage.setItem("selena-disclaimer-seen", "1"); } catch { /* ignore */ }
    const t = window.setTimeout(() => setShowDisclaimer(false), 8000);
    return () => window.clearTimeout(t);
  }, []);
  const dismissDisclaimer = () => setShowDisclaimer(false);
  // V35 (§6/§8) — منتقي ملفات المكتبة (نطاق المهمة) + التنقل السريع
  const openPage = useSelena((s) => s.openPage);
  const openOverlay = useSelena((s) => s.openOverlay);
  // B7P1 (20261002): بوابات قائمة «+» — صفحات الإدارة للأدمن بس، وربط
  // القنوات للمستخدم بيفتح مساره الحقيقي (integrations — كود الربط)،
  // مش كونسول الأدمن.
  const userRole = useSelena((s) => s.user?.role);
  const isAdminUser = userRole === "admin" || userRole === "superadmin";
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryPicks, setLibraryPicks] = useState<{ fileId: string; name: string; mime: string }[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);

  const work = chatMode === "work";
  const hasText = draft.trim().length > 0;
  // FIX-RESEND (2026-11-08): المسودة مطابقة لنص دور حي/مؤجل في نفس
  // المحادثة (نص صافي بلا مرفقات/ملفات مكتبة) — زرار الإرسال يتعطّل
  // لنفس النص ده بس (شكل/حالة فقط — مكانه وحجمه زي ما هما)، ونفس
  // النص بيظهر في الـtitle. نص مختلف بيتبعت عادي للطابور.
  const isDuplicateDraft = useMemo(
    () =>
      hasText &&
      !attachments.length &&
      !libraryPicks.length &&
      // FIX-RESEND F1 (2026-11-08): رد صريح (replyTo) على رسالة في نفس
      // المحادثة — زي رد الاستطلاع — لا يُعامَل كمكرر أبدًا، حتى لو نصه
      // مطابق لنص دور حي (نفس شرط submit() والـstore بالظبط).
      !(replyTarget && replyTarget.conversationId === activeConversationId) &&
      isDuplicateOfLiveTurn(draft, activeMessages),
    [draft, hasText, attachments, libraryPicks, activeMessages, replyTarget, activeConversationId],
  );
  const thinkingOn = thinkingLevel !== "none";

  // external prefill (quick actions from the welcome hero)
  useEffect(() => {
    const onPrefill = (e: Event) => {
      const text = (e as CustomEvent<string>).detail ?? "";
      setDraft((d) => (d ? d + " " : "") + text);
      taRef.current?.focus();
    };
    const onAttach = () => fileInputRef.current?.click();
    window.addEventListener("selena:prefill", onPrefill as EventListener);
    window.addEventListener("selena:attach", onAttach);
    return () => {
      window.removeEventListener("selena:prefill", onPrefill as EventListener);
      window.removeEventListener("selena:attach", onAttach);
    };
  }, []);

  // auto-grow (خفيف — سطرين وبعدين سكرول زي ChatGPT)
  useEffect(() => {
    const ta = taRef.current;
    if (!ta || recording) return;
    ta.style.height = "0px";
    ta.style.height = Math.min(ta.scrollHeight, 160) + "px";
  }, [draft, recording]);

  // (UPLOAD-POLICY 2026-10-05 · أمر المالك) رفع المرفقات على مساحة المستخدم
  // مع **عدّاد رفع حقيقي**: كل ملف يتقرأ → يُرفع → ياخد fileId. زر الإرسال
  // يبقى مقفول (uploading) لحد ما كل المرفقات تكمّل — الرسالة متتبعتش
  // أبدًا قبل اكتمال الرفع 100% (الفشل يشيل الملف من القايمة).
  const addFiles = async (files: FileList | null, viaCamera = false) => {
    if (!files?.length) return;
    const picked = Array.from(files);
    // سقف الطلب الواحد: مجموع الحجم الحالي + الجديد ≤ 200MB (نفس الباك إند)
    const currentMB = attachments.reduce((n, a) => n + (a.size ?? 0), 0) / (1024 * 1024);
    const incomingMB = picked.reduce((n, f) => n + f.size, 0) / (1024 * 1024);
    if (currentMB + incomingMB > UPLOAD_MAX_MB) {
      toast({
        title: `إجمالي المرفقات أكبر من ${UPLOAD_MAX_MB}MB`,
        description: "قلّل حجم/عدد الملفات في الرسالة الواحدة",
        variant: "destructive",
      });
      return;
    }
    setUploading(true);
    try {
      for (const f of picked) {
        // placeholder فوري: الملف بيبان وهو بيرتفع (spinner)
        const idx = attachments.length + 0; // للحساب بس
        void idx;
        let dataUrl = "";
        try {
          dataUrl = await new Promise<string>((resolve, reject) => {
            const r = new FileReader();
            r.onloadend = () => resolve(String(r.result ?? ""));
            r.onerror = () => reject(new Error("read error"));
            r.readAsDataURL(f);
          });
        } catch {
          toast({ title: `تعذر قراءة الملف ${f.name}`, variant: "destructive" });
          continue;
        }
        const mime = f.type || "application/octet-stream";
        const placeholder: SendAttachment = {
          name: f.name,
          mime,
          dataBase64: dataUrl.slice(dataUrl.indexOf(",") + 1),
          dataUrl,
          size: f.size,
        };
        // نضيف المرفق الأول (بيبان بسرعة) ثم نرفعه ونحدّث الـfileId
        setAttachments((a) => [...a, placeholder]);
        try {
          const up = await selenaApi.uploadFile({
            name: f.name,
            mime,
            dataBase64: placeholder.dataBase64,
            category: "uploads",
            origin: "chat",
            meta: { via: "chat-composer" },
          });
          // نلزّق fileId على نفس المرفق (بالمطابقة بالاسم+الحجم)
          setAttachments((a) =>
            a.map((x) =>
              x.name === f.name && !x.fileId && x.size === f.size
                ? { ...x, fileId: up.id }
                : x
            )
          );
        } catch (err) {
          // فشل الرفع → نشيل المرفق (العدّاد متستهلكش في الباك إند أصلًا)
          setAttachments((a) => a.filter((x) => !(x.name === f.name && !x.fileId && x.size === f.size)));
          toast({
            title: `تعذر رفع ${f.name}`,
            description: err instanceof Error ? err.message : "جرّب تاني",
            variant: "destructive",
          });
        }
      }
    } finally {
      setUploading(false);
    }
    if (viaCamera && picked.length) toast({ title: "الصورة اتضافت 📷" });
  };

  const stopRecording = (send: boolean) => {
    const rec = recRef.current;
    if (!rec || rec.state === "inactive") {
      setRecording(false);
      return;
    }
    if (!send) {
      rec.onstop = null;
      rec.stop();
      setRecording(false);
      return;
    }
    rec.stop();
  };

  const startRecording = async () => {
    if (recRef.current) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      // محلل الصوت — بيكبر الموجة الحية بمستوى الصوت الفعلي
      try {
        const ctx = new AudioContext();
        audioCtxRef.current = ctx;
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        src.connect(analyser);
        analyserRef.current = analyser;
      } catch {
        // analyser optional — الموجة بترجع لنبض هادي
      }
      const rec = new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        void audioCtxRef.current?.close().catch(() => undefined);
        audioCtxRef.current = null;
        analyserRef.current = null;
        recRef.current = null;
        setRecording(false);
        const blob = new Blob(chunks, { type: rec.mimeType || "audio/webm" });
        if (blob.size < 1200) return;
        setTranscribing(true);
        try {
          const text = await selenaApi.transcribe(blob);
          if (text) setDraft((d) => (d ? `${d} ` : "") + text);
          // V2-BUILD D8 — تنبيه واجهة عند التفريغ الفارغ (لا يغيّر قاعدة
          // «هرمس الفارغ = صمت» في transcribe()).
          else toast({ title: "التفريغ رجع فاضي", description: "التسجيل مفيهوش كلام واضح — جرّب تسجيل أوضح وأطول" });
        } catch (err) {
          // PROMPT3-FINAL — وصف مميز لكل نوع فشل STT (kind من السيرفر)
          // بدل رسالة واحدة — (التوجيه واختيار الصوت لم يُمسّا).
          toast({
            title: "التفريغ الصوتي فشل",
            description: sttErrorDescription(
              (err as { kind?: string } | null)?.kind,
              err instanceof Error ? err.message : "جرّب تاني"
            ),
            variant: "destructive",
          });
        } finally {
          setTranscribing(false);
        }
      };
      recRef.current = rec;
      rec.start();
      setRecording(true);
    } catch (err) {
      // PROMPT3-FINAL — أخطاء ميكروفون منفصلة (نفس تقسيم PROMPT3-P5
      // في Live) بدل الرسالة العامة الواحدة هنا أيضًا.
      toast({
        title: "الميكروفون مش متاح",
        description: micErrorDescription((err as { name?: string } | null)?.name),
        variant: "destructive",
      });
    }
  };

  const submit = useCallback(() => {
    const text = draft.trim();
    // FIX-RESEND (2026-11-08): مسودة مكررة لدور حي — لا إرسال ولا مسح
    // للمسودة (بتفضل ظاهرة في الصندوق)، والتوست بيشرح إن الرد الأول
    // لسه شغال. الحارس في الـstore بيغطي باقي المسارات (إعادة إرسال
    // وغيرها) — ده هنا للكومبوزر بس.
    if (isDuplicateDraft) {
      toast({ title: DUPLICATE_LIVE_TURN_AR });
      return;
    }
    // Track 5 — الإرسال مسموح أثناء دور شغال (طابور) — busy لم يعد حاجزًا.
    if (!text) return;
    // (UPLOAD-POLICY) مفيش إرسال قبل اكتمال الرفع (العدّاد)
    if (uploading) {
      toast({ title: "استنى لحد ما المرفقات ترفع خلاص" });
      return;
    }
    // مفيش إرسال لو فيه مرفق لسه ماخدش fileId
    if (attachments.some((a) => !a.fileId)) {
      toast({ title: "فيه مرفق لسه بيرتفع — استنى لحظة" });
      return;
    }
    // SURVEY-REPLY-TO-CHAT — لو فيه رد صريح مجهّز على رسالة رد الاستطلاع
    // في نفس المحادثة النشطة، بيتبعت مربوط بيها وبيرجع لخيط الاستطلاع.
    const replyTo =
      replyTarget && replyTarget.conversationId === activeConversationId
        ? replyTarget.messageId
        : null;
    void sendMessage(
      text,
      attachments.length ? attachments : undefined,
      libraryPicks.length ? libraryPicks : undefined,
      replyTo ? { replyToMessageId: replyTo } : undefined,
    );
    if (replyTo) setReplyTarget(null);
    setDraft("");
    setAttachments([]);
    setLibraryPicks([]);
  }, [draft, uploading, attachments, libraryPicks, sendMessage, replyTarget, activeConversationId, setReplyTarget, isDuplicateDraft]);

  // V35 (§8) — فتح منتقي المكتبة: قائمة حقيقية من /api/library بملكية
  // المستخدم. العناصر اللي ليها fileId (مرآة FileAsset) هي القابلة
  // للاختيار — الباقي معطّلة بسببة صادقة.
  const openLibraryPicker = async () => {
    setPlusOpen(false);
    setLibraryOpen(true);
    setLibraryLoading(true);
    try {
      const items = await selenaApi.library();
      setLibraryItems(items);
    } catch {
      setLibraryItems([]);
      toast({ title: "تعذر تحميل المكتبة", description: "جرّب تاني", variant: "destructive" });
    } finally {
      setLibraryLoading(false);
    }
  };

  const toggleLibraryPick = (item: LibraryItem) => {
    const fid = item.fileId;
    if (!fid) return;
    setLibraryPicks((list) => {
      const exists = list.some((p) => p.fileId === fid);
      if (exists) return list.filter((p) => p.fileId !== fid);
      return [...list, { fileId: fid, name: item.name, mime: item.mime ?? "application/octet-stream" }];
    });
  };

  return (
    <div className="px-3 pb-[max(0.6rem,env(safe-area-inset-bottom))] pt-1">
      <div className="mx-auto w-full max-w-3xl">
        {/* حبة الموديل + البتكس فوق الإدخال — صغيرة (mobile-first) */}
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <ModelPicker />
          </div>
          <PetChip />
        </div>

        {/* الصندوق — نضيف وصغير (ChatGPT-like): ظل خفيف + بوردر رقيق */}
        <div className="rounded-[22px] border border-sl-line bg-sl-surface p-1.5 shadow-[0_2px_12px_rgba(0,0,0,0.18)] transition-shadow focus-within:border-violet-400/40">
          {/* معاينة المرفقات — مدمجة جوه الصندوق */}
          {attachments.length || libraryPicks.length ? (
            <div className="flex flex-wrap gap-1.5 px-1 pb-1.5 pt-0.5">
              {attachments.map((a, i) => (
                <div
                  key={`att-${i}`}
                  className="group/att relative flex items-center gap-1.5 rounded-xl border border-sl-line bg-sl-surface2 px-1.5 py-1"
                >
                  {a.mime.startsWith("image/") ? (
                    <img src={a.dataUrl} alt={a.name} className="h-8 w-8 rounded-lg object-cover" />
                  ) : (
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/5 text-[10px] text-sl-dim">
                      ملف
                    </span>
                  )}
                  <span className="max-w-24 truncate text-xs text-sl-ink">{a.name}</span>
                  <button
                    type="button"
                    aria-label={`إزالة ${a.name}`}
                    onClick={() => setAttachments((list) => list.filter((_, j) => j !== i))}
                    className="flex h-5 w-5 items-center justify-center rounded-full bg-black/40 text-white/80 hover:bg-black/60"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              ))}
              {/* V35 (§8) — ملفات المكتبة المختارة: شعاع مميز — دي اللي
                  بتحدد نطاق المهمة */}
              {libraryPicks.map((p) => (
                <div
                  key={`lib-${p.fileId}`}
                  className="relative flex items-center gap-1.5 rounded-xl border border-emerald-400/40 bg-emerald-400/10 px-1.5 py-1"
                >
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-400/15 text-emerald-300">
                    <FolderOpen className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span className="flex max-w-28 flex-col">
                    <span className="truncate text-xs text-sl-ink">{p.name}</span>
                    <span className="text-[9px] font-bold text-emerald-300">نطاق المهمة · مكتبتي</span>
                  </span>
                  <button
                    type="button"
                    aria-label={`إزالة ${p.name} من النطاق`}
                    onClick={() => setLibraryPicks((list) => list.filter((x) => x.fileId !== p.fileId))}
                    className="flex h-5 w-5 items-center justify-center rounded-full bg-black/40 text-white/80 hover:bg-black/60"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          ) : null}

          {/* WELCOME-50 (أمر المالك 2026-10-19): شارة الرسايل الترحيبية —
              ٥٠ رسالة بلا أي قيود (الاستثناء الوحيد: إرسال الملفات) */}
          {welcomeRemaining != null && welcomeRemaining > 0 ? (
            <div className="mx-0.5 mb-1.5 flex items-center gap-1.5 rounded-xl border border-emerald-400/30 bg-emerald-400/[0.07] px-2 py-1.5">
              <Gift className="h-3.5 w-3.5 shrink-0 text-emerald-300" aria-hidden="true" />
              <span className="text-[11px] font-bold text-emerald-200">
                رسايل ترحيبية — باقي {welcomeRemaining} من ٥٠ · بلا أي قيود
              </span>
              <span className="ms-auto text-[10px] font-normal text-emerald-300/70">هدية المنصة 🎁</span>
            </div>
          ) : null}

          {/* صف الإدخال (V2-BUILD تبسيط) — RTL: يمين = زرار «+» فقط، شمال = مايك/إرسال/إيقاف فقط.
              التفكير والوضع الحي انتقلا لقائمة + ؛ لا وظيفة حُذفت. */}
          <div className="flex items-end gap-1">
            {/* يمين الصندوق: زرار «+» بقائمة ظاهرة (إصلاح «القايمة المتاكلة») */}
            <Popover open={plusOpen} onOpenChange={(open) => { setPlusOpen(open); if (!open) setThinkingPickerOpen(false); }}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label="إضافة مرفقات وأدوات"
                  aria-expanded={plusOpen}
                  title="صور وملفات وكاميرا وأدوات — والتفكير والوضع الحي هنا كمان"
                  className={cn(
                    "relative mb-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-all",
                    plusOpen
                      ? "bg-violet-400/20 text-violet-200 rotate-45"
                      : "text-sl-dim hover:bg-white/10 hover:text-sl-ink disabled:opacity-40"
                  )}
                >
                  <Plus className="h-4.5 w-4.5" aria-hidden="true" />
                  {thinkingOn ? (
                    <span aria-hidden="true" className="absolute -end-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-violet-400 ring-2 ring-sl-surface" title="وضع التفكير مفعّل" />
                  ) : null}
                </button>
              </PopoverTrigger>
              <PopoverContent
                side="top"
                align="start"
                collisionPadding={12}
                sideOffset={8}
                className="max-h-[70vh] w-64 overflow-y-auto border-sl-line bg-sl-surface p-1.5 shadow-[0_8px_32px_rgba(0,0,0,0.5)]"
              >
                {/* COMPOSER-SIMPLIFY (2026-11-02) — قائمة + مختصرة: 5 صفوف فقط.
                    مستويات التفكير في منتقي ثانٍ، وروابط القدرات كلها في صفحة «اكتشف القدرات».
                    لا وظيفة حُذفت: كل مدخل قديم يوصل في ضغطتين كحد أقصى. */}
                {thinkingPickerOpen ? (
                  <>
                <button
                  type="button"
                  onClick={() => setThinkingPickerOpen(false)}
                  className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-start text-[13px] font-bold text-sl-ink transition-colors hover:bg-white/[0.06]"
                >
                  ‹ رجوع للقائمة
                </button>
                <p className="flex items-center gap-1.5 px-2 pb-1 pt-0.5 text-[10px] font-bold text-sl-dim"><Brain className="h-3.5 w-3.5 text-violet-300" aria-hidden="true" />وضع التفكير</p>
                <div className="flex flex-col gap-1 px-1 pb-1" role="radiogroup" aria-label="مستوى التفكير">
                  {THINKING_LEVELS.map((l) => (
                    <button
                      key={l}
                      type="button"
                      role="radio"
                      aria-checked={thinkingLevel === l}
                      onClick={() => { void setThinkingLevel(l); setThinkingPickerOpen(false); setPlusOpen(false); }}
                      className={cn(
                        "flex h-9 items-center justify-between rounded-xl border px-3 text-xs font-bold transition-colors",
                        thinkingLevel === l
                          ? "border-violet-400/60 bg-violet-400/10 text-violet-200"
                          : "border-transparent text-sl-dim hover:bg-white/[0.06] hover:text-sl-ink"
                      )}
                    >
                      <span>{l === "none" ? "مطفي (رد سريع)" : `تفكير ${THINKING_LEVELS_AR[l]}`}</span>
                      {thinkingLevel === l ? <span className="sl-grad-bg h-2 w-2 rounded-full" aria-hidden="true" /> : null}
                    </button>
                  ))}
                </div>
                  </>
                ) : (
                  <>
                <p className="px-2 pb-1 pt-0.5 text-[10px] font-bold text-sl-dim">أضف للرسالة</p>
                <button
                  type="button"
                  onClick={() => {
                    setPlusOpen(false);
                    fileInputRef.current?.click();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-start text-[13px] font-bold text-sl-ink transition-colors hover:bg-white/[0.06]"
                >
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-400/15 text-violet-300">
                    <ImagePlus className="h-4.5 w-4.5" aria-hidden="true" />
                  </span>
                  <span className="flex flex-col">
                    صورة أو ملف
                    <span className="text-[10px] font-normal text-sl-dim">PDF · صور · مستندات · أكواد</span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPlusOpen(false);
                    cameraInputRef.current?.click();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-start text-[13px] font-bold text-sl-ink transition-colors hover:bg-white/[0.06]"
                >
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-400/15 text-cyan-300">
                    <Camera className="h-4.5 w-4.5" aria-hidden="true" />
                  </span>
                  <span className="flex flex-col">
                    التقاط صورة
                    <span className="text-[10px] font-normal text-sl-dim">من كاميرا الجوال أو الويب</span>
                  </span>
                </button>
                <div className="my-1 h-px bg-sl-line" role="separator" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => setThinkingPickerOpen(true)}
                  aria-expanded={thinkingPickerOpen}
                  className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-start text-[13px] font-bold text-sl-ink transition-colors hover:bg-white/[0.06]"
                >
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-400/15 text-violet-300">
                    <Brain className="h-4.5 w-4.5" aria-hidden="true" />
                  </span>
                  <span className="flex flex-col">
                    وضع التفكير
                    <span className="text-[10px] font-normal text-sl-dim">{thinkingOn ? `تفكير ${THINKING_LEVELS_AR[thinkingLevel]}` : "مطفي (رد سريع)"}</span>
                  </span>
                  <span className="ms-auto flex shrink-0 items-center gap-2">
                    {thinkingOn ? <span className="sl-grad-bg h-2 w-2 rounded-full" aria-hidden="true" /> : null}
                    <span className="text-sl-dim" aria-hidden="true">‹</span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => { setPlusOpen(false); setLiveOpen(!liveOpen); }}
                  aria-pressed={liveOpen}
                  className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-start text-[13px] font-bold text-sl-ink transition-colors hover:bg-white/[0.06]"
                >
                  <span className={cn(
                    "flex h-9 w-9 items-center justify-center rounded-xl",
                    liveOpen ? "bg-violet-400/25 text-violet-200" : "bg-violet-400/15 text-violet-300"
                  )}>
                    <AudioWaveform className="h-4.5 w-4.5" aria-hidden="true" />
                  </span>
                  <span className="flex flex-col">
                    الوضع الحي (صوت + روبوت)
                    <span className="text-[10px] font-normal text-sl-dim">{liveOpen ? "شغال الآن — اضغط للإغلاق" : "اتكلم بصوتك وسيلينا ترد فورًا"}</span>
                  </span>
                </button>
                <div className="my-1 h-px bg-sl-line" role="separator" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => { setPlusOpen(false); openPage("discover"); }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-start text-[13px] font-bold text-sl-ink transition-colors hover:bg-white/[0.06]"
                >
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-400/15 text-cyan-300">
                    <Compass className="h-4.5 w-4.5" aria-hidden="true" />
                  </span>
                  <span className="flex flex-col">
                    كل القدرات
                    <span className="text-[10px] font-normal text-sl-dim">المهارات وMCP والمهام وملفاتك والمكتبة</span>
                  </span>
                </button>
                  </>
                )}
              </PopoverContent>
            </Popover>

            {/* منطقة الكتابة — أو الموجة الحية وقت التسجيل (زي ChatGPT) */}
            {recording ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-1 py-1">
                <LiveWaveform analyserRef={analyserRef} active={recording} />
                <p className="text-[10px] font-bold text-violet-300/90">بيسمعك… اتكلم واضغط ■ للإرسال</p>
              </div>
            ) : (
              <textarea
                id="selena-composer-input"
                ref={taRef}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  // حصر الإرسال: المسافة لا ترسل أبداً مهما حصل
                  if (e.key === " " || e.code === "Space") {
                    return;
                  }
                  // السهم للأسفل ينزل سطر جديد ولا يرسل
                  if (e.key === "ArrowDown") {
                    return;
                  }
                  // أجهزة الآيفون والكمبيوتر: Enter يرسل فقط لو مش ماسك Shift ومش في وضع إدخال لغوي مركب (iOS composition)
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                    e.preventDefault();
                    submit();
                  }
                }}
                placeholder={
                  work
                    ? "اطلب أي حاجة — كل القدرات مفتوحة…"
                    : "اسأل سؤال سريع — الرد فوري…"
                }
                aria-label={
                  work
                    ? "اكتب طلبك لسيلينا في شات الشغل"
                    : "اكتب سؤالك السريع لسيلينا"
                }
                rows={1}
                className="slim-scroll max-h-40 min-h-8 flex-1 resize-none bg-transparent px-1.5 py-1.5 text-[14px] leading-7 text-sl-ink placeholder:text-sl-dim focus:outline-none"
              />
            )}

            {/* المايك ↔ الإرسال (بيتحول لو فيه نص) */}
            {recording ? (
              <button
                type="button"
                aria-label="إيقاف التسجيل وإرساله للتفريغ"
                onClick={() => stopRecording(true)}
                className="mb-0.5 relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-500/90 text-white"
              >
                <span className="sl-pulse-ring absolute inset-0 rounded-full bg-red-500/50" aria-hidden="true" />
                <Square className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : busy ? (
              // V29 — زرار الإيقاف: التوليد شغال → المستخدم يقدر يلغيه فورًا.
              // Track 5 — وجنبه زرار الإرسال نفسه (رسالة جديدة تروح الطابور).
              <>
                <button
                  type="button"
                  aria-label="إيقاف التوليد"
                  title="إيقاف"
                  onClick={() => void cancelActiveRun()}
                  className="mb-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-sl-line bg-sl-surface2 text-sl-ink transition-all hover:border-red-400/40 hover:text-red-300"
                >
                  <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                </button>
                {hasText ? (
                  <button
                    type="button"
                    aria-label={isDuplicateDraft ? "الرسالة دي اتبعتت قبل كده — الرد الأول لسه شغال" : uploading ? "جاري رفع المرفقات" : "إرسال الرسالة (تدخل الطابور)"}
                    title={isDuplicateDraft ? DUPLICATE_LIVE_TURN_AR : uploading ? "استنى لحد ما المرفقات ترفع" : "إرسال — تدخل طابور المحادثة"}
                    onClick={submit}
                    disabled={uploading || isDuplicateDraft}
                    className={cn(
                      "mb-0.5 sl-grad-bg flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white transition-all",
                      uploading || isDuplicateDraft ? "opacity-40" : "shadow-[0_2px_12px_var(--sl-glow)] hover:scale-105"
                    )}
                  >
                    {uploading ? <Spinner className="h-4 w-4 text-white" /> : <ArrowUp className="h-4 w-4" aria-hidden="true" />}
                  </button>
                ) : null}
              </>
            ) : hasText ? (
              <button
                type="button"
                aria-label={isDuplicateDraft ? "الرسالة دي اتبعتت قبل كده — الرد الأول لسه شغال" : uploading ? "جاري رفع المرفقات" : "إرسال الرسالة"}
                title={isDuplicateDraft ? DUPLICATE_LIVE_TURN_AR : uploading ? "استنى لحد ما المرفقات ترفع" : "إرسال"}
                onClick={submit}
                disabled={uploading || isDuplicateDraft}
                className={cn(
                  "mb-0.5 sl-grad-bg flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white transition-all",
                  uploading || isDuplicateDraft ? "opacity-40" : "shadow-[0_2px_12px_var(--sl-glow)] hover:scale-105"
                )}
              >
                {uploading ? <Spinner className="h-4 w-4 text-white" /> : <ArrowUp className="h-4 w-4" aria-hidden="true" />}
              </button>
            ) : (
              <button
                type="button"
                aria-label="تسجيل صوتي"
                title="دوس واتكلم — بيترفرغ لنص"
                onClick={() => void startRecording()}
                disabled={transcribing}
                className={cn(
                  "mb-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors",
                  transcribing ? "text-violet-300" : "text-sl-dim hover:bg-white/10 hover:text-sl-ink"
                )}
              >
                {transcribing ? <Spinner className="h-4 w-4 text-violet-300" /> : <Mic className="h-4 w-4" aria-hidden="true" />}
              </button>
            )}

          </div>
        </div>

        {showDisclaimer ? (
          <button
            type="button"
            onClick={dismissDisclaimer}
            title="اضغط للإخفاء"
            className="mt-1 mx-auto block text-center text-[10px] leading-relaxed text-sl-dim/70 transition-opacity hover:opacity-80"
          >
            شات الشغل · سياق ٣ مليون توكن · كل الأدوات والمهارات وMCP مفتوحة + MoA — سيلينا ممكن تغلط، راجع المهم
          </button>
        ) : null}
      </div>

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/*,audio/*,.pdf,.txt,.md,.csv,.json,.xml,.html,.js,.ts,.py,.log,.yml,.yaml,.doc,.docx"
        className="hidden"
        onChange={(e) => {
          void addFiles(e.target.files);
          e.target.value = "";
        }}
        aria-hidden="true"
        tabIndex={-1}
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          void addFiles(e.target.files, true);
          e.target.value = "";
        }}
        aria-hidden="true"
        tabIndex={-1}
      />

      {/* V35 (§8) — منتقي ملفات المكتبة: قائمة حقيقية بملكية المستخدم.
          الملفات المختارة بتحدد نطاق المهمة (هي الوحيدة اللي محتواها
          وميتاداتا بتدخل سياق الدور). */}
      <Dialog open={libraryOpen} onOpenChange={setLibraryOpen}>
        <DialogContent
          dir="rtl"
          className="max-h-[80dvh] gap-0 overflow-hidden border-sl-line bg-sl-surface p-0 sm:max-w-lg"
        >
          <DialogHeader className="border-b border-sl-line px-4 py-3">
            <DialogTitle className="text-base font-extrabold text-sl-ink">
              اختاري ملفات المهمة من مكتبتك
            </DialogTitle>
            <p className="text-xs font-normal leading-relaxed text-sl-dim">
              الملفات المختارة هي <b>نطاق المهمة الوحيد</b> — سيلينا مش هتستخدم ملفاتك التانية
              إلا لو طلبت صراحةً «ابحثي في مكتبتي».
              {libraryPicks.length ? ` (مختار ${libraryPicks.length})` : ""}
            </p>
          </DialogHeader>
          <div className="max-h-[52dvh] overflow-y-auto p-2">
            {libraryLoading ? (
              <div className="flex items-center justify-center gap-2 py-10 text-sm text-sl-dim">
                <Spinner className="h-4 w-4" /> جاري تحميل مكتبتك…
              </div>
            ) : libraryItems.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-10 text-center">
                <FolderOpen className="h-8 w-8 text-sl-dim" aria-hidden="true" />
                <p className="text-sm font-bold text-sl-ink">مكتبتك فاضية</p>
                <p className="text-xs text-sl-dim">
                  ارفعي ملفات من زرار «+» (صورة أو ملف) أو خلّي سيلينا تحفظ لك ملفات — وكلها تظهر هنا.
                </p>
              </div>
            ) : (
              libraryItems.map((item) => {
                const picked = libraryPicks.some((p) => p.fileId === item.fileId);
                const selectable = Boolean(item.fileId);
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={!selectable}
                    aria-pressed={picked}
                    aria-label={`اختيار ${item.name}`}
                    onClick={() => toggleLibraryPick(item)}
                    className={cn(
                      "mb-1 flex w-full items-center gap-2.5 rounded-xl border px-3 py-2.5 text-start transition-colors",
                      picked
                        ? "border-emerald-400/50 bg-emerald-400/10"
                        : "border-transparent hover:bg-white/[0.05]",
                      !selectable && "cursor-not-allowed opacity-50"
                    )}
                  >
                    <span
                      className={cn(
                        "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl",
                        picked ? "bg-emerald-400/20 text-emerald-300" : "bg-white/5 text-sl-dim"
                      )}
                    >
                      <FileText className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-[13px] font-bold text-sl-ink">{item.name}</span>
                      <span className="text-[10px] text-sl-dim">
                        {item.mime || item.type} · {item.origin === "chat" ? "من محادثة" : item.origin === "generated" ? "مُولَّد" : "رفع"}
                        {item.size ? ` · ${Math.max(1, Math.round(item.size / 1024))}KB` : ""}
                        {!selectable ? " · غير متاح للاختيار (نسخة قديمة بلا ملف دائم)" : ""}
                      </span>
                    </span>
                    {picked ? (
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-400/25 text-[11px] font-black text-emerald-300" aria-hidden="true">
                        ✓
                      </span>
                    ) : null}
                  </button>
                );
              })
            )}
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-sl-line px-4 py-3">
            <span className="text-[11px] text-sl-dim">
              {libraryPicks.length} مختار
            </span>
            <button
              type="button"
              onClick={() => setLibraryOpen(false)}
              className="flex min-h-[40px] items-center gap-1.5 rounded-xl bg-sl-grad px-4 text-[13px] font-extrabold text-white transition-opacity hover:opacity-90"
            >
              تم — {libraryPicks.length ? `${libraryPicks.length} ملف${libraryPicks.length > 2 ? "ات" : libraryPicks.length === 2 ? "ين" : ""} في نطاق المهمة` : "من غير نطاق"}
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function prefillComposer(text: string) {
  window.dispatchEvent(new CustomEvent("selena:prefill", { detail: text }));
}

export function focusComposer() {
  document.getElementById("selena-composer-input")?.focus();
}

export function openAttachPicker() {
  window.dispatchEvent(new CustomEvent("selena:attach"));
}
