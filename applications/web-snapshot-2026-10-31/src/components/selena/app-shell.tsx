// ═══════════════════════════════════════════════════════════════════
// هيكل التطبيق — عناصر التحكم العائمة (بدون هيدر خالص — أمر المالك)
// + الشريط الجانبي (محادثات + كل صفحات المنصه) + مساحة الشات
// (شغل) + الطبقات (صفحة منصة · قدرات · مكتبة · إعدادات · حي)
// ═══════════════════════════════════════════════════════════════════
"use client";

import { AnimatePresence, motion } from "framer-motion";
import dynamic from "next/dynamic";
import { useEffect } from "react";
import { applyThemeToDom } from "@/lib/selena/theme-catalog";
import { selenaApi } from "@/lib/selena/client";
import { useSelena } from "@/lib/selena/store";
import { FloatingControls } from "./floating-controls";
import { Sheet, SheetContent } from "@/components/ui/sheet";

// ═══ OOM-GUARD v3 (2026-10-20) — إقلاع كسول للأثقل ═══
// نفس استراتيجية page-registry المعتمدة في المنصة: الطبقات المشروطة
// (الشات/السايدبار/الحي/القدرات/المكتبة/الإعدادات) تتجمّع chunk مستقل
// عند أول طلب من المتصفح بدل تجميعها كلها في مسار الإقلاع — ده اللي
// كان بيودّي ذروة تجميع التطوير لـ ~3.1GB ويقتل السيرفر بالـOOM
// على جهاز 4GB بلا swap. الصفحة الرئيسية بتقلع فورًا والأثقل بييجي
// ورا بعض تدريجيًا (كل واحد compilation مستقلة صغيرة).
const ConversationsSidebar = dynamic(
  () => import("./conversations-sidebar").then((m) => ({ default: m.ConversationsSidebar })),
  { ssr: false },
);
const ChatView = dynamic(
  () => import("./chat/chat-view").then((m) => ({ default: m.ChatView })),
  { ssr: false },
);
const LiveView = dynamic(
  () => import("./live/live-view").then((m) => ({ default: m.LiveView })),
  { ssr: false },
);
const RpcPanel = dynamic(
  () => import("./rpc/rpc-panel").then((m) => ({ default: m.RpcPanel })),
  { ssr: false },
);
const LibraryView = dynamic(
  () => import("./library/library-view").then((m) => ({ default: m.LibraryView })),
  { ssr: false },
);
const SettingsView = dynamic(
  () => import("./settings/settings-view").then((m) => ({ default: m.SettingsView })),
  { ssr: false },
);
const PlatformPageOverlay = dynamic(
  () => import("./pages/page-registry").then((m) => ({ default: m.PlatformPageOverlay })),
  { ssr: false },
);

export function AppShell() {
  const overlay = useSelena((s) => s.overlay);
  const closeOverlay = useSelena((s) => s.closeOverlay);
  const sidebarOpen = useSelena((s) => s.sidebarOpen);
  const setSidebarOpen = useSelena((s) => s.setSidebarOpen);
  const sidebarCollapsed = useSelena((s) => s.sidebarCollapsed);
  const liveOpen = useSelena((s) => s.liveOpen);
  const setLiveOpen = useSelena((s) => s.setLiveOpen);
  const page = useSelena((s) => s.page);
  const closePage = useSelena((s) => s.closePage);

  // ── ثيم المنصة (FIX-THEMES 2026-10-06): نطبّق الثيم المحفوظ على <html> ──
  useEffect(() => {
    try {
      const cached = window.localStorage.getItem("selena-theme");
      if (cached) applyThemeToDom(cached);
    } catch {
      /* ignore */
    }
    let alive = true;
    void (async () => {
      try {
        const { settings } = await selenaApi.settings();
        if (alive && settings?.theme) applyThemeToDom(settings.theme);
      } catch {
        /* مش مسجل/الشبكة واقعة — نسيب الثيم المخزن */
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-sl-bg text-sl-ink">
      {/* عناصر التحكم العائمة (بدون بار): الشرطتين يمين + الاشتراك شمال */}
      <FloatingControls />

      <div className="flex min-h-0 flex-1">
        {/* الشريط الجانبي — سطح المكتب */}
        {!sidebarCollapsed ? (
          <aside className="hidden h-full w-72 shrink-0 border-e border-sl-line md:block">
            <ConversationsSidebar />
          </aside>
        ) : null}

        {/* المساحة الرئيسية — الشات (شغل) */}
        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key="chat"
              className="flex min-h-0 flex-1 flex-col"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
            >
              <ChatView />
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      {/* الشريط الجانبي — موبايل (Sheet) */}
      <Sheet open={sidebarOpen} onOpenChange={setSidebarOpen}>
        <SheetContent
          side="right"
          className="w-[300px] border-sl-line bg-sl-bg p-0"
          aria-label="قائمة الصفحات والمحادثات"
        >
          <ConversationsSidebar />
        </SheetContent>
      </Sheet>

      {/* صفحة منصة — overlay بملء الشاشة (كل صفحات المنصة من القائمة) */}
      <AnimatePresence>
        {page ? (
          <motion.div
            className="fixed inset-0 z-50 bg-sl-bg"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 14 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
          >
            <PlatformPageOverlay pageId={page} />
          </motion.div>
        ) : null}
      </AnimatePresence>

      {/* قدرات المنصة */}
      <Sheet open={overlay === "rpc"} onOpenChange={(o) => !o && closeOverlay()}>
        <RpcPanel open={overlay === "rpc"} />
      </Sheet>

      {/* المكتبة */}
      <Sheet open={overlay === "library"} onOpenChange={(o) => !o && closeOverlay()}>
        <LibraryView open={overlay === "library"} />
      </Sheet>

      {/* الإعدادات */}
      <Sheet open={overlay === "settings"} onOpenChange={(o) => !o && closeOverlay()}>
        <SettingsView />
      </Sheet>

      {/* الوضع الحي — طبقة ملء الشاشة */}
      <AnimatePresence>
        {liveOpen ? (
          <motion.div
            className="fixed inset-0 z-50"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22 }}
          >
            <LiveView onClose={() => setLiveOpen(false)} />
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
