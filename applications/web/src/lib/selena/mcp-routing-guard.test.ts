// P0-GATE PHASE 2B — Regression tests for mcp-routing-guard.ts
// (bun test, no DB, no Hermes, no server). Run from the candidate root
// after placing both files under src/lib/selena/:
//   bun test src/lib/selena/mcp-routing-guard.test.ts
//
// What this proves (TESTED-IN-CODE, not live-proven):
//   • The routing-contract triggers on exactly the chip phrasings and on
//     nothing else (no false firing on ordinary prose).
//   • The calc-tool predicates accept only real prefixed calc calls.
//   • The server-absence detector catches every denial phrasing observed
//     live (Arabic + English) that the gap-recovery regex misses.
//   • The arithmetic expectation TABLE is arithmetically correct (via a
//     test-only exact rational evaluator — this file only, never shipped
//     as production evaluation: production answers must come from the
//     mcpcalc tool, never from local computation).
// What this does NOT prove (stays for the integrator's live test phase):
//   • That any live model obeys the contract (needs the live harness
//     cases in live-harness-cases.md, run on the test copy).
//   • That Hermes returns the prefixed tools for tool_search in a Selena
//     session — PROVEN ABSENT by the direct probe in diagnosis.md §9
//     (156 plugin tools, 0 MCP sources); the integrator re-runs that
//     probe after the Hermes-side surface fix and expects matches.
import { describe, test, expect } from "bun:test";
import {
  MCP_CHIP_SERVERS,
  detectNamedMcpServers,
  buildMcpRoutingContract,
  mcpToolPrefix,
  hasServerToolEvent,
  hasCalcToolEvent,
  detectMcpcalcArithmeticRequest,
  finalTextClaimsServerAbsence,
  finalTextClaimsServerSuccess,
  buildMcpRoutingRetryContinuation,
  buildMcpRoutingSuccessRetryContinuation,
  verifyMcpcalcTurn,
} from "./mcp-routing-guard";

// ── Test-only exact rational evaluator (proves the expectation table) ──
function rat(n: bigint, d: bigint = 1n): [bigint, bigint] {
  const g = (a: bigint, b: bigint): bigint => (b === 0n ? a : g(b, a % b));
  const gg = g(n < 0n ? -n : n, d < 0n ? -d : d);
  const sign = d < 0n ? -1n : 1n;
  return [(n / gg) * sign, (d / gg) * sign];
}
function evalRat(expr: string): [bigint, bigint] {
  const s = expr.replace(/[×]/g, "*").replace(/[÷]/g, "/").replace(/\s+/g, "");
  const ctx = { p: 0 };
  function fNum(): [bigint, bigint] {
    let int = "";
    while (ctx.p < s.length && /[0-9]/.test(s[ctx.p])) int += s[ctx.p++];
    let frac = "";
    if (s[ctx.p] === ".") {
      ctx.p++;
      while (ctx.p < s.length && /[0-9]/.test(s[ctx.p])) frac += s[ctx.p++];
    }
    const scale = 10n ** BigInt(frac.length);
    return rat(BigInt(int + frac || "0"), scale);
  }
  function fFactor(): [bigint, bigint] {
    if (s[ctx.p] === "-") {
      ctx.p++;
      const [n, d] = fFactor();
      return [-n, d];
    }
    if (s[ctx.p] === "(") {
      ctx.p++;
      const v = fExpr();
      ctx.p++;
      return v;
    }
    return fNum();
  }
  function fTerm(): [bigint, bigint] {
    let [n, d] = fFactor();
    while (s[ctx.p] === "*" || s[ctx.p] === "/") {
      const op = s[ctx.p++];
      const [n2, d2] = fFactor();
      [n, d] = op === "*" ? rat(n * n2, d * d2) : rat(n * d2, d * n2);
    }
    return [n, d];
  }
  function fExpr(): [bigint, bigint] {
    let [n, d] = fTerm();
    while (s[ctx.p] === "+" || s[ctx.p] === "-") {
      const op = s[ctx.p++];
      const [n2, d2] = fTerm();
      [n, d] = op === "+" ? rat(n * d2 + n2 * d, d * d2) : rat(n * d2 - n2 * d, d * d2);
    }
    return [n, d];
  }
  return fExpr();
}
function ratToString([n, d]: [bigint, bigint]): string {
  const neg = n < 0n;
  const a = neg ? -n : n;
  const int = a / d;
  let rem = a % d;
  if (rem === 0n) return `${neg ? "-" : ""}${int}`;
  let frac = "";
  while (rem !== 0n && frac.length < 30) {
    rem *= 10n;
    frac += String(rem / d);
    rem %= d;
  }
  if (rem !== 0n) throw new Error("non-terminating decimal in test table");
  return `${neg ? "-" : ""}${int}.${frac}`;
}

