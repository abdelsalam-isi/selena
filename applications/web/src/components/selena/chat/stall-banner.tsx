// WORKER-C (last200 §10 item 4) — Stall banner for a streaming turn.
// Pure presentational component: no store, no fetch. It renders ONLY
// while the turn is still streaming (the caller gates on streaming &&
// stalled) and NEVER claims the turn failed or was cancelled — the
// banner's whole point is that the turn is still running, so the user
// stops cancelling blindly during a stall.
//   source "hermes"        — the Hermes compute-host watchdog emitted
//     turn.stalled (authoritative: the child produced nothing for
//     silentS seconds). Shown as "الخادم بلّغ إن الدور متعثّر".
//   source "client-silence" — no SSE activity reached this browser for
//     silentS seconds. Shown ONLY as observed silence ("مفيش تحديث
//     جديد"), never as a claim that the child is wedged.
// Arabic numerals: reuse the repo's arNum helper shape locally (plain
// toLocaleString would also work; keep it dependency-free).
function arNum(n: number): string {
  const digits = "٠١٢٣٤٥٦٧٨٩";
  return String(Math.max(0, Math.round(n))).replace(/\d/g, (d) => digits[Number(d)]);
}

export function StallBanner({
  silentS,
  source,
}: {
  silentS?: number | null;
  source?: "hermes" | "client-silence" | string;
}) {
  const silent =
    typeof silentS === "number" && Number.isFinite(silentS) && silentS > 0
      ? ` — مفيش تحديث جديد من ${arNum(silentS)} ثانية`
      : "";
  const headline =
    source === "hermes"
      ? "الخادم بلّغ إن الدور متعثّر — لسه شغال ومتلغاش"
      : "مفيش تحديث جديد — الدور لسه شغال ومتلغاش";
  return (
    <div
      className="mb-2 inline-flex animate-pulse items-center gap-2 rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1.5 text-xs font-semibold text-amber-200"
      role="status"
      aria-live="polite"
      data-testid="turn-stalled-banner"
    >
      <span aria-hidden="true">⏳</span>
      {headline}
      {silent}
      <span className="font-normal text-amber-200/80">
        {" "}
        · ممكن تستنى، أو تلغي من زرار الإيقاف
      </span>
    </div>
  );
}
