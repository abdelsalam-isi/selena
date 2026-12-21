// ═══════════════════════════════════════════════════════════════════
// P0-GATE PHASE 2B — MCP routing guard (pure functions, no DB, no Hermes,
// no network). Companion test file: mcp-routing-guard.test.ts (bun test).
//
// PROBLEM (proven live on the P0-gate test copy, 2026-11-01):
//   Work-mode turns that NAME an MCP server (the Quick Action chip prompts)
//   do not reach that server's tools. Observed live:
//     • pubmed: searches ran but no mcp__pubmed__* tool was ever called;
//       the agent substituted web extraction and presented it as PubMed.
//     • weather: no tool_search at all; terminal wttr.in curl, then the
//       result was falsely attributed to "MCP weather".
//     • yahoo-finance / context7: searches ran, no call, web substitute.
//     • mcpcalc: denial + hand computation 700,089 (correct 699,767) in
//       the continuation run; correct 699,767 via local code execution
//       (still no calc tool) in this run.
//   PRIMARY root cause (proven by the direct tool_search probe in
//   diagnosis.md §9): MCP tools are ABSENT from Selena sessions'
//   tool_search catalog entirely (156 plugin tools, 0 MCP sources, 5/5
//   queries empty) — a Hermes session-surface / MCP-registration
//   defect, not fleet absence (catalog/config say enabled) and not
//   Selena allowlisting (none exists on the chat path). THIS MODULE
//   CANNOT CONJURE ABSENT TOOLS: until the Hermes surface is fixed,
//   its retry will also search empty. What it DOES fix, now and after
//   the surface fix: silent substitution, false attribution, and
//   hand-number presentation (forces evidence-quoting + honest denial),
//   plus it makes chip flows work automatically once tools are present.
//   Selena sends the agent NO tool routing instruction today: the only
//   server name in the turn is inside the user's own text, and the
//   routing contract MUST ride the submitted user text (composedText),
//   never session_context — session_context is the accepted
//   PER-SESSION channel (persona/memory/summary), while the routing
//   contract is a PER-TURN instruction that must not leak into later
//   turns. (Historical note: the pre-switch system_prompt channel was
//   gateway-rejected, extra=forbid.) See diagnosis.md for the full
//   per-failure chains.
//
// WHAT THIS MODULE DOES (and does not do):
//   • Detects a NAMED MCP server in work-mode user text (chip phrasing).
//   • Builds a short routing contract to PREPEND to the submitted text.
//   • Detects arithmetic requests naming mcpcalc.
//   • Decides, from persisted tool events, whether the required tool ran.
//   • Detects final texts that claim a named server is absent/unavailable
//     (the phrasings the existing gap-recovery regex MISSES: "مفيش سيرفر",
//     "مش مفعّل", "مقدرش أستخدم", "not connected/enabled").
//   • Builds a targeted routing-retry continuation (tool_search →
//     tool_describe → tool_call, quoting search results) for the
//     hermes-agent final-text hook.
//   It does NOT call tools, does NOT change role filtering, does NOT
//   weaken any allowlist, and does NOT invent tool results. If the retry
//   also fails, the turn must be delivered as an honest failure, never
//   as a hand-computed or misattributed success.
// ═══════════════════════════════════════════════════════════════════

/** Servers named by the Quick Action chips (quick-actions.tsx). The
 *  contract below is built for any of these when the user text names one.
 *  Unknown quoted server names still get the generic (prefix-less) form. */
export const MCP_CHIP_SERVERS: readonly string[] = [
  "exa",
  "duckduckgo",
  "wikipedia",
  "weather",
  "can-i-use",
  "arxiv",
  "pubmed",
  "deepwiki",
  "context7",
  "yahoo-finance",
  "coinpaprika",
  "finance-agg",
  "mcpcalc",
  "html2img",
];

/** Hermes-side registered name prefix for a server's tools
 *  (tools/mcp_tool_schema.py: MCP_TOOL_NAME_PREFIX = "mcp__", form
 *  mcp__<server>__<tool>). The contract tells the agent this exact form
 *  because bare names ("calculate", "get_stock_quote") are NOT callable
 *  through the bridge — only the prefixed names are. */
export function mcpToolPrefix(server: string): string {
  return `mcp__${server}__`;
}

/**
 * Detect MCP servers NAMED in user text. Matches the chip phrasing only:
 *   «سيرفر MCP «name»» / «استخدم سيرفر MCP «name»» / MCP server "name"
 * A bare word like "weather" in ordinary prose does NOT match — the
 * contract must not fire on every message that happens to mention rain.
 * Returns names in order of first appearance, deduplicated, lowercased.
 */
