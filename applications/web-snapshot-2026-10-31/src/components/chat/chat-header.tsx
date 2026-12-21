"use client";

import { useState } from "react";
import { Menu, ChevronDown, PenLine, User } from "lucide-react";
import { Mascot } from "./mascot";
import { MODES, type ReplyMode } from "@/lib/engines";

interface ChatHeaderProps {
  mode: ReplyMode;
  onSetMode: (m: ReplyMode) => void;
  onMenu: () => void;
  onNewChat: () => void;
  onAvatar: () => void;
}

export function ChatHeader({ mode, onSetMode, onMenu, onNewChat, onAvatar }: ChatHeaderProps) {
  const [popoverOpen, setPopoverOpen] = useState(false);

  return (
    <header className="sticky top-0 z-30 border-b border-black/[0.04] bg-white/85 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-3xl items-center gap-1 px-3 sm:px-4">
        {/* hamburger (far right — RTL) */}
        <button
          type="button"
          onClick={onMenu}
          aria-label="القائمة الجانبية"
          className="flex h-10 w-10 items-center justify-center rounded-full transition hover:bg-black/5 active:scale-95"
        >
          <Menu className="h-5 w-5 text-[#202124]" aria-hidden="true" />
        </button>

        {/* selector — NO model names, only "سيلينا" + reply mode */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setPopoverOpen((v) => !v)}
            aria-label="حالة الرد"
            aria-expanded={popoverOpen}
            className="flex items-center gap-1 rounded-full px-2.5 py-1.5 transition hover:bg-black/5"
          >
            <span className="text-[15px] font-semibold text-[#202124]">سيلينا</span>
            <ChevronDown
              className={`h-4 w-4 text-[#5f6368] transition-transform ${popoverOpen ? "rotate-180" : ""}`}
              aria-hidden="true"
            />
          </button>

          {popoverOpen && (
            <>
              <button
                type="button"
                aria-label="إغلاق"
                className="fixed inset-0 z-40 cursor-default"
                onClick={() => setPopoverOpen(false)}
              />
              <div
                role="menu"
                aria-label="حالة الرد"
                className="animate-pop-in absolute top-11 right-0 z-50 w-60 rounded-2xl border border-black/[0.06] bg-white p-2 shadow-[0_12px_36px_rgba(25,60,110,0.16)]"
              >
                <p className="px-3 pt-1.5 pb-1 text-[11px] font-medium text-[#5f6368]">
                  حالة الرد — من غير أي أسماء نماذج
                </p>
                {MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={mode === m.id}
                    onClick={() => {
                      onSetMode(m.id);
                      setPopoverOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-right transition hover:bg-black/[0.04] ${
                      mode === m.id ? "bg-black/[0.05]" : ""
                    }`}
                  >
                    <span>
                      <span className="block text-[14px] font-semibold text-[#202124]">
                        {m.label}
                      </span>
                      <span className="block text-[11.5px] text-[#5f6368]">{m.hint}</span>
                    </span>
                    {mode === m.id && (
                      <span className="h-2.5 w-2.5 rounded-full bg-gradient-to-br from-[#3b82f6] to-[#ec4899]" aria-hidden="true" />
                    )}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        <div className="flex-1" />

        {/* new chat (dashed circle pen) */}
        <button
          type="button"
          onClick={onNewChat}
          aria-label="محادثة جديدة"
          className="flex h-10 w-10 items-center justify-center rounded-full transition hover:bg-black/5 active:scale-95"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-full border border-dashed border-[#9aa6b5]">
            <PenLine className="h-4 w-4 text-[#3c4043]" aria-hidden="true" />
          </span>
        </button>

        {/* avatar */}
        <button
          type="button"
          onClick={onAvatar}
          aria-label="الحساب"
          className="ms-1 flex h-9 w-9 items-center justify-center rounded-full bg-[#4285f4] text-white transition hover:brightness-95 active:scale-95"
        >
          <User className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}

interface WelcomeHeroProps {
  onSuggestion?: (text: string) => void;
}

export function WelcomeHero({ onSuggestion }: WelcomeHeroProps) {
  return (
    <section className="flex flex-col items-center justify-center px-6 pt-8 pb-4 text-center sm:pt-14">
      <Mascot size={124} state="idle" />
      <h1 className="mt-5 text-[25px] leading-[1.65] font-semibold text-[#202124] sm:text-[30px]">
        ما الذي يمكن أن أفعله لك؟
        <span className="mt-1 block">اختبِرني!</span>
      </h1>
      <p className="mt-3 max-w-md text-[13.5px] leading-6 text-[#5f6368]">
        اسألني عن أي شيء — أو فعّل <b>وضع العمل</b> من زرار <b>+</b> وأنا أنفذ مهامك خطوة بخطوة.
      </p>
      {onSuggestion && (
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
          {["اكتب لي منشور لينكدإن", "اشرح لي الذكاء الاصطناعي ببساطة", "أفكار لمشروع صغير"].map(
            (s) => (
              <button
                key={s}
                type="button"
                onClick={() => onSuggestion(s)}
                className="rounded-full border border-black/[0.08] bg-white/70 px-3.5 py-1.5 text-[12.5px] text-[#3c4043] shadow-sm transition hover:bg-white active:scale-95"
              >
                {s}
              </button>
            )
          )}
        </div>
      )}
    </section>
  );
}
