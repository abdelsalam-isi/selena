// ═══════════════════════════════════════════════════════════════════
// صفحة «صندوق الاستطلاعات» 📋 — للإدارة فقط (المجموعة admin في كتالوج
// الصفحات + حارس 403 على الـAPI — نفس آلية الإدارة الموجودة في المنصة).
// تعرض ردود الاستطلاع فقط — أبدًا أي محادثات أو بيانات أخرى.
// من هنا يرد المالك على أي شكوى (توصل للمستخدم في "ردود فريق سيلينا")
// ويمنح كريدتس يدويًا لأي مجيب (مسجَّل: من منح، لمين، كام، إمتى، وعلى
// أي استطلاع). لا منح تلقائي أبدًا.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useState } from "react";
import { PageFrame, RefreshBtn, SectionCard, EmptyState, ErrorBanner } from "./page-kit";

type Reply = { id: string; surveyResponseId: string; replierUserId: string; text: string; createdAt: string };
type UserReply = { id: string; surveyResponseId: string; text: string; createdAt: string };
type Grant = {
  id: string;
  surveyResponseId: string;
  recipientUserId: string;
  grantedByUserId: string;
  amount: number;
  status: string;
  note: string | null;
  createdAt: string;
};
type ResponseRow = {
  id: string;
  userId: string;
  benefited: string;
  taskDone: string;
  hadProblem: string;
  problemText: string | null;
  testimonial: string | null;
  subscriptionIntent: string;
  status: string;
  createdAt: string;
  replies: Reply[];
  grants: Grant[];
  userReplies: UserReply[];
};

const AR: Record<string, string> = {
  benefited_yes: "أيوه",
  benefited_no: "لأ",
  taskDone_yes: "أيوه",
  taskDone_no: "لأ",
  taskDone_partial: "جزئيًا",
  hadProblem_yes: "أيوه",
  hadProblem_no: "لأ",
  subscriptionIntent_interested: "أيوه، مهتم",
  subscriptionIntent_thinking: "لسه بفكر",
  subscriptionIntent_no: "لأ",
  // إصلاح 2026-11-11: قيمة حارسة — أجاب Q1–Q4 ولم يُسأل عن الاشتراك بعد.
  subscriptionIntent_pending: "لسه مجاوبش على سؤال الاشتراك",
};

const fmtDate = (iso: string) => {
  try {
    return new Date(iso).toLocaleString("ar-EG", { dateStyle: "medium", timeStyle: "short" });
  } catch {
    return iso;
  }
};

