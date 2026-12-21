// ═══════════════════════════════════════════════════════════════════
// SESSION-AUDIT 2026-11-16 — deterministic assistant-output sanitizer
// (P-H4 reasoning strip, P-H5 "يا صديقي" filter, P-H6 name-ask backstop).
//
// Why this exists: the prompt rule alone failed TWICE (D2, 409 release
// live Nov 16 00:13:19 UTC — 16 "يا صديقي" + 11 name-asks AFTER it).
// This module is the deterministic layer: it runs on the final text at
// every terminal persist point (engine.ts local finalization, phase1.ts
// pump settle incl. the CANCELLED partial that carried the P-H4 leak,
// hermes-agent.ts done branch) and a reasoning-only variant runs on the
// streamed visible text (buffer.ts), so a filtered phrase can never be
// stored or rendered even if the model emits it again.
//
// Pure module: no imports, no DB, no I/O. Safe to call from routes,
// engine, hermes-agent, scheduler and turn-recovery alike. Idempotent:
// sanitize(sanitize(x)) === sanitize(x).
// ═══════════════════════════════════════════════════════════════════

export interface SanitizeOpts {
  /** Real display name when known (else null — vocatives are dropped, not replaced). */
  addressName?: string | null;
}

/** A displayName counts as a real name only if it is non-empty, not the
 * generic "مستخدم", and not the raw handle (= userId). Mirror of the
 * nameAddressLine unknown-test in persona.ts. */
export function addressNameFrom(
  displayName: string | null | undefined,
  userId?: string | null,
): string | null {
  const name = (displayName ?? "").trim();
  if (!name || name === "مستخدم") return null;
  if (userId != null && name === userId.trim()) return null;
  return name;
}

// ── P-H4: reasoning strip ────────────────────────────────────────────

const THINK_TAG_NAMES = [
  "think",
  "thinking",
  "reasoning",
  "reason",
  "thought",
  "internal_thought",
] as const;

const THINK_OPEN_RE = new RegExp(
  `<(?:${THINK_TAG_NAMES.join("|")})\\b[^>]*>`,
  "gi",
);

/** Verbatim name-block quote as the model echoed it in the P-H4 row
 * (session 1f04826c, doniaelsaeid224): the marker line plus the ONE
 * following name line — bounded so a quote mid-answer cannot eat the
 * answer that follows it. */
const NAME_BLOCK_QUOTE_RE =
  /═{2,}\s*اسم المستخدم الحالي\s*═{2,}(?:[^\n]*\n?){0,2}/g;

/** Reasoning-only remainder: English reasoning openers, no Arabic letter,
 * short. A real answer in Arabic (or a long/English answer that does not
 * open with a reasoning preamble) never matches. */
const REASONING_ONLY_RE =
  /^(Alright, I need to be careful here|I need to be careful here|Let me think about this|I notice from the system prompt|The user is asking me to explain something, but)/i;
const ARABIC_LETTER_RE = /[\u0600-\u06FF]/;

export function stripReasoning(text: string): string {
  let out = String(text ?? "");
  if (!out) return "";
  // 1. Closed <think>…</think> (etc.) pairs.
  for (const name of THINK_TAG_NAMES) {
    out = out.replace(
      new RegExp(`<${name}\\b[^>]*>[\\s\\S]*?</${name}>`, "gi"),
      "",
    );
  }
  // 2. Unclosed trailing think tag: everything after it is reasoning.
  const openIdx = out.search(THINK_OPEN_RE);
  if (openIdx >= 0) out = out.slice(0, openIdx);
  // 3. Trailing [[SELENA_META]] tail (defence in depth; parseSelenaMeta
  // is the primary handler).
  const metaIdx = out.indexOf("[[SELENA_META]]");
  if (metaIdx >= 0) out = out.slice(0, metaIdx);
  // 4. Verbatim system-prompt / name-block quotes. The name block is
  // stripped unconditionally (it is prompt scaffolding, never an answer);
  // "system prompt" sentences are stripped only when the leak signature
  // is present, so a legitimate meta-discussion about system prompts is
  // not damaged.
  const hasNameBlock = NAME_BLOCK_QUOTE_RE.test(out);
  NAME_BLOCK_QUOTE_RE.lastIndex = 0;
  out = out.replace(NAME_BLOCK_QUOTE_RE, "");
  const leakSignature =
    hasNameBlock || /I notice from the system prompt/i.test(out);
  if (leakSignature) {
    out = out.replace(/[^.!?\n]*system prompt[^.!?\n]*[.!?]?/gi, "");
  }
  // 5. Reasoning-only remainder (the exact P-H4 shape: English reasoning
  // prose, no answer follows) collapses to "" — callers' existing
  // empty-answer guards then record the turn failed instead of storing
  // the reasoning as the answer.
  const trimmed = out.trim();
  if (
    trimmed.length > 0 &&
    trimmed.length <= 2000 &&
    !ARABIC_LETTER_RE.test(trimmed) &&
    REASONING_ONLY_RE.test(trimmed)
  ) {
    return "";
  }
  return out;
}