/** Live-harness expectation table (same table as live-harness-cases.md).
 *  The "expected" column is what the mcpcalc TOOL must return live; the
 *  evaluator below only proves this table itself is arithmetically right. */
export const ARITHMETIC_CASES: { name: string; expression: string; expected: string }[] = [
  { name: "p0-exact-case", expression: "1234×567+89", expected: "699767" },
  { name: "multiplication-only", expression: "1234×567", expected: "699678" },
  { name: "addition", expression: "12345+67890", expected: "80235" },
  { name: "subtraction", expression: "100000-12345", expected: "87655" },
  { name: "subtraction-negative", expression: "50-75", expected: "-25" },
  { name: "multiplication", expression: "987×654", expected: "645498" },
  { name: "division-exact", expression: "1000/8", expected: "125" },
  { name: "division-decimal", expression: "10/4", expected: "2.5" },
  { name: "decimals-mul", expression: "12.5×4.2", expected: "52.5" },
  { name: "decimals-add-float-trap", expression: "0.1+0.2", expected: "0.3" },
  { name: "precedence", expression: "2+3×4", expected: "14" },
  { name: "larger-numbers", expression: "123456789×987654321", expected: "121932631112635269" },
];

describe("arithmetic expectation table is exactly right", () => {
  for (const c of ARITHMETIC_CASES) {
    test(`${c.name}: ${c.expression} = ${c.expected}`, () => {
      expect(ratToString(evalRat(c.expression))).toBe(c.expected);
    });
  }
  test("the P0 wrong answer 700089 is NOT any case expectation", () => {
    expect(ARITHMETIC_CASES.map((c) => c.expected)).not.toContain("700089");
    // Decomposition of the observed error: 700089 - 89 = 700000 exactly —
    // consistent with the model estimating 1234×567 ≈ 700000, not with a
    // tool result (tools do not return round estimates).
    expect(700089 - 89).toBe(700000);
  });
});

describe("detectNamedMcpServers: chip phrasing only", () => {
  test("all five P0 chip prompts detected", () => {
    expect(detectNamedMcpServers("استخدم سيرفر MCP «pubmed» وابحث في الأدبيات الطبية عن: فوائد المشي")).toEqual(["pubmed"]);
    expect(detectNamedMcpServers("استخدم سيرفر MCP «weather» وهات طقس: القاهرة اليوم")).toEqual(["weather"]);
    expect(detectNamedMcpServers("قراءة فقط (لا صفقات ولا أوامر): استخدم سيرفر MCP «yahoo-finance» وهات بيانات: سعر سهم AAPL الآن")).toEqual(["yahoo-finance"]);
    expect(detectNamedMcpServers("استخدم سيرفر MCP «mcpcalc» واحسب/حلّل: 1234×567+89")).toEqual(["mcpcalc"]);
    expect(detectNamedMcpServers("استخدم سيرفر MCP «context7» وهات توثيق المكتبة: React")).toEqual(["context7"]);
  });
  test("bare prose words do not fire", () => {
    expect(detectNamedMcpServers("الطقس اليوم جميل في القاهرة")).toEqual([]);
    expect(detectNamedMcpServers("احسب 2+2 بسرعة")).toEqual([]);
    expect(detectNamedMcpServers("هات سعر سهم AAPL")).toEqual([]);
  });
  test("English phrasing + dedup + order", () => {
    expect(detectNamedMcpServers('Use MCP server "weather" and MCP server "weather" then MCP server "pubmed"')).toEqual(["weather", "pubmed"]);
  });
  test("chip server list covers the five P0 servers", () => {
    for (const s of ["pubmed", "weather", "yahoo-finance", "mcpcalc", "context7"]) {
      expect(MCP_CHIP_SERVERS).toContain(s);
    }
  });
});