export function detectNamedMcpServers(userText: string): string[] {
  const text = String(userText ?? "");
  const found: string[] = [];
  const push = (name: string) => {
    const n = name.trim().toLowerCase();
    if (n && !found.includes(n)) found.push(n);
  };
  // Arabic chip phrasing: سيرفر MCP «name» (with or without استخدم prefix)
  const arRe = /سيرفر\s+(?:MCP\s+)?«([^»]{1,60})»/g;
  let m: RegExpExecArray | null;
  while ((m = arRe.exec(text)) !== null) push(m[1]);
  // English phrasing: MCP server "name" / MCP server 'name'
  const enRe = /MCP\s+server\s+["'«]([^"'»]{1,60})["'»]/gi;
  while ((m = enRe.exec(text)) !== null) push(m[1]);
  return found;
}

/** Action keywords per server, used as tool_search queries in the contract
 *  and the retry continuation. These are the verbs the server's tools
 *  actually implement (catalog tool names), not marketing words. */
export const MCP_SERVER_SEARCH_QUERIES: Record<string, string[]> = {
  pubmed: ["pubmed search articles", "pubmed fetch articles"],
  weather: ["weather current conditions", "weather forecast"],
  "yahoo-finance": ["yahoo finance stock quote"],
  mcpcalc: ["mcpcalc calculate"],
  context7: ["context7 resolve library docs"],
  exa: ["exa web search"],
  duckduckgo: ["duckduckgo web search"],
  wikipedia: ["wikipedia search"],
  "can-i-use": ["can-i-use feature support"],
  deepwiki: ["deepwiki ask question"],
  coinpaprika: ["coinpaprika price"],
  html2img: ["html2img generate image html"],
};

/**
 * Build the routing contract to PREPEND to the submitted turn text
 * (composedText in hermes-agent.ts), work mode only, only when at least
 * one server was detected. Returns null when nothing was detected.
 *
 * Design constraints (each line answers one observed failure):
 *  1. "This IS a work turn with tools" — answers the weather turn's
 *     "in fast mode" confabulation (no per-turn mode instruction
 *     reaches the agent except inside the submitted text itself).
 *  2. tool_search FIRST, before any terminal/web shortcut — answers
 *     weather (no search) and pubmed (search but no call).
 *  3. Exact prefixed names — answers bare-name describe/call misses.
 *  4. Never declare absent without quoting a tool_search result —
 *     answers all five denials (denial without evidence).
 *  5. No silent substitution + no misattribution — answers pubmed
 *     (web extraction presented as PubMed) and weather (wttr.in
 *     presented as MCP weather). A substitute is allowed ONLY with
 *     explicit disclosure that it is NOT the named server.
 *  6. Arithmetic rule for mcpcalc — the final number MUST come from
 *     the calc tool's result; hand computation is forbidden as an
 *     answer (it produced 700,089 vs correct 699,767).
 */
export function buildMcpRoutingContract(servers: string[]): string | null {
  if (!servers.length) return null;
  const lines: string[] = [];
  lines.push(
    "[Selena routing — work turn with tools available. This is NOT a fast-mode turn: tool_search, tool_describe and tool_call are available in this session.]",
  );
  for (const server of servers) {
    const queries = MCP_SERVER_SEARCH_QUERIES[server] ?? [`${server} tools`];
    lines.push(
      `The user named MCP server "${server}". Before any other tool, terminal command, or web search, call tool_search with queries ${JSON.stringify(queries)}. ` +
        `Its tools are named ${mcpToolPrefix(server)}<tool> — call them ONLY by those exact prefixed names, via tool_describe for the schema first and then tool_call. ` +
        `Never declare "${server}" missing, disabled, unconnected, or unavailable unless you quote the tool_search result that shows no ${mcpToolPrefix(server)} match. ` +
        `If you answer from any other source, say explicitly that the result did NOT come from "${server}" — never present another source's result as "${server}" output.`,
    );
  }
  if (servers.includes("mcpcalc")) {
    lines.push(
      "Arithmetic rule for mcpcalc: the final number MUST be the calc tool's own result (mcp__mcpcalc__calculate via tool_call). Never answer arithmetic from your own computation — a hand-computed number is not an acceptable answer even if it looks plausible.",
    );
  }
  return lines.join("\n");
}

/** Minimal tool-event shape (subset of HermesToolEventRecord) used by the
 *  predicates below, so tests need no Hermes types. */
export interface RoutingToolEvent {
  tool: string;
  detail?: string | null;
}

/**
 * Did the turn invoke ANY tool of the named server? Accepts both shapes
 * the gateway can surface: the unwrapped prefixed name
 * (mcp__<server>__<tool>) and a tool_call bridge event whose args mention
 * the prefixed name. A bare unprefixed tool name (e.g. "calculate") does
 * NOT count — it is not callable through the bridge.
 */