function ResponseCard({ r, onRefresh }: { r: ResponseRow; onRefresh: () => void }) {
  const [replyText, setReplyText] = useState("");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState<"reply" | "grant" | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const sendReply = async () => {
    if (!replyText.trim()) return;
    setBusy("reply");
    setMsg(null);
    try {
      const res = await fetch("/selena/api/survey/reply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ surveyResponseId: r.id, text: replyText.trim() }),
      });
      const d = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: { message?: string };
        deliveredToChat?: boolean;
      };
      if (!res.ok || !d.ok) {
        setMsg(d?.error?.message ?? "تعذّر إرسال الرد");
      } else {
        setReplyText("");
        setMsg(
          d.deliveredToChat === false
            ? "تم حفظ الرد وسيظهر للمستخدم في الشات"
            : "تم إرسال الرد للمستخدم ✅",
        );
        onRefresh();
      }
    } catch {
      setMsg("تعذّر إرسال الرد — حاول تاني");
    } finally {
      setBusy(null);
    }
  };

  const sendGrant = async () => {
    const n = Number(amount);
    if (!Number.isInteger(n) || n < 1 || n > 10000) {
      setMsg("اكتب مبلغًا صحيحًا بين 1 و 10000");
      return;
    }
    if (!window.confirm(`منح ${n} كريدتس للمستخدم ${r.userId}؟`)) return;
    setBusy("grant");
    setMsg(null);
    try {
      const res = await fetch("/selena/api/survey/grant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ surveyResponseId: r.id, amount: n }),
      });
      const d = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: { message?: string };
        grant?: { status?: string };
      };
      if (!res.ok || !d.ok) {
        setMsg(d?.error?.message ?? "تعذّر منح الكريدتس");
      } else {
        setAmount("");
        setMsg(
          d.grant?.status === "applied_wallet"
            ? `تم منح ${n} كريدتس لرصيد المحفظة ✅`
            : d.grant?.status === "recorded_pending_billing"
              ? "تم تسجيل المنح — ولم يُطبَّق بعد (حالة قديمة)"
              : `تم منح ${n} كريدتس ✅`,
        );
        onRefresh();
      }
    } catch {
      setMsg("تعذّر منح الكريدتس — حاول تاني");
    } finally {
      setBusy(null);
    }
  };

  return (
    <SectionCard
      title={`رد من ${r.userId}`}
      desc={`${fmtDate(r.createdAt)} · ${r.status === "needs_review" ? "بانتظار المراجعة" : "تم"}`}
    >
      <div className="flex flex-col gap-2 text-sm leading-6">
        <p>
          <b>استفدت من المنصة؟</b> {AR[`benefited_${r.benefited}`] ?? r.benefited} · <b>المهمة على أكمل وجه؟</b>{" "}
          {AR[`taskDone_${r.taskDone}`] ?? r.taskDone} · <b>واجهت مشكلة؟</b>{" "}
          {AR[`hadProblem_${r.hadProblem}`] ?? r.hadProblem} · <b>مستعد تشترك؟</b>{" "}
          {AR[`subscriptionIntent_${r.subscriptionIntent}`] ?? r.subscriptionIntent}
        </p>
        {r.problemText ? (
          <p className="rounded-xl bg-red-500/10 p-3">
            <b>المشكلة:</b> {r.problemText}
          </p>
        ) : null}
        {r.testimonial ? (
          <p className="rounded-xl bg-[#DDB33F]/10 p-3">
            <b>كلام حلو:</b> {r.testimonial}
          </p>
        ) : null}
        {r.replies.length ? (
          <div className="flex flex-col gap-1">
            <b>الردود السابقة:</b>
            {r.replies.map((rep) => (
              <p key={rep.id} className="rounded-xl bg-white/5 p-3">
                {rep.text} <span className="text-xs text-sl-dim">— {fmtDate(rep.createdAt)}</span>
              </p>
            ))}
          </div>
        ) : null}
        {r.userReplies?.length ? (
          <div className="flex flex-col gap-1">
            <b>ردود المستخدم في الشات:</b>
            {r.userReplies.map((u) => (
              <p key={u.id} className="rounded-xl bg-emerald-500/10 p-3">
                {u.text} <span className="text-xs text-sl-dim">— {fmtDate(u.createdAt)}</span>
              </p>
            ))}
          </div>
        ) : null}
        {r.grants.length ? (
          <div className="flex flex-col gap-1">
            <b>المنح السابقة:</b>
            {r.grants.map((g) => (
              <p key={g.id} className="text-sm">
                {g.amount} كريدتس —{" "}
                {g.status === "applied_wallet"
                  ? "مُطبَّق على رصيد المحفظة ✅"
                  : g.status === "applied_local_ledger"
                    ? "مُطبَّق"
                    : g.status === "wallet_failed"
                      ? "فشل التطبيق — لم يُمنح شيء"
                      : "مسجَّل ولم يُطبَّق بعد (حالة قديمة)"}{" "}—{" "}
                {fmtDate(g.createdAt)}
              </p>
            ))}
          </div>
        ) : null}
        <div className="mt-1 flex flex-col gap-2">
          <textarea
            value={replyText}
            onChange={(e) => setReplyText(e.target.value)}
            placeholder="اكتب ردك على الشكوى دي…"
            rows={2}
            maxLength={2000}
            data-testid={`inbox-reply-${r.id}`}
            className="w-full resize-y rounded-2xl border border-sl-line bg-white/5 p-3 text-sm leading-6 focus:border-[#DDB33F] focus:outline-none"
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void sendReply()}
              disabled={busy !== null}
              data-testid={`inbox-reply-send-${r.id}`}
              className="rounded-full bg-[#DDB33F] px-4 py-2 text-sm font-extrabold text-black disabled:opacity-50"
            >
              إرسال الرد
            </button>
            <input
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ""))}
              placeholder="مبلغ الكريدتس"
              inputMode="numeric"
              data-testid={`inbox-grant-amount-${r.id}`}
              className="w-32 rounded-full border border-sl-line bg-white/5 px-4 py-2 text-sm focus:border-[#DDB33F] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void sendGrant()}
              disabled={busy !== null}
              data-testid={`inbox-grant-send-${r.id}`}
              className="rounded-full border border-[#DDB33F] px-4 py-2 text-sm font-extrabold text-[#DDB33F] disabled:opacity-50"
            >
              منح كريدتس
            </button>
          </div>
          {msg ? <p className="text-sm font-bold text-[#F4DE8A]">{msg}</p> : null}
        </div>
      </div>
    </SectionCard>
  );
}

export default function SurveyInboxPage() {
  const [rows, setRows] = useState<ResponseRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/selena/api/survey/reports", { cache: "no-store" });
      const d = (await res.json().catch(() => ({}))) as {
        responses?: ResponseRow[];
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(d?.error?.message ?? "تعذّر تحميل الصندوق");
        setRows([]);
      } else {
        setRows(d.responses ?? []);
      }
    } catch {
      setError("تعذّر تحميل الصندوق — اتأكد من الاتصال");
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <PageFrame
      title="صندوق الاستطلاعات"
      icon="📋"
      subtitle="ردود «شاركنا رأيك» — الرد والمنح اليدوي للمالك فقط"
      actions={<RefreshBtn onClick={() => void load()} loading={loading} />}
    >
      {error ? <ErrorBanner error={error} onRetry={() => void load()} /> : null}
      {!rows ? (
        <p className="py-10 text-center text-sm text-sl-dim">جارٍ التحميل…</p>
      ) : rows.length === 0 && !error ? (
        <EmptyState text="لسه مفيش ردود على الاستطلاع" icon="📋" />
      ) : (
        <div className="flex flex-col gap-4" data-testid="survey-inbox-list">
          {rows.map((r) => (
            <ResponseCard key={r.id} r={r} onRefresh={() => void load()} />
          ))}
        </div>
      )}
    </PageFrame>
  );
}
