"use client";

import { useEffect, useRef } from "react";
import { Plus, ArrowUp, Square, Brain, Briefcase, Gauge } from "lucide-react";
import { StatusCircle } from "./status-circle";
import { MODES, type ReplyMode } from "@/lib/engines";

interface ModeChipProps {
  icon: React.ReactNode;
  label: string;
  onClick?: () => void;
  title?: string;
}

function ModeChip({ icon, label, onClick, title }: ModeChipProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className="flex items-center gap-1.5 rounded-full border border-[#c7dbf7] bg-white/85 px-3 py-1 text-[12px] font-semibold text-[#1a56b0] shadow-sm transition hover:bg-white active:scale-95"
    >
      {icon}
      {label}
    </button>
  );
}

interface InputBarProps {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  thinking: boolean;
  onStop?: () => void;
  onOpenPlus: () => void;
  onMicClick?: () => void;
  thinkingMode: boolean;
  onToggleThinking: () => void;
  workMode: boolean;
  onToggleWork: () => void;
  mode: ReplyMode;
  onSetMode: (m: ReplyMode) => void;
  taskRunning: boolean;
}

export function InputBar({
  value,
  onChange,
  onSend,
  thinking,
  onStop,
  onOpenPlus,
  onMicClick,
  thinkingMode,
  onToggleThinking,
  workMode,
  onToggleWork,
  mode,
  onSetMode,
  taskRunning,
}: InputBarProps) {
  const taRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 132)}px`;
  }, [value]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // حصر الإرسال: المساحة لا ترسل أبداً
    if (e.key === " " || e.code === "Space") {
      return;
    }
    // السهم للأسفل ينزل سطر ولا يرسل
    if (e.key === "ArrowDown") {
      return;
    }
    // أجهزة الآيفون والكمبيوتر: Enter يرسل فقط لو مش ماسك Shift ومش في وضع إدخال لغوي مركب
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      if (!thinking) onSend();
    }
  };

  const modeLabel = MODES.find((m) => m.id === mode)?.label ?? "تلقائي";
  const showChips = thinkingMode || workMode || mode !== "auto";

  return (
    <div className="px-3 pb-[max(10px,env(safe-area-inset-bottom))] pt-1.5 sm:px-4">
      <div className="mx-auto max-w-3xl">
        {/* active mode chips */}
        {showChips && (
          <div className="animate-fade-in mb-2 flex flex-wrap items-center gap-2 px-1" dir="rtl">
            {thinkingMode && (
              <ModeChip
                icon={<Brain className="h-3.5 w-3.5" aria-hidden="true" />}
                label="تفكير"
                title="إلغاء وضع التفكير"
                onClick={onToggleThinking}
              />
            )}
            {workMode && (
              <ModeChip
                icon={<Briefcase className="h-3.5 w-3.5" aria-hidden="true" />}
                label="وضع العمل"
                title="إلغاء وضع العمل"
                onClick={onToggleWork}
              />
            )}
            {mode !== "auto" && (
              <ModeChip
                icon={<Gauge className="h-3.5 w-3.5" aria-hidden="true" />}
                label={modeLabel}
                title="رجوع للتلقائي"
                onClick={() => onSetMode("auto")}
              />
            )}
          </div>
        )}

        {/* the pill */}
        <div
          className="flex items-end gap-1.5 rounded-[28px] border border-black/[0.05] bg-white px-2 py-1.5 shadow-[0_4px_18px_rgba(25,60,110,0.10)]"
          dir="rtl"
        >
          {/* + button (right side in RTL) */}
          <button
            type="button"
            onClick={onOpenPlus}
            aria-label="خيارات إضافية"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition hover:bg-black/5 active:scale-90"
          >
            <Plus className={`h-6 w-6 text-[#202124] transition-transform ${workMode ? "rotate-45" : ""}`} aria-hidden="true" />
          </button>

          <textarea
            ref={taRef}
            dir="rtl"
            rows={1}
            value={value}
            disabled={thinking}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={workMode ? "اكتب مهمة لسيلينا تنفذها خطوة بخطوة…" : "اسأل سيلينا"}
            aria-label="اكتب رسالتك"
            className="max-h-32 min-h-[40px] flex-1 resize-none bg-transparent px-1.5 py-2 text-[15px] leading-7 text-[#202124] outline-none placeholder:text-[#9aa6b5] disabled:opacity-60"
          />

          {/* left side: status circle / send / stop */}
          <div className="flex shrink-0 items-center gap-2">
            {thinking ? (
              <>
                <button
                  type="button"
                  onClick={onStop}
                  aria-label="إيقاف"
                  className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#f1f3f4] transition hover:bg-[#e6e9ec] active:scale-90"
                >
                  <Square className="h-4 w-4 fill-current text-[#3c4043]" aria-hidden="true" />
                </button>
                <StatusCircle thinking size={40} />
              </>
            ) : value.trim() ? (
              <button
                type="button"
                onClick={onSend}
                aria-label="إرسال"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#a8c7fa] transition hover:brightness-95 active:scale-90"
              >
                <ArrowUp className="h-5 w-5 text-[#1a73e8]" aria-hidden="true" />
              </button>
            ) : (
              <StatusCircle thinking={false} size={40} onMicClick={onMicClick} />
            )}
          </div>
        </div>

        <p className="mt-1.5 text-center text-[11px] text-[#9aa6b5]">
          {taskRunning ? "فيه مهمة شغالة — النتيجة هتظهر هنا أول ما تخلص." : "سيلينا ممكن تغلط. راجع المعلومات المهمة."}
        </p>
      </div>
    </div>
  );
}