export function hasServerToolEvent(events: readonly RoutingToolEvent[], server: string): boolean {
  const prefix = mcpToolPrefix(server);
  return events.some((e) => {
    const name = String(e.tool ?? "");
    if (name.startsWith(prefix)) return true;
    if (name === "tool_call" && String(e.detail ?? "").includes(prefix)) return true;
    return false;
  });
}

/** Did the turn invoke the mcpcalc calculate tool specifically? */
export function hasCalcToolEvent(events: readonly RoutingToolEvent[]): boolean {
  return events.some((e) => {
    const name = String(e.tool ?? "");
    if (name === "mcp__mcpcalc__calculate") return true;
    if (name === "tool_call" && String(e.detail ?? "").includes("mcp__mcpcalc__calculate")) return true;
    return false;
  });
}

/**
 * Does the user text ask for arithmetic AND name mcpcalc? The arithmetic
 * guard fires only on this conjunction — ordinary math chat without a
 * named calc server is untouched (no behavior change for other turns).
 * Accepts Arabic-Indic digits and × ÷ operators as well as ASCII.
 */
export function detectMcpcalcArithmeticRequest(userText: string): boolean {
  const servers = detectNamedMcpServers(userText);
  if (!servers.includes("mcpcalc")) return false;
  const text = String(userText ?? "");
  // A digit … operator … digit pattern (×, x, *, +, -, /, ÷, or Arabic words
  // are not required: chip prompts carry the expression itself).
  return /[0-9٠-٩][\s0-9٠-٩.,]*[×x*+\-/÷][\s0-9٠-٩.,]+/.test(text);
}

/**
 * Final-text claims that a NAMED server is absent/unavailable. This is
 * deliberately broader than the gap-recovery regex (hermes-gap-recovery.ts
 * CAPABILITY_ABSENCE_RE), which misses every one of these observed
 * phrasings: "مفيش سيرفر MCP اسمه X", "سيرفر X مش مفعّل", "مقدرش أستخدم
 * الـ MCP servers", "no MCP server named X", "X is not connected/enabled".
 * Returns the first named server the text claims is absent, or null.
 */
export function finalTextClaimsServerAbsence(
  finalText: string,
  servers: readonly string[],
): string | null {
  const text = String(finalText ?? "");
  for (const server of servers) {
    const esc = server.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const patterns = [
      // Arabic: مفيش سيرفر (MCP) (اسمه) X / سيرفر X مش مفعّل/موجود/متصل
      new RegExp(`مفيش\\s+(?:سيرفر\\s+)?(?:MCP\\s+)?(?:اسمه\\s+|باسم\\s+)?[«"\`']?${esc}[»"'\`']?`, "i"),
      new RegExp(`(?:سيرفر\\s+)?[«"\`']?${esc}[»"'\`']?\\s+مش\\s+(?:مفعّل|مفعلة|موجود|متصل|متصلة|متاح|متاحة|شغال)`, "i"),
      new RegExp(`(?:سيرفر\\s+)?[«"\`']?${esc}[»"'\`']?\\s+(?:غير\\s+مفعّل|غير\\s+موجود|غير\\s+متصل|غير\\s+متاح)`, "i"),
      // English: no MCP server named X / X is not connected|enabled|available
      new RegExp(`no\\s+(?:MCP\\s+)?server\\s+(?:named\\s+)?[«"\`']?${esc}[»"'\`']?`, "i"),
      new RegExp(`[«"\`']?${esc}[»"'\`']?\\s+is\\s+not\\s+(?:connected|enabled|available|active)`, "i"),
    ];
    if (patterns.some((re) => re.test(text))) return server;
  }
  // Generic (server-agnostic) absence claims about MCP servers as a class —
  // attributed to the first detected server when exactly one was named.
  if (
    servers.length === 1 &&
    /(?:مقدرش|مش\s+قادر|لا\s+أستطيع)\s+(?:أستخدم|استخدام)\s+(?:الـ\s+)?MCP/i.test(text)
  ) {
    return servers[0];
  }
  return null;
}

/**
 * FIXDEPLOY-S (2026-11-01) — explicit success attribution to a NAMED
 * server in final text. Deliberately narrow: only phrasings that present
 * content AS that server's output count ("according to MCP weather …",
 * "MCP weather … result/returned/shows", a literal mcp__<server>__ tool
 * name, Arabic "حسب/من سيرفر <server>" / "سيرفر <server> رجّع/أظهر").
 * A bare mention of a server name, or a claim that data came from "the
 * web"/"search" in general, does NOT match. The hermes-agent hook fires
 * on this ONLY when hasServerToolEvent(server) is false — i.e. the turn
 * produced no tool event for that server at all — so a legitimate turn
 * that really called the server is never retried by this check.
 * Returns the first named server the text attributes success to, or null.
 */
