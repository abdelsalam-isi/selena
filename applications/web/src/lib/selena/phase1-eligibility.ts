// ═══════════════════════════════════════════════════════════════════
// Phase 1 fast path — eligibility (pure, no DB/network imports).
//
// A :3100 turn may run on the Phase 1 engine (Rooya deepseek-v4-flash,
// no gateway session/planning loop) ONLY when every check below holds.
// Anything else stays on the gateway front agent, byte-identical to
// today's path. This mirrors the composer predicate (MAP §3b) adapted
// to :3100 — it is deliberately NOT `isFastReply` (multi-message.ts):
// that function is queue-jump priority inside the gateway path
// (≤140 chars), not engine selection (≤4000 chars, but no tools /
// threads / voice / files).
// ═══════════════════════════════════════════════════════════════════

import { TOOL_INTENT_RE } from "./multi-message";

/** Hard API cap (service.py create_run: message must be 1..4000 chars). */
export const PHASE1_MAX_CHARS = 4000;

export interface Phase1EligibilityInput {
  text: string;
  mode: "chat" | "fast" | "work";
  /** Thinking level as resolved by the route ("none" expected). */
  thinking: string;
  attachmentCount: number;
  fileIdCount: number;
  hasImage: boolean;
  replyToMessageId: string | null;
  /** detectDependency(...) found a prior turn this message depends on. */
  hasDependency: boolean;
  botPersona?: string | null;
}

export interface Phase1Eligibility {
  eligible: boolean;
  /** Machine-readable reason (routing telemetry + tests). */
  reason: string;
}

export function isPhase1Eligible(input: Phase1EligibilityInput): Phase1Eligibility {
  const text = (input.text || "").trim();
  // Mode: chat and work. Work-mode PLAIN chat (no tool intent, no
  // attachments, no dependency — every gate below still applies) runs
  // the lean engine; that is the sub-second track's main cut
  // (2026-11-15): the owner's plain questions arrive with mode=work
  // (composer default) and the lean engine answers them in ~1.2 s
  // instead of ~4.2 s warm median on the gateway path. Anything that
  // needs tools, skills, MCP, files, threads, personas or a long task
  // stays on the gateway front agent via the gates below. fast never
  // — it is superadmin-only by fast-gate.ts and must not become a
  // backdoor that gives normal users a "fast" label.
  if (input.mode !== "chat" && input.mode !== "work") return { eligible: false, reason: `mode-${input.mode}-never-fast` };
  // Phase 1 has no thinking-level parameter.
  if (input.thinking !== "none") return { eligible: false, reason: "thinking-not-none" };
  if (!text) return { eligible: false, reason: "empty" };
  if (text.length > PHASE1_MAX_CHARS) return { eligible: false, reason: "too-long" };
  // Slash commands are expanded client-side into tool/system sends.
  if (text.startsWith("/")) return { eligible: false, reason: "slash-command" };
  if (input.attachmentCount > 0) return { eligible: false, reason: "has-attachments" };
  if (input.fileIdCount > 0) return { eligible: false, reason: "has-library-files" };
  if (input.hasImage) return { eligible: false, reason: "has-image" };
  // Phase 1 has no threading.
  if (input.replyToMessageId) return { eligible: false, reason: "reply-to" };
  if (input.hasDependency) return { eligible: false, reason: "depends-on-prior-turn" };
  // Phase 1 runs its own system prompt, never a bot persona.
  if (input.botPersona) return { eligible: false, reason: "bot-persona" };
  // Tool/skill/MCP intent stays on the gateway front agent.
  if (TOOL_INTENT_RE.test(text)) return { eligible: false, reason: "tool-intent" };
  return { eligible: true, reason: "plain-chat" };
}
