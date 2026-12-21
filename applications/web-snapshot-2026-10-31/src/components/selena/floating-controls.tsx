// ═══════════════════════════════════════════════════════════════════
// عناصر التحكم العائمة — زرارين بس (أمر المالك 2026-10-07):
// الشرطتين يمين (القايمه الجانبيه) + زرار الاشتراك شمال.
// مفيش بار، مفيش سويتش أوضاع — «شغل» هو الوضع الوحيد دايمًا.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { BadgeDollarSign } from "lucide-react";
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

export function FloatingControls() {
  return (
    <>
      {/* اليمين: الشرطتين (بيفتحوا القايمه الجانبيه) */}
      <div className="pointer-events-none fixed top-3 right-3 z-50">
        <HamburgerBtn />
      </div>

      {/* الشمال: زرار الاشتراك (بدل دايرة البروفايل) */}
      <div className="pointer-events-none fixed top-3 left-3 z-50">
        <SubscriptionBtn />
      </div>
    </>
  );
}
