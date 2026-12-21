// ═══════════════════════════════════════════════════════════════════
// استطلاع "شاركنا رأيك" — نافذة إجبارية: لا إغلاق ولا تأجيل.
// أمر المالك 2026-11-11 ~18:11 EET ("شيل زرار الـ X ... عشان نخلي
// الناس تجاوب اجباري") — يعكس الجزء القابل للإغلاق من إصلاح
// الاستطلاع 2026-11-11 (الإصلاح #3) فقط.
//   • بلا أي مسار إغلاق: لا زر X، لا «ذكّرني بعدين»، لا ESC،
//     لا ضغط على الخلفية. النافذة تُغلق فقط بإرسال الاستطلاع بنجاح.
//   • عند فشل الإرسال تبقى مفتوحة بنفس الإجابات + رسالة إعادة محاولة.
//   • الفصل: variant يقرر الشكل — satisfaction: Q1–Q4 فقط (Q5 غائب
//     تمامًا فلا يُسأل عن الاشتراك مبكرًا)؛ full: Q1–Q5؛ intent_followup:
//     Q5 وحده لمن أجاب Q1–Q4 من قبل.
//   • البوابة الصارمة ومنطق status وimpression بلا أي تغيير.
// قفل التمرير أثناء الفتح كما السابق (يُستعاد عند الإغلاق بالإرسال).
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useEffect, useState } from "react";
import type { SurveyVariant } from "@/lib/selena/survey-gate-logic";

type Opt = { value: string; label: string };