export function finalTextClaimsServerSuccess(
  finalText: string,
  servers: readonly string[],
): string | null {
  const text = String(finalText ?? "");
  for (const server of servers) {
    const esc = server.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const patterns = [
      // "according to MCP X" + a data signal nearby (number/degree/weather
      // word/result) — a bare docs mention ("according to MCP weather
      // docs, use …") is NOT an attribution of data and must not match.
      new RegExp(`according\\s+to\\s+MCP\\s+${esc}\\b[^.\\n]{0,100}\\b(°|degrees?|sunny|cloudy|rainy?|forecast|result|price|\\d)`, "i"),
      new RegExp(`MCP\\s+${esc}\\b[^.\\n]{0,80}\\b(result|returned|reports?|shows?|showed|says|said|gave|live)\\b`, "i"),
      new RegExp(`mcp__${esc}__\\w+`, "i"),
      new RegExp(`(?:حسب|من)\\s+سيرفر\\s+${esc}\\b`, "i"),
      new RegExp(`سيرفر\\s+${esc}\\b[^.\\n]{0,40}(?:رجّع|أظهر|قال|النتيجة|بيقول)`, "i"),
    ];
    if (patterns.some((re) => re.test(text))) return server;
  }
  return null;
}

/**
 * FIXDEPLOY-S (2026-11-01) — retry continuation for the success-claim
 * case: the previous answer presented data as MCP server X's output
 * without any X tool event. Unlike the absence continuation, this one
 * does NOT say the server is unavailable — it forces the agent to call
 * the server and report ONLY the tool result, or say honestly that it
 * cannot. Same one-retry, same-session mechanism as the absence retry.
 */
export function buildMcpRoutingSuccessRetryContinuation(server: string, userRequest: string): string {
  const queries = MCP_SERVER_SEARCH_QUERIES[server] ?? [`${server} tools`];
  return (
    `[Selena routing retry — the previous answer presented data as MCP server "${server}" output, but no ${mcpToolPrefix(server)} tool event exists for this turn, so that attribution is unverified. ` +
    `Call tool_search now with queries ${JSON.stringify(queries)} and quote the matches verbatim. ` +
    `If a ${mcpToolPrefix(server)} tool matches, describe its schema and call it via tool_call to fulfil the original request below, then report ONLY the tool result — do not present any number, forecast, or fact as "${server}" output unless it came from that tool call. ` +
    `If no ${mcpToolPrefix(server)} tool matches, say so explicitly and quote the tool_search output as the evidence.] ` +
    `Original request: ${userRequest.slice(0, 1000)}`
  );
}

/**
 * Targeted routing-retry continuation for the hermes-agent final-text
 * hook (submitted via submitTurn(false, continuation) on the SAME Hermes
 * session, exactly like the existing gap-recovery continuation). It does
 * not assert the server exists — it forces the agent to SHOW its search
 * evidence, so a genuinely absent server still ends in an honest denial
 * (with quoted search output) instead of a bare claim.
 */
export function buildMcpRoutingRetryContinuation(server: string, userRequest: string): string {
  const queries = MCP_SERVER_SEARCH_QUERIES[server] ?? [`${server} tools`];
  const arithmeticNote =
    server === "mcpcalc"
      ? " For arithmetic: describe mcp__mcpcalc__calculate, call it with the exact expression, and report ONLY the tool's returned number — do not compute it yourself."
      : "";
  return (
    `[Selena routing retry — the previous answer claimed MCP server "${server}" is unavailable without showing tool_search evidence. ` +
    `Call tool_search now with queries ${JSON.stringify(queries)} and quote the matches verbatim. ` +
    `If a ${mcpToolPrefix(server)} tool matches, describe its schema and call it via tool_call to fulfil the original request below, then report the tool result. ` +
    `If no ${mcpToolPrefix(server)} tool matches, say so explicitly and quote the tool_search output as the evidence.${arithmeticNote}] ` +
    `Original request: ${userRequest.slice(0, 1000)}`
  );
}

/**
 * Post-turn arithmetic verdict for an mcpcalc turn. ok=true ONLY when the
 * calc tool ran. ok=false with reason "no-calc-tool-call" is the trigger
 * for the routing retry (and, if the retry also fails, for delivering an
 * honest "not verified by the calc tool" outcome — never a bare number).
 */
export function verifyMcpcalcTurn(args: {
  userText: string;
  toolEvents: readonly RoutingToolEvent[];
  finalText: string;
}): { ok: boolean; reason: string } {
  if (!detectMcpcalcArithmeticRequest(args.userText)) {
    return { ok: true, reason: "not-an-mcpcalc-arithmetic-turn" };
  }
  if (hasCalcToolEvent(args.toolEvents)) {
    return { ok: true, reason: "calc-tool-called" };
  }
  return { ok: false, reason: "no-calc-tool-call" };
}
