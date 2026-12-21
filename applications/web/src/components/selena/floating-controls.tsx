// ═══════════════════════════════════════════════════════════════════
// عناصر التحكم العائمة — تلات أزرار (أمر المالك 2026-11-07):
// الشرطتين يمين (القايمه الجانبيه) + زرار الاشتراك شمال
// + زرار مكالمة الوضع الحي جنب الاشتراك.
// + عدّاد الاستهلاك (مستهلَك / سقف) جنبهم — دايمًا ظاهر أثناء الشات
// (إصلاح 2026-11-08: سيلينا ويب مكانش فيها أي عدّاد استهلاك).
// مفيش بار، مفيش سويتش أوضاع — «شغل» هو الوضع الوحيد دايمًا.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useState } from "react";
import { BadgeDollarSign, Phone } from "lucide-react";
import { useSelena } from "@/lib/selena/store";

/** الشرطتين (اليمين) — بتفتح القايمه الجانبيه لصفحات المنصه */
function HamburgerBtn() {
  const setSidebarOpen = useSelena((s) => s.setSidebarOpen);
  const toggleSidebarCollapsed = useSelena((s) => s.toggleSidebarCollapsed);
  return (
    <button
      type="button"
      aria-label="فتح قائمة الصفحات"
      title="قائمة الصفحات"
      onClick={() => {
        if (window.innerWidth < 768) setSidebarOpen(true);
        else toggleSidebarCollapsed();
      }}
      className="pointer-events-auto group flex h-11 w-11 flex-col items-center justify-center gap-[5px] rounded-full transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-violet-400"
    >
      <span className="h-[2.5px] w-6 rounded-full bg-sl-ink transition-all group-hover:w-5" aria-hidden="true" />
      <span className="h-[2.5px] w-6 rounded-full bg-sl-ink transition-all group-hover:w-7" aria-hidden="true" />
      <span className="sr-only">فتح قائمة الصفحات والمحادثات</span>
    </button>
  );
}

/** زرار الاشتراك (الشمال) — بدل دايرة البروفايل */
function SubscriptionBtn() {
  const openPage = useSelena((s) => s.openPage);
  return (
    <button
      type="button"
      aria-label="الاشتراكات والباقات"
      title="الاشتراكات"
      onClick={() => openPage("subscriptions")}
      className="pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full border border-white/10 bg-black/25 text-amber-300 backdrop-blur-md transition-all hover:scale-105 hover:border-amber-300/40 focus-visible:outline-2 focus-visible:outline-amber-300"
    >
      <BadgeDollarSign className="h-5 w-5" aria-hidden="true" />
      <span className="sr-only">الاشتراكات</span>
    </button>
  );
}


/** زرار مكالمة الوضع الحي (الشمال، جنب الاشتراك) — بيفتح الوضع الحي */
function LiveCallBtn() {
  const setLiveOpen = useSelena((s) => s.setLiveOpen);
  return (
    <button
      type="button"
      aria-label="الوضع الحي — مكالمة صوتية حية"
      title="الوضع الحي"
      onClick={() => setLiveOpen(true)}
      className="pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full border border-emerald-300/40 bg-emerald-500 text-white backdrop-blur-md transition-all hover:scale-105 hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-emerald-300"
    >
      <Phone className="h-5 w-5" aria-hidden="true" />
      <span className="sr-only">الوضع الحي</span>
    </button>
  );
}

/** شكل ردّ /selena/api/account/plan-usage — اللي يهمّ العدّاد بس */
interface PlanUsagePayload {
  dailyBudget?: { used: number; budget: number };
  bank?: { totalRemaining: number };
  /** UNLIMITED-OFFER-20261115: بيانات شارة العرض من الخادم. */
  unlimited?: { active: boolean; endsAt: string; endsAr: string };
}

/** عدّاد الاستهلاك (الشمال، جنب الوضع الحي) — مستهلَك / سقف اليوم، دايمًا ظاهر.
 *  دهبي عادي، وأحمر + عريض عند الاستنفاد (أمر المالك 2026-11-10:
 *  الحد خط صلب — الاستنفاد لما used >= budget، والبنك مش بيمد الحد).
 *  «— / —» لو القراءة مش متاحة — أبدًا رقم وهمي. الضغطة بتفتح صفحة الاشتراكات.
 *  UNLIMITED-OFFER-20261115: داخل النافذة الأرقام حقيقية (مستهلَك /
 *  سقف الباقة) + شارة "بلا حدود حتى 18 نوفمبر"، ولا أحمر أبدًا مهما
 *  تجاوز الاستهلاك السقف — الأحمر يعني "ستُرفض الأدوار"، وهو كاذب
 *  أثناء العرض. بعد النافذة والمجاني: السقف 0 فيعرض "الباقة
 *  المجانية انتهت" بالأحمر (لا "0 / 0" كرقم مضلل). */
