import { captureServerError } from "./lib/selena/sentry-server";

export async function register() {
  // V28 — محرك المهام المجدولة + عامل تنظيف الساندبوكس: يبدأوا مع
  // السيرفر (nodejs runtime فقط).
  if (process.env.NEXT_RUNTIME === "nodejs") {
    try {
      const { startSchedulerHeartbeat } = await import("./lib/selena/scheduler");
      startSchedulerHeartbeat();
    } catch (err) {
      console.error("[V30] فشل تشغيل محرك المهام:", (err as Error).message);
      await captureServerError(err, { tags: { where: "instrumentation.scheduler" } });
    }
    try {
      const { startSandboxCleanupHeartbeat } = await import("./lib/selena/sandbox");
      startSandboxCleanupHeartbeat();
    } catch (err) {
      console.error("[V30] فشل تشغيل منظف الساندبوكس:", (err as Error).message);
      await captureServerError(err, { tags: { where: "instrumentation.sandbox" } });
    }
    // V29 — Restart Recovery (أمر المالك نقطة ١٩): أي دور كان في حالة
    // waiting لما السيرفر اتعاد تشغيله بيتجدول استكماله فورًا —
    // المهمة مش بتضيع مع الريستارت.
    try {
      const { recoverWaitingTurns } = await import("./lib/selena/engine");
      const resumed = await recoverWaitingTurns();
      if (resumed > 0) {
        console.log(`[V29-recovery] استكمال ${resumed} دور منتظر بعد إعادة التشغيل`);
      }
    } catch (err) {
      console.error("[V29-recovery] فشل استرجاع الدورات المنتظرة:", (err as Error).message);
      await captureServerError(err, { tags: { where: "instrumentation.recovery" } });
    }
    // P2 — Restart Recovery للدورات المقطوعة mid-turn (أمر المالك: الدور
    // لازم ينجو من إعادة التشغيل): أي streaming يتيم بلا بفر حي يُعاد
    // توليد رده على نفس الصف بدل ما يتعلّم failed.
    try {
      const { recoverInterruptedTurns } = await import("./lib/selena/turn-recovery");
      const resumed = await recoverInterruptedTurns();
      if (resumed > 0) {
        console.log(`[P2-recovery] استكمال ${resumed} دور مقطوع بعد إعادة التشغيل`);
      }
    } catch (err) {
      console.error("[P2-recovery] فشل استرجاع الدورات المقطوعة:", (err as Error).message);
      await captureServerError(err, { tags: { where: "instrumentation.recovery-p2" } });
    }
  }
}

/**
 * V30 · كل خطأ سيرفر غير متعامل معاه يتبعت لسنتري فورًا (بدون أي مكتبة خارجية).
 * الخطاف الرسمي بتاع Next لتقاط أخطاء الطلبات. مابيوقفش الطلب ومابيرميش أبدًا.
 */
export async function onRequestError(
  error: unknown,
  request?: { path?: string; method?: string; headers?: Record<string, string> },
  context?: {
    routerKind?: string;
    routePath?: string;
    routeType?: string;
    renderSource?: string;
  },
): Promise<void> {
  try {
    await captureServerError(error, {
      tags: {
        where: "server-request",
        router: context?.routerKind || "?",
        route: context?.routePath || request?.path || "?",
        route_type: context?.routeType || "?",
      },
      request_path: request?.path,
      request_method: request?.method,
      render_source: context?.renderSource,
      user_agent: request?.headers?.["user-agent"],
    });
  } catch {
    /* لا نكسر الطلب أبدًا */
  }
}
