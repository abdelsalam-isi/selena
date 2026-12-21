"use client";

import { Mic } from "lucide-react";

interface StatusCircleProps {
  thinking?: boolean;
  size?: number;
  onMicClick?: () => void;
  label?: string;
}

/**
 * الدايرة الصغيرة — كان فيها النقطة الخضرا بتاعة LIVE واتشالت.
 * - idle: أيقونة مايك بيضا في دايرة سودا
 * - thinking: انيميشن تفكير (حلقة متدرجة بتلف + موجات صوتية بترقص)
 *   — ده الانيميشن الوحيد، مفيش انيميشن كبير جوه الشات.
 */
export function StatusCircle({
  thinking = false,
  size = 44,
  onMicClick,
  label = "صوت",
}: StatusCircleProps) {
  return (
    <span
      className="relative inline-flex shrink-0"
      style={{ width: size, height: size }}
      aria-live="polite"
    >
      {thinking && (
        <span className="status-ring absolute -inset-[3px] rounded-full" aria-hidden="true" />
      )}
      <button
        type="button"
        onClick={onMicClick}
        aria-label={thinking ? "سيلينا تفكر الآن" : label}
        title={thinking ? "سيلينا تفكر الآن" : label}
        className={`relative flex h-full w-full items-center justify-center overflow-hidden rounded-full bg-[#0b0c10] transition-transform ${
          thinking ? "pulse-soft" : "hover:scale-105 active:scale-95"
        }`}
        style={onMicClick ? undefined : { pointerEvents: "none" }}
      >
        {thinking ? (
          <span className="flex items-center gap-[3px]" aria-hidden="true">
            {[0, 1, 2, 3].map((i) => (
              <span
                key={i}
                className="eq-bar block w-[3px] rounded-full bg-white"
                style={{
                  height: Math.max(10, size * 0.38),
                  animationDelay: `${i * 0.13}s`,
                }}
              />
            ))}
          </span>
        ) : (
          <Mic className="text-white" style={{ width: size * 0.42, height: size * 0.42 }} aria-hidden="true" />
        )}
      </button>
    </span>
  );
}
