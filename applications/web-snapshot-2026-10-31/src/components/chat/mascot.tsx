"use client";

import { useId } from "react";

export type MascotState = "idle" | "thinking" | "happy";

interface MascotProps {
  size?: number;
  state?: MascotState;
  className?: string;
  float?: boolean;
}

/**
 * سيلينا mascot — glossy "S"-shaped robot.
 * - idle: happy crescent eyes + gentle float
 * - thinking: scanning round eyes + thought dots (used while AI thinks)
 */
export function Mascot({
  size = 96,
  state = "idle",
  className = "",
  float = true,
}: MascotProps) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const gradId = `sel-g-${uid}`;
  const orbitId = `sel-o-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 240 240"
      fill="none"
      role="img"
      aria-label="شعار سيلينا"
      className={`${className} ${float ? "mascot-float" : ""}`}
      style={{
        filter: "drop-shadow(0 0 14px rgba(99, 102, 241, 0.35))",
        overflow: "visible",
      }}
    >
      <defs>
        <linearGradient id={gradId} x1="40" y1="20" x2="200" y2="220" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#22d3ee" />
          <stop offset="34%" stopColor="#3b82f6" />
          <stop offset="68%" stopColor="#8b5cf6" />
          <stop offset="100%" stopColor="#ec4899" />
        </linearGradient>
        <linearGradient id={orbitId} x1="56" y1="140" x2="184" y2="180" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#60a5fa" />
          <stop offset="100%" stopColor="#c084fc" />
        </linearGradient>
      </defs>

      {/* orbital ring + node */}
      <g>
        <ellipse
          cx="120"
          cy="160"
          rx="62"
          ry="19"
          transform="rotate(-14 120 160)"
          stroke={`url(#${orbitId})`}
          strokeWidth="4.5"
          opacity="0.5"
        />
        <circle cx="177" cy="141" r="11" fill="#a5b4fc" opacity="0.35" />
        <circle cx="177" cy="141" r="6" fill="#e0f2fe" />
      </g>

      {/* the S body */}
      <path
        d="M 158 58
           C 158 36, 82 30, 82 62
           C 82 94, 158 90, 158 122
           C 158 154, 82 150, 82 182
           C 82 210, 132 213, 146 197"
        stroke={`url(#${gradId})`}
        strokeWidth="33"
        strokeLinecap="round"
      />

      {/* ear / audio module */}
      <circle cx="72" cy="52" r="15" fill={`url(#${gradId})`} />
      <circle cx="72" cy="52" r="7.5" fill="#1e293b" />

      {/* face plate */}
      <rect x="93" y="40" width="54" height="46" rx="23" fill="#0f172a" />

      {/* gloss highlight */}
      <ellipse cx="147" cy="41" rx="11" ry="5.5" fill="#ffffff" opacity="0.5" transform="rotate(38 147 41)" />

      {/* eyes */}
      {state === "thinking" ? (
        <g className="mascot-eyes-scan">
          <circle cx="109" cy="64" r="5.6" fill="#ffffff" />
          <circle cx="131" cy="64" r="5.6" fill="#ffffff" />
        </g>
      ) : (
        <g>
          <path
            d="M 103 67 Q 109.5 58, 116 67"
            stroke="#ffffff"
            strokeWidth="5"
            strokeLinecap="round"
          />
          <path
            d="M 124 67 Q 130.5 58, 137 67"
            stroke="#ffffff"
            strokeWidth="5"
            strokeLinecap="round"
          />
        </g>
      )}

      {/* thought dots while thinking */}
      {state === "thinking" && (
        <g fill="#8b5cf6">
          <circle cx="168" cy="52" r="4" className="mascot-think-dot" />
          <circle cx="180" cy="42" r="4.6" className="mascot-think-dot" style={{ animationDelay: "0.22s" }} />
          <circle cx="193" cy="33" r="5.2" className="mascot-think-dot" style={{ animationDelay: "0.44s" }} />
        </g>
      )}

      {/* sparkles */}
      <path
        d="M 34 48 l 3 7 7 3 -7 3 -3 7 -3 -7 -7 -3 7 -3 z"
        fill="#67e8f9"
        className="mascot-twinkle"
      />
      <path
        d="M 200 92 l 2.4 5.6 5.6 2.4 -5.6 2.4 -2.4 5.6 -2.4 -5.6 -5.6 -2.4 5.6 -2.4 z"
        fill="#f0abfc"
        className="mascot-twinkle"
        style={{ animationDelay: "1.1s" }}
      />
      <path
        d="M 52 128 l 2 4.6 4.6 2 -4.6 2 -2 4.6 -2 -4.6 -4.6 -2 4.6 -2 z"
        fill="#93c5fd"
        className="mascot-twinkle"
        style={{ animationDelay: "1.8s" }}
      />
    </svg>
  );
}
