// ═══════════════════════════════════════════════════════════════════
// gap-recovery.ts — محرك خطة استرداد فجوة القدرات (B5P3 → B6P6 restore).
//
// POST-B5P3/B5P4 بنت الجسر (hermes-agent.ts + hermes-gap-recovery.ts)
// على الوحدة دي — بس الملف نفسه ما كانش اترفع مع النشر، فالاستيراد
// الديناميكي كان بيقع في الـcatch بصمت والتخطيط بيتخطى. B6P6 بيرجّع
// المحرك الحقيقي:
//
//   • route «installed»: بحث حقيقي في سجل قدرات المنصة
//     (capability-registry.ts — نفس السجل اللي صفحة القدرات بتعرضه).
//   • route «external»: بحث إنترنت حقيقي (llm.ts webSearch — نفس
//     باك-إند بحث الإنتاج DuckDuckGo/Gemini-grounding).
//   • route «compose»: تأليف من أدوات الوكيل الفعلية.
//   • route «acquire»: اقتناء task-local مسموح.
//   • route «programmatic»: بناء برمجي (execute_code/write_file).
//   • route «blocked»: حدود صح معلنة بصراحة.
//
// recordRecoveryPlan: ترسيم الخطة في الذاكرة الحية للتقارير (بلا
// تسجيل دائم — نفس سلوك B5P3 الأصلي).
// ═══════════════════════════════════════════════════════════════════
import { classifyFailure } from "./failure-taxonomy";
import { searchCapabilities } from "./capability-registry";
import { webSearch } from "./llm";

// ─── الأشكال ──────────────────────────────────────────────────────
export type GapRecoveryRouteKind =
  | "installed"
  | "compose"
  | "external"
  | "acquire"
  | "programmatic"
  | "blocked";

export interface GapRecoveryRoute {
  kind: GapRecoveryRouteKind;
  descriptionAr: string;
  evidence?: string;
}

export interface GapRecoveryExternalResult {
  title: string;
  url: string;
  snippet: string;
}

export interface GapRecoveryPlan {
  goal: string;
  missing: string;
  failure: { category: string; tag: string };
  routes: GapRecoveryRoute[];
  searchedExternal: boolean;
  externalResults: GapRecoveryExternalResult[];
  createdAtIso: string;
}

// ─── ترسيم الخطط (ذاكرة حية للتقارير) ────────────────────────────
const RECENT_PLANS: GapRecoveryPlan[] = [];
const MAX_REMEMBERED = 50;

export function recordRecoveryPlan(plan: GapRecoveryPlan): void {
  RECENT_PLANS.unshift(plan);
  if (RECENT_PLANS.length > MAX_REMEMBERED) RECENT_PLANS.length = MAX_REMEMBERED;
}

export function recentRecoveryPlans(): readonly GapRecoveryPlan[] {
  return RECENT_PLANS;
}