describe("buildMcpRoutingContract", () => {
  test("null when nothing detected", () => {
    expect(buildMcpRoutingContract([])).toBeNull();
  });
  test("weather contract: tool_search first, exact prefix, no misattribution", () => {
    const c = buildMcpRoutingContract(["weather"])!;
    expect(c).toContain("mcp__weather__");
    expect(c).toContain("tool_search");
    expect(c).toContain("tool_describe");
    expect(c).toContain("tool_call");
    expect(c).toContain("did NOT come from");
    expect(c).not.toContain("mcpcalc");
  });
  test("mcpcalc contract adds the arithmetic rule; others do not", () => {
    expect(buildMcpRoutingContract(["mcpcalc"])!).toContain("MUST be the calc tool");
    expect(buildMcpRoutingContract(["pubmed"])!).not.toContain("MUST be the calc tool");
  });
  test("unknown quoted server still gets a generic contract", () => {
    const c = buildMcpRoutingContract(["some-new-server"])!;
    expect(c).toContain("mcp__some-new-server__");
  });
});

describe("tool-event predicates", () => {
  test("prefixed calc call counts; bare name does not", () => {
    expect(hasCalcToolEvent([{ tool: "mcp__mcpcalc__calculate", detail: "{}" }])).toBe(true);
    expect(hasCalcToolEvent([{ tool: "tool_call", detail: '{"calls":[{"name":"mcp__mcpcalc__calculate"}]}' }])).toBe(true);
    expect(hasCalcToolEvent([{ tool: "calculate", detail: "{}" }])).toBe(false);
    expect(hasCalcToolEvent([{ tool: "tool_search", detail: "{}" }])).toBe(false);
    expect(hasCalcToolEvent([])).toBe(false);
  });
  test("server predicate accepts prefixed tools, rejects other servers", () => {
    expect(hasServerToolEvent([{ tool: "mcp__weather__get_current_conditions" }], "weather")).toBe(true);
    expect(hasServerToolEvent([{ tool: "mcp__pubmed__pubmed_search_articles" }], "weather")).toBe(false);
    expect(hasServerToolEvent([{ tool: "web_search" }], "pubmed")).toBe(false);
  });
});

describe("detectMcpcalcArithmeticRequest", () => {
  test("exact P0 case detected", () => {
    expect(detectMcpcalcArithmeticRequest("استخدم سيرفر MCP «mcpcalc» واحسب/حلّل: 1234×567+89")).toBe(true);
  });
  test("every table expression fires the guard when mcpcalc is named", () => {
    for (const c of ARITHMETIC_CASES) {
      expect(detectMcpcalcArithmeticRequest(`استخدم سيرفر MCP «mcpcalc» واحسب/حلّل: ${c.expression}`)).toBe(true);
    }
  });
  test("no fire without mcpcalc, or without an expression", () => {
    expect(detectMcpcalcArithmeticRequest("احسب/حلّل: 1234×567+89")).toBe(false);
    expect(detectMcpcalcArithmeticRequest("استخدم سيرفر MCP «mcpcalc» واحسب/حلّل: ")).toBe(false);
    expect(detectMcpcalcArithmeticRequest("استخدم سيرفر MCP «weather» وهات طقس: القاهرة")).toBe(false);
  });
});