function Question({
  n,
  text,
  options,
  value,
  onChange,
}: {
  n: string;
  text: string;
  options: Opt[];
  value: string | null;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex flex-col gap-2" data-testid={`survey-q${n}`}>
      <p className="text-[15px] leading-7 font-bold text-[#F7F5EF]">{text}</p>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={text}>
        {options.map((o) => {
          const selected = value === o.value;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={selected}
              data-q={n}
              data-v={o.value}
              onClick={() => onChange(o.value)}
              className={`rounded-full border px-4 py-2 text-sm font-bold transition-colors ${
                selected
                  ? "border-[#DDB33F] bg-[#DDB33F] text-black"
                  : "border-[#A97820]/60 bg-white/5 text-[#F7F5EF] hover:border-[#DDB33F]"
              }`}
            >
              {o.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function SurveyModal({
  variant,
  onSubmitted,
}: {
  variant: SurveyVariant;
  onSubmitted: () => void;
}) {
  const showQ14 = variant === "full" || variant === "satisfaction";
  const showQ5 = variant === "full" || variant === "intent_followup";
  const [q1, setQ1] = useState<string | null>(null);
  const [q2, setQ2] = useState<string | null>(null);
  const [q3, setQ3] = useState<string | null>(null);
  const [q4, setQ4] = useState<string | null>(null);
  const [q5, setQ5] = useState<string | null>(null);
  const [problemText, setProblemText] = useState("");
  const [testimonial, setTestimonial] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // قفل التمرير أثناء الفتح فقط — بلا أي مسار إغلاق (أمر المالك:
  // إجباري؛ لا X ولا ESC ولا خلفية ولا تأجيل).
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const validate = (): string | null => {
    if (showQ14 && (!q1 || !q2 || !q3 || !q4)) return "لازم تجاوب على كل الأسئلة عشان تبعت رأيك";
    if (showQ5 && !q5) return "لازم تجاوب على كل الأسئلة عشان تبعت رأيك";
    if (showQ14 && q3 === "yes" && !problemText.trim()) return "اكتب المشكلة اللي واجهتك عشان نقدر نساعدك";
    if (showQ14 && q4 === "yes" && !testimonial.trim()) return "اكتب كلامك الحلو عن سيلينا";
    return null;
  };

  const submit = async () => {
    const v = validate();
    if (v) {
      setError(v);
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/selena/api/survey/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          variant === "intent_followup"
            ? { subscriptionIntent: q5 }
            : {
                benefited: q1,
                taskDone: q2,
                hadProblem: q3,
                problemText: q3 === "yes" ? problemText.trim() : null,
                testimonialAnswer: q4,
                testimonial: q4 === "yes" ? testimonial.trim() : null,
                // satisfaction: يُرسَل بلا مفتاح subscriptionIntent أصلًا
                // فيقبلها الخادم "رضا فقط" (صف معلّق لسؤال الاشتراك).
                ...(showQ5 ? { subscriptionIntent: q5 } : {}),
              },
        ),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: { message?: string } };
      if (!res.ok || !data.ok) {
        // فشل الإرسال: النافذة تفضل مفتوحة بنفس الإجابات + رسالة إعادة محاولة.
        setError(data?.error?.message ?? "تعذّر إرسال رأيك — حاول تاني");
        return;
      }
      onSubmitted();
    } catch {
      setError("تعذّر إرسال رأيك — اتأكد من الاتصال وحاول تاني");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      data-testid="survey-modal"
      role="dialog"
      aria-modal="true"
      aria-label="شاركنا رأيك"
      className="fixed inset-0 z-[100] flex items-end justify-center bg-black/85 p-0 sm:items-center sm:p-6"
    >
      <div className="relative flex max-h-[92dvh] w-full max-w-xl flex-col overflow-y-auto rounded-t-3xl border border-[#A97820] bg-[#10100F] p-5 shadow-[0_0_60px_rgba(221,179,63,0.25)] sm:rounded-3xl sm:p-7">
        <div className="mb-1 flex items-center gap-3">
          <span aria-hidden="true" className="text-3xl">
            💛
          </span>
          <h2 className="text-2xl font-extrabold text-[#DDB33F]">شاركنا رأيك</h2>
        </div>
        <p className="mb-5 text-[15px] leading-7 text-[#F7F5EF]/90">
          {variant === "intent_followup"
            ? "جاوبت على أسئلة الرضا قبل كده — باقي سؤال واحد عن الاشتراك، ولازم تجاوب عليه عشان تكمل."
            : "أهلًا بيك! أنا الـ CEO & Founder بتاع سيلينا، ورأيك عندي أهم حاجة. خد دقيقة وجاوب على الأسئلة دي عشان نطوّر المنصة ليك."}
        </p>

        <div className="flex flex-col gap-5">
          {showQ14 ? (
            <>
              <Question
                n="1"
                text="هل استفدت من المنصة؟"
                options={[
                  { value: "yes", label: "أيوه" },
                  { value: "no", label: "لأ" },
                ]}
                value={q1}
                onChange={setQ1}
              />
              <Question
                n="2"
                text="هل سيلينا نفذت مهمتك على أكمل وجه؟"
                options={[
                  { value: "yes", label: "أيوه" },
                  { value: "no", label: "لأ" },
                  { value: "partial", label: "جزئيًا" },
                ]}
                value={q2}
                onChange={setQ2}
              />
              <div className="flex flex-col gap-2">
                <Question
                  n="3"
                  text="هل واجهتك أي مشكلة وأنت بتستخدم المنصة؟"
                  options={[
                    { value: "yes", label: "أيوه" },
                    { value: "no", label: "لأ" },
                  ]}
                  value={q3}
                  onChange={setQ3}
                />
                {q3 === "yes" ? (
                  <div className="flex flex-col gap-2">
                    <textarea
                      data-testid="survey-problem-text"
                      value={problemText}
                      onChange={(e) => setProblemText(e.target.value)}
                      placeholder="اكتب المشكلة هنا بالتفصيل…"
                      rows={4}
                      maxLength={2000}
                      className="w-full resize-y rounded-2xl border border-[#A97820]/60 bg-white/5 p-3 text-[15px] leading-7 text-[#F7F5EF] placeholder:text-[#F7F5EF]/40 focus:border-[#DDB33F] focus:outline-none"
                    />
                    <p className="text-sm leading-6 text-[#F4DE8A]">
                      لو المشكلة حقيقية فعلًا، هنديلك كريدتس مجانية تستخدمها في المنصة.
                    </p>
                  </div>
                ) : null}
              </div>
              <div className="flex flex-col gap-2">
                <Question
                  n="4"
                  text="هل عندك كلام حلو تقوله عن سيلينا؟"
                  options={[
                    { value: "yes", label: "أيوه" },
                    { value: "no", label: "لأ" },
                  ]}
                  value={q4}
                  onChange={setQ4}
                />
                {q4 === "yes" ? (
                  <textarea
                    data-testid="survey-testimonial-text"
                    value={testimonial}
                    onChange={(e) => setTestimonial(e.target.value)}
                    placeholder="اكتب كلامك الحلو هنا…"
                    rows={3}
                    maxLength={2000}
                    className="w-full resize-y rounded-2xl border border-[#A97820]/60 bg-white/5 p-3 text-[15px] leading-7 text-[#F7F5EF] placeholder:text-[#F7F5EF]/40 focus:border-[#DDB33F] focus:outline-none"
                  />
                ) : null}
              </div>
            </>
          ) : null}
          {showQ5 ? (
            <Question
              n="5"
              text="هل أنت مستعد تشترك معانا في باقة بتبدأ من ٢٥٠ جنيه في الشهر، مقابل نجاحك وتطوير حياتك وشغلك؟"
              options={[
                { value: "interested", label: "أيوه، مهتم" },
                { value: "thinking", label: "لسه بفكر" },
                { value: "no", label: "لأ" },
              ]}
              value={q5}
              onChange={setQ5}
            />
          ) : null}
        </div>

        {error ? (
          <p data-testid="survey-error" role="alert" className="mt-5 rounded-2xl bg-red-500/15 px-4 py-3 text-sm font-bold text-red-300">
            {error}
          </p>
        ) : null}

        <button
          type="button"
          data-testid="survey-submit"
          onClick={() => void submit()}
          disabled={submitting}
          className="mt-6 w-full rounded-full bg-[#DDB33F] py-3 text-base font-extrabold text-black transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {submitting ? "بيتبعت…" : "إرسال رأيي"}
        </button>
        <p className="mt-3 text-center text-xs leading-5 text-[#F7F5EF]/50">
          لازم تجاوب على كل الأسئلة عشان تكمل — مش هتقدر تقفل النافذة غير بعد ما تبعت رأيك.
        </p>
      </div>
    </div>
  );
}
