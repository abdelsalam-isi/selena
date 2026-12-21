// ═══════════════════════════════════════════════════════════════════
// الهيدر الشفاف — أمر المالك الحرفي (FRONTEND-SPEC §2):
// «عاوزك تشيل البار العلوي دا عاوزه شفاف مش عاوز اي بار علوي عاوز بس
// الازرار اللي ع اليمين و ع الشمال وترفع الزرارير بتاعت الشات والمهام
// فوق خالص ل اخر الهيدر» — مفيش بار خالص: مفيش خلفية ولا حد ولا بلور؛
// المحتوى بيمر من تحته بحرية. Fade خفيف ورا الأزرار بس للقراية.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { MessagesSquare, LogOut, BadgeCheck, Plus } from "lucide-react";
import { useSelena } from "@/lib/selena/store";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

const PLAN_AR: Record<string, string> = {
  free: "الباقة المجانية",
  plus: "باقة بلس",
  pro: "باقة برو",
  trial: "تجربة مجانية",
  ultra: "باقة ألترا",
  boss: "باقة بوس",
  team: "باقة الفريق",
};

function GhostIconBtn({
  label,
  onClick,
  children,
  className,
}: {
  label: string;
  onClick?: () => void;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        "pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full bg-transparent text-sl-ink",
        "transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-violet-400",
        className
      )}
    >
      {children}
    </button>
  );
}

/** الصف الأول — فوق خالص: مبدّل [💬 شات | 📋 مهام] */
function SegmentedToggle() {
  const view = useSelena((s) => s.view);
  const setView = useSelena((s) => s.setView);
  const items = [
    { id: "chat" as const, label: "شات", icon: "💬" },
    { id: "tasks" as const, label: "مهام", icon: "📋" },
  ];
  return (
    <div
      role="tablist"
      aria-label="تبديل بين الشات والمهام"
      className="pointer-events-auto flex items-center gap-1 rounded-full bg-white/10 p-1 backdrop-blur-sm"
    >
      {items.map((it) => {
        const active = view === it.id;
        return (
          <button
            key={it.id}
            role="tab"
            aria-selected={active}
            type="button"
            onClick={() => setView(it.id)}
            className={cn(
              "flex h-9 min-w-[86px] items-center justify-center gap-1.5 rounded-full px-3 text-sm font-bold transition-all",
              active
                ? "sl-grad-text bg-white/10"
                : "text-sl-dim hover:text-sl-ink"
            )}
          >
            <span aria-hidden="true">{it.icon}</span>
            {it.label}
          </button>
        );
      })}
    </div>
  );
}

export function FloatingHeader() {
  const user = useSelena((s) => s.user);
  const setSidebarOpen = useSelena((s) => s.setSidebarOpen);
  const toggleSidebarCollapsed = useSelena((s) => s.toggleSidebarCollapsed);
  const logout = useSelena((s) => s.logout);

  const initial = (user?.displayName ?? "س").trim().charAt(0) || "س";
  const plan = user?.plan ?? "free";

  return (
    <header className="pointer-events-none fixed inset-x-0 top-0 z-40">
      {/* تلاشي خفيف ورا الصفوف بس — مش بار: مفيش خط ولا خلفية صلبة */}
      <div aria-hidden="true" className="sl-header-fade absolute inset-x-0 top-0 h-[120px]" />

      <div className="relative flex flex-col items-center gap-1.5 px-3 pt-2">
        {/* الصف ١ — فوق خالص: مبدّل الشات/المهام + زر الشات الجديد */}
        <div className="flex w-full items-center justify-between gap-2">
          <SegmentedToggle />
          <button
            type="button"
            aria-label="شات جديد"
            title="شات جديد"
            onClick={() => useSelena.getState().newConversation()}
            className="pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full bg-white/10 backdrop-blur-sm text-sl-ink transition-all hover:bg-white/20 hover:scale-105 focus-visible:outline-2 focus-visible:outline-violet-400"
          >
            <Plus className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* الصف ٢ — أزرار الجانبين بس */}
        <div className="flex w-full items-center justify-between">
          {/* اليمين (البداية في RTL): زر القائمة الجانبية */}
          <GhostIconBtn label="فتح قائمة المحادثات" onClick={() => {
            if (window.innerWidth < 768) setSidebarOpen(true);
            else toggleSidebarCollapsed();
          }}>
            <MessagesSquare className="h-5 w-5" aria-hidden="true" />
          </GhostIconBtn>

          {/* الشمال (النهاية في RTL): الثيم + المستخدم */}
          <div className="flex items-center gap-1">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="حسابي"
                  className="pointer-events-auto sl-grad-bg ml-1 flex h-11 w-11 items-center justify-center rounded-full text-base font-extrabold text-white shadow-[0_0_18px_var(--sl-glow)] transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-violet-400"
                >
                  {initial}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                sideOffset={8}
                className="w-56 border-sl-line bg-sl-surface text-sl-ink"
              >
                <DropdownMenuLabel className="flex flex-col gap-1">
                  <span className="text-sm font-bold">{user?.displayName || "ضيف"}</span>
                  <span className="flex items-center gap-1 text-xs font-semibold text-violet-300">
                    <BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    {PLAN_AR[plan] ?? plan}
                  </span>
                </DropdownMenuLabel>
                <DropdownMenuSeparator className="bg-sl-line" />
                <DropdownMenuItem
                  onClick={() => void logout()}
                  className="cursor-pointer text-red-300 focus:text-red-200"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  تسجيل الخروج
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </div>
    </header>
  );
}
