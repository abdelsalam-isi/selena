// Phase 1 eligibility unit test (compiled with the repo's own tsc, run in node).
// Covers every MAP §3b rule. Run: see IMPLEMENT.md §proof.
import { isPhase1Eligible, PHASE1_MAX_CHARS } from "./phase1-eligibility";

let passed = 0;
let failed = 0;
function check(name: string, got: { eligible: boolean; reason: string }, wantEligible: boolean, wantReason?: string) {
  const ok =
    got.eligible === wantEligible && (wantReason === undefined || got.reason === wantReason);
  if (ok) {
    passed++;
    console.log(`[PASS] ${name} -> ${got.reason}`);
  } else {
    failed++;
    console.log(`[FAIL] ${name} -> got eligible=${got.eligible} reason=${got.reason}, want eligible=${wantEligible} reason=${wantReason}`);
  }
}

const base = {
  text: "ما هي عاصمة فرنسا؟",
  mode: "chat" as const,
  thinking: "none",
  attachmentCount: 0,
  fileIdCount: 0,
  hasImage: false,
  replyToMessageId: null,
  hasDependency: false,
  botPersona: null,
};

check("plain chat", isPhase1Eligible(base), true, "plain-chat");
check("long plain (500 chars, no tool words)", isPhase1Eligible({ ...base, text: "سؤال طويل. ".repeat(50) }), true, "plain-chat");
check("exactly 4000 chars", isPhase1Eligible({ ...base, text: "س".repeat(PHASE1_MAX_CHARS) }), true, "plain-chat");
check("4001 chars", isPhase1Eligible({ ...base, text: "س".repeat(PHASE1_MAX_CHARS + 1) }), false, "too-long");
check("work mode", isPhase1Eligible({ ...base, mode: "work" }), false, "mode-work-never-fast");
check("fast mode", isPhase1Eligible({ ...base, mode: "fast" }), false, "mode-fast-never-fast");
check("thinking low", isPhase1Eligible({ ...base, thinking: "low" }), false, "thinking-not-none");
check("attachment", isPhase1Eligible({ ...base, attachmentCount: 1 }), false, "has-attachments");
check("library file", isPhase1Eligible({ ...base, fileIdCount: 1 }), false, "has-library-files");
check("image", isPhase1Eligible({ ...base, hasImage: true }), false, "has-image");
check("reply-to", isPhase1Eligible({ ...base, replyToMessageId: "msg-123" }), false, "reply-to");
check("depends on prior turn", isPhase1Eligible({ ...base, hasDependency: true }), false, "depends-on-prior-turn");
check("bot persona", isPhase1Eligible({ ...base, botPersona: "my-bot" }), false, "bot-persona");
check("slash command", isPhase1Eligible({ ...base, text: "/help" }), false, "slash-command");
check("tool intent (arabic ابحث)", isPhase1Eligible({ ...base, text: "ابحث عن فوائد النعناع ولخصها" }), false, "tool-intent");
check("tool intent (english search)", isPhase1Eligible({ ...base, text: "search for cheap flights" }), false, "tool-intent");
check("tool intent (لخص)", isPhase1Eligible({ ...base, text: "لخص المقال ده" }), false, "tool-intent");
check("empty text", isPhase1Eligible({ ...base, text: "   " }), false, "empty");
check("pronoun follow-up is NOT tool intent (dependency decides, not this fn)",
  isPhase1Eligible({ ...base, text: "والتاني؟" }), true, "plain-chat");

console.log(`\n${passed}/${passed + failed} eligibility checks passed`);
process.exit(failed === 0 ? 0 : 1);