// ─── بناء الخطة الحقيقي ──────────────────────────────────────────
export async function planGapRecovery(args: {
  goal: string;
  missing: string;
  failureRaw: string;
  allowExternal?: boolean;
}): Promise<GapRecoveryPlan> {
  const goal = String(args.goal ?? "").trim();
  const missing = String(args.missing ?? "").trim();
  const failureRaw = String(args.failureRaw ?? "");
  const cls = classifyFailure(failureRaw || goal || missing);
  // Scope: allowExternal=true (work mode) ⇒ the full plan — registry +
  // compose + external web search + acquire + programmatic.
  // allowExternal=false (chat mode) ⇒ REGISTRY-ONLY plan: the registry
  // search (step 1) + the stated boundaries (step 6) and nothing else —
  // no web search, no compose, no acquire, no programmatic build.
  // (P2-F1: the chat scope claim "registry-only" is now enforced here,
  // not just asserted in the caller comment.)
  const allowExternal = args.allowExternal !== false;

  const routes: GapRecoveryRoute[] = [];
  let searchedExternal = false;
  let externalResults: GapRecoveryExternalResult[] = [];

  // ١) البحث الحقيقي في سجل قدرات المنصة (query = القدرة الناقصة أو الهدف)
  const registryQuery = missing || goal;
  try {
    // EXECUTION-R4: server-side recovery planning only (not a browser
    // catalog); includeRpc true so routes can name the real RPC path.
    // Execution remains gated by rpc-registry.ts at call time.
    const hits = searchCapabilities(registryQuery.slice(0, 120) || undefined, undefined, { includeRpc: true });
    const live = hits.capabilities.filter((c) => c.status === "live").slice(0, 4);
    if (live.length) {
      routes.push({
        kind: "installed",
        descriptionAr: live
          .map((c) => `«${c.nameAr}»${c.invokeAr.startsWith("[[SELENA_TOOL]]") ? " (أداة وكيل مباشرة)" : c.rpcMethod ? " (RPC حقيقي)" : ""}`)
          .join(" · "),
        evidence: live
          .map((c) => `- ${c.nameAr}: ${c.descriptionAr}\n  تنفيذ: ${c.invokeAr}`)
          .join("\n"),
      });
    }
  } catch {
    // السجل فشل — مفيش مسار منصّب معلن
  }

  // ٢) التأليف من أدوات الوكيل الفعلية (skills_list / MCP / الأدوات المتاحة)
  // P2-F1: work-mode only — a registry-only (chat) plan must not invite
  // the model to compose from tools.
  if (allowExternal) {
    routes.push({
      kind: "compose",
      descriptionAr: "راجع الأدوات والمهارات وخوادم MCP المتصلة فعليًا في الجلسة (skills_list) — كوّن الحل من الموجود",
      evidence: missing
        ? `القدرة المطلوبة تقريبيًا: ${missing} — دورها في skills_list بأسماء قريبة`
        : "استخدم هدف الدور نفسه كاستعلام لـ skills_list",
    });
  }

  // ٣) البحث الخارجي الحقيقي (باك-إند الإنتاج: DuckDuckGo/Gemini)
  if (allowExternal) {
    searchedExternal = true;
    try {
      const q = [missing, goal].filter(Boolean).join(" ").slice(0, 160) || "capability";
      const found = await webSearch(q, 5);
      externalResults = found
        .filter((r) => r.url && r.title)
        .map((r) => ({ title: r.title.slice(0, 160), url: r.url, snippet: String(r.snippet ?? "").slice(0, 240) }));
      if (externalResults.length) {
        routes.push({
          kind: "external",
          descriptionAr: `${externalResults.length} نتيجة بحث حقيقية عن البديل التقني`,
          evidence: externalResults
            .map((r) => `- ${r.title}\n  ${r.url}`)
            .join("\n"),
        });
      }
    } catch {
      // البحث فشل — searchedExternal=true + صفر نتائج = أمانة كاملة
    }
  }

  // ٤) الاقتناء task-local (بلا تعديل على بنية الإنتاج)
  // P2-F1: work-mode only — same registry-only scope as step 2.
  if (allowExternal) {
    routes.push({
      kind: "acquire",
      descriptionAr: "اقتناء التبعية الناقصة داخل بيئة تنفيذ المهمة فقط (task-local) لو مسموح في بيئتك — بلا أي تعديل على بنية إنتاجية",
      evidence: missing ? `اسم الوحدة المستخرج: ${missing}` : undefined,
    });
  }

  // ٥) البناء البرمجي
  // P2-F1: work-mode only — same registry-only scope as step 2.
  if (allowExternal) {
    routes.push({
      kind: "programmatic",
      descriptionAr: "بناء الحل برمجيًا (execute_code + write_file) — الملفات المتولدة بتتزامن تلقائيًا لمكتبة المستخدم",
    });
  }

  // ٦) الحدود الصح (معلنة بصدق — مش مسار تنفيذي)
  routes.push({
    kind: "blocked",
    descriptionAr: "حدود ثابتة: التفويض (authorization) وإلغاء المستخدم مفيهمش مسار بديل",
  });

  return {
    goal,
    missing,
    failure: { category: cls.category, tag: cls.tag },
    routes,
    searchedExternal,
    externalResults,
    createdAtIso: new Date().toISOString(),
  };
}