function UsageCounterPill() {
  const openPage = useSelena((s) => s.openPage);
  const [label, setLabel] = useState<string>("— / —");
  const [exhausted, setExhausted] = useState(false);
  const [unlimited, setUnlimited] = useState(false);
  const [unlimitedEndsAr, setUnlimitedEndsAr] = useState<string>("");

  const load = useCallback(async () => {
    try {
      const r = await fetch("/selena/api/account/plan-usage", { cache: "no-store" });
      if (!r.ok) return;
      const j = (await r.json()) as PlanUsagePayload;
      const db = j.dailyBudget;
      if (!db || typeof db.used !== "number" || typeof db.budget !== "number" || db.used < 0) return;
      const offerActive = j.unlimited?.active === true;
      setUnlimited(offerActive);
      setUnlimitedEndsAr(offerActive ? (j.unlimited?.endsAr ?? "") : "");
      if (offerActive) {
        // العرض سارٍ: أرقام حقيقية + شارة، ولا استنفاد أبدًا.
        setLabel(`${db.used.toLocaleString("en-US")} / ${db.budget.toLocaleString("en-US")}`);
        setExhausted(false);
        return;
      }
      if (db.budget === 0) {
        // القطع المجاني بعد النافذة: لا سقف أصلًا — نص صريح لا رقم.
        setLabel("الباقة المجانية انتهت");
        setExhausted(true);
        return;
      }
      setLabel(`${db.used.toLocaleString("en-US")} / ${db.budget.toLocaleString("en-US")}`);
      // Hard cap (owner order 2026-11-10): exhausted the moment the
      // daily budget is reached — the bank does not extend the cap.
      setExhausted(db.used >= db.budget);
    } catch {
      // يفضل «— / —» على رقم وهمي
    }
  }, []);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => {
      void load();
    }, 60_000);
    return () => window.clearInterval(t);
  }, [load]);

  return (
    <button
      type="button"
      data-tour="usage"
      aria-label={unlimited ? `الاستهلاك: ${label} — بلا حدود حتى ${unlimitedEndsAr}` : exhausted ? `الاستهلاك: ${label} — الباقة خلصت` : `الاستهلاك: ${label}`}
      title="الاستهلاك"
      onClick={() => openPage("subscriptions")}
      className={
        exhausted
          ? "pointer-events-auto flex h-11 items-center justify-center rounded-full border border-red-400/50 bg-black/25 px-3 text-xs font-bold text-red-400 backdrop-blur-md transition-all hover:scale-105 hover:border-red-400/70 focus-visible:outline-2 focus-visible:outline-red-400"
          : "pointer-events-auto flex h-11 items-center justify-center rounded-full border border-white/10 bg-black/25 px-3 text-xs font-semibold text-amber-300 backdrop-blur-md transition-all hover:scale-105 hover:border-amber-300/40 focus-visible:outline-2 focus-visible:outline-amber-300"
      }
    >
      <span className="tabular-nums" dir="ltr">
        {label}
      </span>
      {unlimited ? (
        <span className="mr-2 rounded-full border border-emerald-300/50 bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
          بلا حدود حتى {unlimitedEndsAr}
        </span>
      ) : null}
    </button>
  );
}

export function FloatingControls() {
  return (
    <>
      {/* اليمين: الشرطتين (بيفتحوا القايمه الجانبيه) */}
      <div className="pointer-events-none fixed top-3 right-3 z-50">
        <HamburgerBtn />
      </div>

      {/* الشمال: زرار الاشتراك (بدل دايرة البروفايل) + زرار مكالمة الوضع الحي جنبه + عدّاد الاستهلاك */}
      <div className="pointer-events-none fixed top-3 left-3 z-50 flex gap-2" dir="ltr">
        <SubscriptionBtn />
        <LiveCallBtn />
        <UsageCounterPill />
      </div>
    </>
  );
}
