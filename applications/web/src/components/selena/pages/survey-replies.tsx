// ═══════════════════════════════════════════════════════════════════
// صفحة «ردود فريق سيلينا» 💬 — للمستخدم العادي: ردود المالك على استطلاعاته
// (كل رد مرتبط بالشكوى/الكلام اللي بيجاوب عليه) + إجمالي الكريدتس الممنوحة
// له من الاستطلاعات. بيانات المستخدم نفسه فقط — الـAPI يفرض العزل.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useState } from "react";
import { PageFrame, RefreshBtn, EmptyState, ErrorBanner } from "./page-kit";

type Reply = {
  id: string;
  surveyResponseId: string;
  text: string;
  createdAt: string;
  inReplyTo: { problemText: string | null; testimonial: string | null; createdAt: string } | null;
};
type Grant = {
  id: string;
  surveyResponseId: string;
  amount: number;
  status: string;
  note: string | null;
  createdAt: string;
};

const fmtDate = (iso: string) => {
  try {
    return new Date(iso).toLocaleString("ar-EG", { dateStyle: "medium", timeStyle: "short" });
  } catch {
    return iso;
  }
};

export default function SurveyRepliesPage() {
  const [replies, setReplies] = useState<Reply[] | null>(null);
  const [grants, setGrants] = useState<Grant[]>([]);
  const [appliedTotal, setAppliedTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/selena/api/survey/my-replies", { cache: "no-store" });
      const d = (await res.json().catch(() => ({}))) as {
        replies?: Reply[];
        grants?: Grant[];
        appliedTotal?: number;
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(d?.error?.message ?? "تعذّر تحميل الردود");
        setReplies([]);
      } else {
        setReplies(d.replies ?? []);
        setGrants(d.grants ?? []);
        setAppliedTotal(d.appliedTotal ?? 0);
      }
    } catch {
      setError("تعذّر تحميل الردود — اتأكد من الاتصال");
      setReplies([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <PageFrame
      title="ردود فريق سيلينا"
      icon="💬"
      subtitle="ردود المالك على استطلاعاتك + الكريدتس الممنوحة لك"
      actions={<RefreshBtn onClick={() => void load()} loading={loading} />}
    >
      {error ? <ErrorBanner error={error} onRetry={() => void load()} /> : null}
      <p className="mb-4 rounded-2xl bg-[#DDB33F]/10 p-4 text-sm font-bold leading-6" data-testid="survey-credits-total">
        إجمالي الكريدتس الممنوحة لك من الاستطلاعات: {appliedTotal}
      </p>
      {!replies ? (
        <p className="py-10 text-center text-sm text-sl-dim">جارٍ التحميل…</p>
      ) : replies.length === 0 && !error ? (
        <EmptyState text="لسه مفيش ردود من فريق سيلينا على استطلاعاتك" icon="💬" />
      ) : (
        <div className="flex flex-col gap-4" data-testid="survey-replies-list">
          {replies.map((r) => (
            <div key={r.id} className="rounded-2xl border border-sl-line bg-white/5 p-4">
              <p className="text-[15px] leading-7 font-bold">{r.text}</p>
              {r.inReplyTo ? (
                <p className="mt-2 text-sm leading-6 text-sl-dim">
                  ردًا على: {r.inReplyTo.problemText ? `مشكلتك: «${r.inReplyTo.problemText}»` : ""}
                  {r.inReplyTo.testimonial ? `كلامك الحلو: «${r.inReplyTo.testimonial}»` : ""}
                  {!r.inReplyTo.problemText && !r.inReplyTo.testimonial ? "استطلاعك" : ""}
                </p>
              ) : null}
              <p className="mt-1 text-xs text-sl-dim">{fmtDate(r.createdAt)}</p>
            </div>
          ))}
          {grants.length ? (
            <div className="rounded-2xl border border-sl-line bg-white/5 p-4">
              <p className="mb-2 font-bold">المنح:</p>
              {grants.map((g) => (
                <p key={g.id} className="text-sm leading-6">
                  {g.amount} كريدتس — {g.status === "applied_wallet" ? "مُطبَّق على رصيدك ✅" : g.status === "applied_local_ledger" ? "مُطبَّق" : g.status === "wallet_failed" ? "لم يُمنح شيء" : "مسجَّل ولم يُطبَّق بعد"} —{" "}
                  {fmtDate(g.createdAt)}
                </p>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </PageFrame>
  );
}
