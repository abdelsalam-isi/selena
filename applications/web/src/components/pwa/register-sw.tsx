// ═══════════════════════════════════════════════════════════════════
// V26-8 — تسجيل الـService Worker (PWA) — عميل صغير صامت
// • يسجّل /sw.js بعد أول ثانية (ميدافعش على الإقلاع).
// • شرط http/https + استبعاد localhost/127.0.0.1 عشان السيرفرات
//   المحلية (dev) متتخزنش كاش — آمن للإنتاج على أي IP/بورت/دومين.
// • أي فشل بيتم ابتلاعه بصمت (مفيش أخطاء كونسول).
// • بيرجع null دايمًا → مفيش hydration mismatch.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useEffect } from "react";

const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0"]);

export function RegisterSW() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!("serviceWorker" in navigator)) return;
    if (!window.location.protocol.startsWith("http")) return;
    if (LOCAL_HOSTNAMES.has(window.location.hostname)) return;

    const timer = window.setTimeout(() => {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        /* صامت: فشل التسجيل مش بيكسر التطبيق */
      });
    }, 1000);

    return () => window.clearTimeout(timer);
  }, []);

  return null;
}