// ── P-H5: generic-address filter ─────────────────────────────────────

// Banned vocatives, exactly the list in NAME_ADDRESS_RULE (persona.ts).
// "يا" prefix optional; the bare form ("صديقي العزيز") is covered too.
// TRACK-A 2026-11-18: the Nov 16 list missed the FEMININE forms — the
// verbatim Nov 17 live row «لا يا صديقتي!» (session 006bfc65) survived
// this sanitizer in testing, because after "صديقي" comes "ت" (an Arabic
// letter) and the lookahead blocks the match. Added: صديقتي، صديقتي
// العزيزة، صاحبتي، أستاذة (feminine of صديقي/صديقي العزيز/صاحبي/أستاذ).
// NOTE: \b is ASCII-only and NEVER matches after an Arabic letter, so the
// boundary is an explicit Arabic-letter lookahead instead.
const GENERIC_ADDRESS_RE =
  /(?:يا\s+)?(?:صديقي العزيز|صديقتي العزيزة|عزيزي المستخدم)|(?:يا\s+)?(?:صديقي|صديقتي|صاحبي|صاحبتي|حبيبي|حبيبتي|عزيزي|عزيزتي|غالي|غالية|قلبي|برنس|باشا|أستاذ|أستاذة|فندم)(?![\u0621-\u064A\u0671-\u06D3\u06FA-\u06FF])/g;

const MARKER = "\u0000";

export function stripGenericAddress(
  text: string,
  addressName?: string | null,
): string {
  let out = String(text ?? "");
  if (!out) return "";
  const name = (addressName ?? "").trim() || null;
  out = out.replace(GENERIC_ADDRESS_RE, name ? `يا ${name}` : MARKER);
  if (!name) {
    // Drop the marker plus adjacent separators; a vocative at a line
    // start must not leave a leading "، " behind.
    out = out.replace(/[ \t]*\u0000[ \t]*/g, " ");
    out = out.replace(/(^|\n)[ \t]*[،,][ \t]*/g, "$1");
  }
  return out;
}

// ── P-H6 backstop: suppress the name-ask when a name is known ────────

const NAME_ASK_RE =
  /[^.!?\n]*(?:عايز أعرف اسمك|عايز اعرف اسمك|مش معرف إن كان في اسم محفوظ ليك|ممكن أعرف اسمك)[^.!?\n]*[.!؟?]?/g;

export function stripNameAsk(
  text: string,
  addressName?: string | null,
): string {
  let out = String(text ?? "");
  const name = (addressName ?? "").trim() || null;
  if (!name || !out) return out;
  out = out.replace(NAME_ASK_RE, "");
  return out;
}

// ── Combined ─────────────────────────────────────────────────────────

export function sanitizeAssistantOutput(
  text: string,
  opts?: SanitizeOpts,
): string {
  let out = String(text ?? "");
  if (!out) return "";
  const addressName = (opts?.addressName ?? "").trim() || null;
  out = stripReasoning(out);
  out = stripGenericAddress(out, addressName);
  out = stripNameAsk(out, addressName);
  // Minimal tidy: collapse blank-line runs, fix spacing before
  // punctuation left behind by a removal, trim. Indentation inside
  // code blocks is preserved (no global space collapsing, no per-line
  // trim).
  out = out
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]+([،,.!؟?])/g, "$1")
    .replace(/([،,])[ \t]*([،,])/g, "$1")
    .trim();
  out = out
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/, ""))
    .join("\n")
    .trim();
  return out;
}
