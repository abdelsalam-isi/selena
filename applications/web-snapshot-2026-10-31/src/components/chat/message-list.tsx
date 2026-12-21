"use client";

import { Fragment, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Copy, Check, Briefcase } from "lucide-react";
import { Mascot } from "./mascot";

export interface ChatMessage {
  id: string;
  role: string;
  content: string;
  thinking?: string | null;
  isTask?: boolean;
  createdAt: string;
  error?: boolean;
}

function formatTime(iso: string) {
  try {
    return new Date(iso).toLocaleTimeString("ar-EG", {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function UserBubble({ m }: { m: ChatMessage }) {
  return (
    <div className="animate-msg-in flex justify-start" dir="rtl">
      <div className="max-w-[85%]">
        {m.isTask && (
          <span className="mb-1 inline-flex items-center gap-1 rounded-full bg-[#e8f0fe] px-2.5 py-0.5 text-[11px] font-medium text-[#1a56b0]">
            <Briefcase className="h-3 w-3" aria-hidden="true" />
            وضع العمل
          </span>
        )}
        <div
          className={`rounded-[22px] rounded-tr-[8px] px-4 py-3 text-[15px] leading-[1.85] whitespace-pre-wrap ${
            m.error ? "bg-[#fdeded] text-[#8a3535]" : "bg-[#f0f4f9] text-[#202124]"
          }`}
        >
          {m.content}
        </div>
        <div className="mt-1 pe-1 text-[11px] text-[#9aa6b5]">{formatTime(m.createdAt)}</div>
      </div>
    </div>
  );
}

function AssistantMessage({ m }: { m: ChatMessage }) {
  const [copied, setCopied] = useState(false);
  const [showThinking, setShowThinking] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(m.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard unavailable */
    }
  };

  return (
    <div className="animate-msg-in flex items-start gap-2.5" dir="rtl">
      <Mascot size={34} state="idle" float={false} className="mt-1 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="selena-md text-[15px] text-[#202124]">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown>
        </div>

        {m.thinking && (
          <div className="mt-2">
            <button
              type="button"
              onClick={() => setShowThinking((v) => !v)}
              className="text-[12px] font-medium text-[#5f6368] underline decoration-dotted underline-offset-4 transition hover:text-[#202124]"
            >
              {showThinking ? "إخفاء التفكير" : "عرض التفكير"}
            </button>
            {showThinking && (
              <div className="mt-1.5 rounded-xl border border-black/[0.06] bg-white/60 p-3 text-[12.5px] leading-6 text-[#5f6368]">
                {m.thinking}
              </div>
            )}
          </div>
        )}

        <div className="mt-1.5 flex items-center gap-2 text-[#9aa6b5]">
          <span className="text-[11px]">{formatTime(m.createdAt)}</span>
          <button
            type="button"
            onClick={copy}
            aria-label="نسخ الرد"
            className="flex h-7 w-7 items-center justify-center rounded-full transition hover:bg-black/5 active:scale-90"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-emerald-500" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

/** سطر تفكير صغير جدًا — ده كل اللي بيظهر في الشات وقت التفكير
 *  (الانيميشن الكبير موجود في الدايرة الصغيرة بس) */
export function ThinkingLine({ label = "سيلينا تفكر الآن…" }: { label?: string }) {
  return (
    <div className="animate-fade-in flex items-center gap-2.5 ps-1" dir="rtl" aria-live="polite">
      <Mascot size={22} state="thinking" float={false} />
      <span className="animate-pulse text-[13px] font-medium text-[#5f6368]">{label}…</span>
    </div>
  );
}

export function MessageList({ messages }: { messages: ChatMessage[] }) {
  return (
    <>
      {messages.map((m) => (
        <Fragment key={m.id}>
          {m.role === "user" ? <UserBubble m={m} /> : <AssistantMessage m={m} />}
        </Fragment>
      ))}
    </>
  );
}