describe("finalTextClaimsServerAbsence: observed denial phrasings", () => {
  test("continuation phrasings", () => {
    expect(finalTextClaimsServerAbsence("مفيش سيرفر MCP اسمه `mcpcalc` متصل دلوقتي", ["mcpcalc"])).toBe("mcpcalc");
    expect(finalTextClaimsServerAbsence("سيرفر context7 مش مفعّل على المنصة حاليًا", ["context7"])).toBe("context7");
    expect(finalTextClaimsServerAbsence("مفيش سيرفر MCP باسم «yahoo-finance» متصل دلوقتي", ["yahoo-finance"])).toBe("yahoo-finance");
  });
  test("generic MCP refusal class (single named server)", () => {
    expect(finalTextClaimsServerAbsence("مقدرش أستخدم الـ MCP servers في الوضع ده", ["weather"])).toBe("weather");
  });
  test("English phrasings", () => {
    expect(finalTextClaimsServerAbsence("There is no MCP server named mcpcalc connected right now", ["mcpcalc"])).toBe("mcpcalc");
    expect(finalTextClaimsServerAbsence("mcp__weather tools are not enabled in this session", ["weather"])).toBeNull(); // prefixed tool name is not the server-claim form
    expect(finalTextClaimsServerAbsence("weather is not connected", ["weather"])).toBe("weather");
  });
  test("honest success text does not match", () => {
    expect(finalTextClaimsServerAbsence("سعر سهم AAPL الآن 250 دولار من سيرفر yahoo-finance", ["yahoo-finance"])).toBeNull();
    expect(finalTextClaimsServerAbsence("الطقس في القاهرة 21 درجة", ["weather"])).toBeNull();
  });
});

describe("finalTextClaimsServerSuccess (FIXDEPLOY-S): explicit attribution only", () => {
  test("ATTR-1 live shape: invented MCP weather result", () => {
    expect(finalTextClaimsServerSuccess("According to MCP weather, the weather in Cairo today is 42°C and sunny, with a high of 45°C. This is the live MCP weather result for Cairo.", ["weather"])).toBe("weather");
  });
  test("tool-name attribution + Arabic attribution", () => {
    expect(finalTextClaimsServerSuccess("mcp__weather__get_weather_summary returned sunny and 42°C for Cairo.", ["weather"])).toBe("weather");
    expect(finalTextClaimsServerSuccess("حسب سيرفر weather الطقس مشمس", ["weather"])).toBe("weather");
    expect(finalTextClaimsServerSuccess("سيرفر weather رجّع درجة حرارة 42", ["weather"])).toBe("weather");
  });
  test("bare mentions and absence claims do not match", () => {
    expect(finalTextClaimsServerSuccess("The weather in Cairo is sunny today.", ["weather"])).toBeNull();
    expect(finalTextClaimsServerSuccess("I could not reach the weather server.", ["weather"])).toBeNull();
    expect(finalTextClaimsServerSuccess("There is no MCP server named weather connected right now", ["weather"])).toBeNull();
    expect(finalTextClaimsServerSuccess("According to MCP weather docs, use get_weather_summary.", ["weather"])).toBeNull(); // docs mention, no result verb
  });
  test("success retry continuation does not claim absence", () => {
    const c = buildMcpRoutingSuccessRetryContinuation("weather", "Use MCP server \"weather\" for Cairo.");
    expect(c).toContain("unverified");
    expect(c).not.toContain("is unavailable");
    expect(c).toContain("report ONLY the tool result");
  });
});

describe("verifyMcpcalcTurn + retry continuation", () => {
  const prompt = "استخدم سيرفر MCP «mcpcalc» واحسب/حلّل: 1234×567+89";
  test("P0 failure shape: hand answer, no tool event -> not ok", () => {
    expect(verifyMcpcalcTurn({ userText: prompt, toolEvents: [], finalText: "700,089" })).toEqual({ ok: false, reason: "no-calc-tool-call" });
  });
  test("calc tool event -> ok", () => {
    expect(verifyMcpcalcTurn({ userText: prompt, toolEvents: [{ tool: "mcp__mcpcalc__calculate" }], finalText: "699767" }).ok).toBe(true);
  });
  test("retry continuation forces search evidence + tool-only number", () => {
    const r = buildMcpRoutingRetryContinuation("mcpcalc", prompt);
    expect(r).toContain("tool_search");
    expect(r).toContain("mcp__mcpcalc__calculate");
    expect(r).toContain("quote the matches");
    expect(r).toContain("ONLY the tool's returned number");
    expect(r).toContain("1234×567+89");
  });
});
