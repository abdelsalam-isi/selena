// ═══════════════════════════════════════════════════════════════════
// الشريط الجانبي — محادثات الوضع الحالي + كل صفحات المنصة (أمر المالك:
// «عاوز بس الشرطتين ع اليمين وبيفتحو القايمه الجانبيه اللي بتفتح
// الصفحات اللي فيها كل صفحات المنصه زي ما انت مرتبهم»).
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useMemo, useState } from "react";
import {
  Flame,
  Library as LibraryIcon,
  Sparkles,
  Settings as SettingsIcon,
  MoreVertical,
  Pin,
  PinOff,
  Pencil,
  Trash2,
  Check,
  X,
  Plus,
  Shield,
  ChevronDown,
  LogOut,
} from "lucide-react";
import { useSelena } from "@/lib/selena/store";
import type { ConversationSummary } from "@/lib/selena/client";
import { SectionLabel, timeAgoAr } from "./ui-bits";
import { USER_PAGES, ADMIN_PAGES } from "./pages/page-registry";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

// ═══════════════════════════════════════════════════════════════════
// HIDDEN_USER_PAGES — صفحات مخفية عن المستخدمين العاديين نهائيًا
// (أمر المالك 2026-10-19): «الوصلات» صفحة ميتة (واتساب/فيسبوك/تليجرام
// مش شغالين) فمش بتظهر لحد غير السوبر أدمن. الإخفاء هنا في التنقل —
// وطبقة pages.visibility بتتحكم في الباقي.
// ═══════════════════════════════════════════════════════════════════
const HIDDEN_USER_PAGES: string[] = ["connections"];

function groupConversations(convs: ConversationSummary[]): { label: string; items: ConversationSummary[] }[] {
  const pinned = convs.filter((c) => c.pinned);
  const rest = convs.filter((c) => !c.pinned);
  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  const yesterdayStart = dayStart.getTime() - 86_400_000;
  const weekStart = dayStart.getTime() - 7 * 86_400_000;

  const groups: { label: string; items: ConversationSummary[] }[] = [];
  const buckets: Record<string, ConversationSummary[]> = {
    اليوم: [],
    امبارح: [],
    "آخر ٧ أيام": [],
    أقدم: [],
  };
  for (const c of rest) {
    const t = new Date(c.updatedAt).getTime();
    if (!Number.isFinite(t)) {
      buckets["أقدم"].push(c);
      continue;
    }
    if (t >= dayStart.getTime()) buckets["اليوم"].push(c);
    else if (t >= yesterdayStart) buckets["امبارح"].push(c);
    else if (t >= weekStart) buckets["آخر ٧ أيام"].push(c);
    else buckets["أقدم"].push(c);
  }
  if (pinned.length) groups.push({ label: "مثبتة 📌", items: pinned });
  for (const [label, items] of Object.entries(buckets)) {
    if (items.length) groups.push({ label, items });
  }
  return groups;
}

function ConversationRow({ conv }: { conv: ConversationSummary }) {
  const activeId = useSelena((s) => s.activeConversationId);
  const selectConversation = useSelena((s) => s.selectConversation);
  const renameConversation = useSelena((s) => s.renameConversation);
  const togglePin = useSelena((s) => s.togglePinConversation);
  const deleteConversation = useSelena((s) => s.deleteConversation);
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(conv.title);
  const active = activeId === conv.id;

  if (renaming) {
    return (
      <div className="flex items-center gap-1 rounded-xl border border-violet-400/40 bg-sl-surface2 px-2 py-1.5">
        <input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              void renameConversation(conv.id, draft);
              setRenaming(false);
            } else if (e.key === "Escape") {
              setRenaming(false);
            }
          }}
          aria-label="اسم المحادثة الجديد"
          className="min-w-0 flex-1 bg-transparent px-1 py-1.5 text-sm text-sl-ink outline-none"
        />
        <button
          type="button"
          aria-label="تأكيد الاسم"
          onClick={() => {
            void renameConversation(conv.id, draft);
            setRenaming(false);
          }}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-emerald-300 hover:bg-white/10"
        >
          <Check className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label="إلغاء"
          onClick={() => {
            setDraft(conv.title);
            setRenaming(false);
          }}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-sl-dim hover:bg-white/10"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "group/row relative flex items-center rounded-xl border transition-colors",
        active
          ? "border-violet-400/50 bg-sl-surface2"
          : "border-transparent hover:border-sl-line hover:bg-sl-surface/60"
      )}
    >
      <button
        type="button"
        onClick={() => void selectConversation(conv.id)}
        aria-label={`فتح محادثة: ${conv.title}`}
        className="flex min-w-0 flex-1 flex-col items-start gap-0.5 px-3 py-2.5 text-start"
      >
        <span className="w-full truncate text-sm font-semibold text-sl-ink">
          {conv.pinned ? "📌 " : ""}
          {conv.mode === "work" ? "💼 " : "⚡ "}
          {conv.title}
        </span>
        <span className="text-[11px] text-sl-dim">{timeAgoAr(conv.updatedAt)}</span>
      </button>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="خيارات المحادثة"
            className="me-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-sl-dim opacity-0 transition-opacity hover:bg-white/10 focus-visible:opacity-100 group-hover/row:opacity-100"
          >
            <MoreVertical className="h-4 w-4" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" side="bottom" className="w-40 border-sl-line bg-sl-surface text-sl-ink">
          <DropdownMenuItem
            onClick={() => {
              setDraft(conv.title);
              setRenaming(true);
            }}
            className="cursor-pointer"
          >
            <Pencil className="h-4 w-4" aria-hidden="true" />
            إعادة التسمية
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => void togglePin(conv.id, !conv.pinned)}
            className="cursor-pointer"
          >
            {conv.pinned ? (
              <PinOff className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Pin className="h-4 w-4" aria-hidden="true" />
            )}
            {conv.pinned ? "إلغاء التثبيت" : "تثبيت"}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => void deleteConversation(conv.id)}
            className="cursor-pointer text-red-300 focus:text-red-200"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            حذف
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function SideNavItem({
  icon,
  label,
  badge,
  onClick,
  active,
}: {
  icon: string;
  label: string;
  badge?: number | string;
  onClick: () => void;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-violet-400",
        active
          ? "bg-violet-400/15 text-sl-ink"
          : "text-sl-dim hover:bg-white/5 hover:text-sl-ink"
      )}
    >
      <span aria-hidden="true" className="w-5 text-center text-base">{icon}</span>
      <span className="flex-1 text-start">{label}</span>
      {typeof badge === "number" && badge > 0 ? (
        <span className="sl-grad-bg rounded-full px-2 py-0.5 text-[10px] font-bold text-white">
          {badge}
        </span>
      ) : typeof badge === "string" && badge ? (
        <span className="rounded-full border border-amber-400/40 bg-amber-400/15 px-2 py-0.5 text-[10px] font-bold text-amber-200">
          {badge}
        </span>
      ) : null}
    </button>
  );
}

/** قسم صفحات قابل للطي.
 * PRODUCT-2026-10-31: forceOpen أثناء البحث — قسم «الإدارة»
 * (مطوي افتراضيًا) كان يخفي نتائج البحث عنه، فيظن المستخدم أن
 * الصفحة غير موجودة. أثناء البحث يُجبر القسمان على الفتح. */
function PagesSection({
  title,
  pages,
  defaultOpen = true,
  forceOpen = false,
}: {
  title: string;
  pages: { id: string; labelAr: string; icon: string }[];
  defaultOpen?: boolean;
  forceOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const isOpen = forceOpen || open;
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={isOpen}
        className="flex w-full items-center gap-1.5 px-2 pb-1 pt-3 text-[11px] font-extrabold uppercase tracking-wide text-sl-dim/80 transition-colors hover:text-sl-dim"
      >
        <ChevronDown
          className={cn("h-3.5 w-3.5 transition-transform", !isOpen && "-rotate-90")}
          aria-hidden="true"
        />
        {title}
        <span className="ms-auto text-[10px] font-bold text-sl-dim/60">{pages.length}</span>
      </button>
      {isOpen ? (
        <div className="flex flex-col gap-0.5">
          {pages.map((p) => (
            <SideNavItem key={p.id} icon={p.icon} label={p.labelAr} onClick={() => handleLocalAction(p.id)} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function handleLocalAction(id: string) {
  const openPage = useSelena.getState().openPage;
  const openOverlay = useSelena.getState().openOverlay;
  const setLiveOpen = useSelena.getState().setLiveOpen;
  if (id === "settings-hub") {
    openOverlay("settings");
    return;
  }
  if (id === "live") {
    setLiveOpen(true);
    return;
  }
  openPage(id);
}

/** زرار تبديل الثيم (شمس/قمر) — ISO-LOGIN 20261005: اتنقل من الهيدر
 *  لقايمة الأساسيات بأمر المالك («احطها كزرار في قائمة جانبية، زرار
 *  كده شمس وزرار قمر… من مكانه الأساسي»). */
function ThemeNavItem() {
  const theme = useSelena((s) => s.theme);
  const toggleTheme = useSelena((s) => s.toggleTheme);
  const isDark = theme === "dark";
  return (
    <SideNavItem
      icon={isDark ? "☀️" : "🌙"}
      label={isDark ? "الوضع النهاري" : "الوضع الليلي"}
      onClick={toggleTheme}
    />
  );
}

export function ConversationsSidebar() {
  const conversations = useSelena((s) => s.conversations);
  const loading = useSelena((s) => s.conversationsLoading);
  const newConversation = useSelena((s) => s.newConversation);
  const user = useSelena((s) => s.user);
  const capabilities = useSelena((s) => s.capabilities);
  const chatMode = useSelena((s) => s.chatMode);
  const openPage = useSelena((s) => s.openPage);
  // AUDIT-FRONTEND (2026-10-31): روابط العرض/الوضع/المكتبة/الخروج كانت
  // يتيمة أو غائبة — انظر قسم «الأساسيات» أدناه.
  const view = useSelena((s) => s.view);
  const setView = useSelena((s) => s.setView);
  const setChatMode = useSelena((s) => s.setChatMode);
  const setSidebarOpen = useSelena((s) => s.setSidebarOpen);
  const logout = useSelena((s) => s.logout);

  // B5-PATCH (٤): محادثات التجربة الحالية بس (سريع/شغل). محادثات
  // الشات العادي القديمة (mode "chat") بتظهر مع السريع — خليفة
  // التجربة — بلا فقد بيانات المستخدم.
  const modeConvs = useMemo(
    () =>
      conversations.filter((c) =>
        chatMode === "work"
          ? c.mode === "work"
          : c.mode === "fast" || c.mode === "chat"
      ),
    [conversations, chatMode]
  );
  const groups = useMemo(() => groupConversations(modeConvs), [modeConvs]);
  const isAdmin = user?.role === "admin" || user?.role === "superadmin";
  // FIX-B3 (B-13): شارة «قدرات المنصة» = عدد الميثودز الفعلية —
  // مش رقم capabilities (ميثود+باراميتر) اللي كان بيوهم بـ82 مقابل 39.
  const capCount = capabilities?.methods.length ?? 0;

  // B5-PATCH (٦) — رؤية الصفحات: المخفي مش في التنقل للمستخدم العادي
  // (والأدمن العادي كمان) — السوبر أدمن بس شايف المخفي (إدارة/اختبار).
  const hiddenPages = useSelena((s) => s.hiddenPages);
  const isSuperAdmin = user?.role === "superadmin";
  const visibleUserPages = useMemo(
    () =>
      // SIDEBAR-AUDIT-FIX — «الوصلات» كانت محجوبة عن السوبر أيضًا
      // رغم أن تعليق HIDDEN_USER_PAGES يقول إنها «مش بتظهر لحد
      // غير السوبر أدمن»: الفرع كان يطبّق الحجب على الكل. الآن
      // السوبر يرى كل صفحات المستخدم (ومنها الوصلات — خلفيتها
      // GET /api/providers/custom-endpoints أثبتت حيًا أنها ترجع
      // مزودات حقيقية)، والعادي والأدمن العادي ما زالا محجوبين.
      isSuperAdmin
        ? USER_PAGES
        : USER_PAGES.filter((p) => !hiddenPages.includes(p.id) && !HIDDEN_USER_PAGES.includes(p.id)),
    [hiddenPages, isSuperAdmin]
  );
  const visibleAdminPages = useMemo(
    () =>
      isSuperAdmin
        ? ADMIN_PAGES
        : ADMIN_PAGES.filter((p) => !hiddenPages.includes(p.id)),
    [hiddenPages, isSuperAdmin]
  );

  // PRODUCT-2026-10-31: بحث الصفحات — القائمة تعرض 75 صفحة في
  // قائمتين مسطحتين بلا بحث، فالصفحات المدفونة (بحث/قارئ/مختبرات…)
  // لا تُكتشف إلا بالتمرير. البحث يطابق الاسم العربي أو الـid،
  // ويقتصر على الصفحات (المحادثات لا تتأثر)، وبدون نص يعود السلوك
  // القديم تمامًا (نفس القوائم ونفس حالة الطي الافتراضية).
  const [pageQuery, setPageQuery] = useState("");
  const pageNeedle = pageQuery.trim().toLowerCase();
  const matchPage = (p: { id: string; labelAr: string }) =>
    !pageNeedle ||
    p.labelAr.toLowerCase().includes(pageNeedle) ||
    p.id.toLowerCase().includes(pageNeedle);
  const searchedUserPages = useMemo(
    () => visibleUserPages.filter(matchPage),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visibleUserPages, pageNeedle]
  );
  const searchedAdminPages = useMemo(
    () => visibleAdminPages.filter(matchPage),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visibleAdminPages, pageNeedle]
  );
  // غير الأدمن لا يرى قسم الإدارة أصلًا، فلا يُحتسب في العداد.
  const searchedTotal = searchedUserPages.length + (isAdmin ? searchedAdminPages.length : 0);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* الشعار + زر محادثة جديدة (الوضع الحالي) */}
      <div className="px-3">
        <div className="flex items-center gap-2.5 py-3">
          {/* v25 — علامة سيلينا الذهبية الشفافة (SVG فيكتور حاد للسايدبار) */}
          <img
            src="/brand/logo-transparent.svg"
            alt="شعار سيلينا"
            width={36}
            height={36}
            className="h-9 w-9 shrink-0 rounded-xl object-contain select-none"
          />
          <span className="sl-grad-text text-xl font-extrabold">سيلينا</span>
          <span className="ms-auto rounded-full border border-sl-line px-2 py-0.5 text-[10px] font-bold text-sl-dim">
            {chatMode === "work" ? "💼 شغل" : "⚡ سريع"}
          </span>
        </div>
        <button
          type="button"
          onClick={newConversation}
          className="sl-grad-bg flex h-11 w-full items-center justify-center gap-2 rounded-xl text-sm font-bold text-white shadow-[0_4px_20px_var(--sl-glow)] transition-transform hover:scale-[1.02] focus-visible:outline-2 focus-visible:outline-white"
          aria-label={chatMode === "work" ? "محادثة شغل جديدة" : "محادثة سريعة جديدة"}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          {chatMode === "work" ? "محادثة شغل جديدة" : "محادثة سريعة جديدة"}
        </button>
      </div>

      {/* المحادثات + كل صفحات المنصة */}
      <nav
        aria-label="المحادثات وصفحات المنصة"
        className="slim-scroll mt-3 min-h-0 flex-1 overflow-y-auto px-3 pb-2"
      >
        {loading ? (
          <div className="flex flex-col gap-2 px-1 pt-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-14 rounded-xl bg-white/5" />
            ))}
          </div>
        ) : groups.length === 0 ? (
          <p className="px-2 pt-3 text-xs leading-6 text-sl-dim">
            مفيش محادثات {chatMode === "work" ? "شغل" : "سريعة"} لسه — ابدأ واحدة جديدة.
          </p>
        ) : (
          groups.map((g) => (
            <div key={g.label}>
              <SectionLabel>{g.label}</SectionLabel>
              <div className="flex flex-col gap-0.5">
                {g.items.map((c) => (
                  <ConversationRow key={c.id} conv={c} />
                ))}
              </div>
            </div>
          ))
        )}

        {/* بحث الصفحات — فوق «الأساسيات» حتى لا يدفن تحت المحادثات */}
        <div className="px-1 pt-1">
          <label className="sr-only" htmlFor="selena-page-search">
            بحث في صفحات المنصة
          </label>
          <div className="relative">
            <input
              id="selena-page-search"
              type="search"
              value={pageQuery}
              onChange={(e) => setPageQuery(e.target.value)}
              placeholder="ابحث باسم الصفحة…"
              aria-label="بحث في صفحات المنصة"
              className="w-full rounded-xl border border-sl-line bg-sl-surface px-3 py-2.5 pe-9 text-sm text-sl-ink outline-none placeholder:text-sl-dim/70 focus-visible:outline-2 focus-visible:outline-violet-400"
            />
            {pageQuery ? (
              <button
                type="button"
                onClick={() => setPageQuery("")}
                aria-label="مسح البحث"
                className="absolute end-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-sl-dim hover:bg-white/10 hover:text-sl-ink"
              >
                ✕
              </button>
            ) : null}
          </div>
          {pageNeedle ? (
            <p className="px-2 pt-1.5 text-[11px] text-sl-dim">
              {searchedTotal > 0
                ? `${searchedTotal} صفحة مطابقة`
                : "مفيش صفحة مطابقة — جرّب كلمة تانية أو امسح البحث."}
            </p>
          ) : null}
        </div>

        {/* الأساسيات */}
        <div>
          <SectionLabel>الأساسيات</SectionLabel>
          <div className="flex flex-col gap-0.5">
            {/* HIDE 2026-10-19 (أمر المالك): صفحة المكتبة اتخفت من القايمة */}
            <SideNavItem icon="✨" label="قدرات المنصة" badge={capCount} onClick={() => useSelena.getState().openOverlay("rpc")} />
            {/* AUDIT-FRONTEND: «اكتشف قدرات سيلينا» — واجهة اكتشاف
                للمستخدم (بحث + تجربة في الشات)، بلا مصطلحات RPC/MCP خام. */}
            <SideNavItem icon="🧭" label="اكتشف قدرات سيلينا" onClick={() => openPage("discover")} />
            {/* AUDIT-FRONTEND: المكتبة — الـoverlay كان مركّبًا في
                AppShell بلا أي زر يفتحه (أُخفي من القائمة 2026-10-19
                فصار يتيمًا رغم أن مساره /selena/api/library حي). */}
            <SideNavItem icon="📚" label="المكتبة" onClick={() => useSelena.getState().openOverlay("library")} />
            {/* C21 (2026-11-09): خريطة الذاكرة — استعادة مدخل nav-starmap
                اللي كان موجود قبل الدمج؛ الـhash بيفتح Webapp shell
                (صفحة Starmap) عبر page.tsx. لا يحرّك أي زر موجود. */}
            {isSuperAdmin ? <SideNavItem icon="🗺️" label="خريطة الذاكرة" onClick={() => { useSelena.getState().setSidebarOpen(false); window.location.hash = "#/starmap"; }} /> : null}
            {/* AUDIT-FRONTEND: تبديل الشات/المهام — view=tasks كان
                يُحفظ ويُستعاد من آخر جلسة لكن لا يرندره شيء؛ الآن
                AppShell يرندر TasksView وهذان الزران يبدّلان العرض. */}
            <SideNavItem
              icon="💬"
              label="الشات"
              active={view === "chat"}
              onClick={() => {
                setView("chat");
                setSidebarOpen(false);
              }}
            />
            <SideNavItem
              icon="📋"
              label="المهام"
              active={view === "tasks"}
              onClick={() => {
                setView("tasks");
                setSidebarOpen(false);
              }}
            />
            {/* AUDIT-FRONTEND: تبديل السريع/الشغل — لم يكن له أي زر
                في الهيكل: FastHero وقوائم السريع لا يصل إليها أحد إلا
                عبر استعادة آخر جلسة، ولا عودة منها إلا عبر صفحتي
                البتكس/الجدول. المبدّل هنا يعيد الوضعين للتنقل. */}
            {/* HIDE-QUICK-CHAT (2026-11-09): مبدّل السريع/الشغل للسوبر
                أدمن فقط — المستخدم العادي دائمًا في وضع الشغل ولا يرى
                المبدّل أصلًا. */}
            {isSuperAdmin ? (
              <div
              role="group"
              aria-label="تبديل وضع المحادثة"
              className="flex items-center gap-1 rounded-xl bg-white/5 p-1"
            >
              {([
                { id: "fast" as const, label: "⚡ سريع" },
                { id: "work" as const, label: "💼 شغل" },
              ]).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={chatMode === m.id}
                  onClick={() => void setChatMode(m.id)}
                  className={cn(
                    "flex-1 rounded-lg px-2 py-2 text-xs font-bold transition-colors",
                    chatMode === m.id
                      ? "sl-grad-bg text-white"
                      : "text-sl-dim hover:text-sl-ink"
                  )}
                >
                  {m.label}
                </button>
              ))}
              </div>
            ) : null}
            <SideNavItem icon="⚙️" label="الإعدادات" onClick={() => useSelena.getState().openOverlay("settings")} />
            <ThemeNavItem />
            {isAdmin ? <SideNavItem icon="🛡" label="إعدادات الأدمن" onClick={() => openPage("admin-hub")} /> : null}
            {/* SCREEN-IN-SELENA (2026-11-09): الشاشة للسوبر أدمن بس
                (المالك) — مستخدم عادي ميشوفش العنصر ده أصلًا. */}
            {isSuperAdmin ? <SideNavItem icon="🖥️" label="الشاشة" onClick={() => useSelena.getState().setScreenOpen(true)} /> : null}
          </div>
        </div>

        {/* صفحاتي — كل صفحات المنصة (زي ما هي مرتبة) — المخفي للسوبر أدمن بس */}
        <PagesSection title="صفحاتي" pages={searchedUserPages} forceOpen={Boolean(pageNeedle)} />

        {/* الإدارة — للأدمن بس (المخفي للسوبر أدمن بس) */}
        {isAdmin ? <PagesSection title="الإدارة" pages={searchedAdminPages} defaultOpen={false} forceOpen={Boolean(pageNeedle)} /> : null}
      </nav>

      {/* بطاقة المستخدم الصغيرة (بدل دايرة البروفايل) */}
      <div className="border-t border-sl-line px-3 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <button
          type="button"
          onClick={() => openPage("subscriptions")}
          className="flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-start transition-colors hover:bg-white/5"
          aria-label="حسابي والاشتراكات"
        >
          <span className="sl-grad-bg flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-extrabold text-white">
            {(user?.displayName ?? "ض").trim().charAt(0)}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-bold text-sl-ink">{user?.displayName || "ضيف"}</span>
            <span className="block truncate text-[11px] text-sl-dim">
              {isAdmin ? "أدمن · " : ""}
              {user?.plan ?? "free"}
            </span>
          </span>
          <Shield className="h-4 w-4 shrink-0 text-sl-dim" aria-hidden="true" />
        </button>
        {/* AUDIT-FRONTEND: تسجيل الخروج — كان متاحًا للمستخدم العادي
            في FloatingHeader اليتيم (غير مرندر) وصفحة الأدمن فقط؛
            الآن زر عام في الشريط الجانبي → POST /selena/api/auth/logout
            ثم /login عبر store.logout. */}
        <button
          type="button"
          onClick={() => void logout()}
          aria-label="تسجيل الخروج"
          className="mt-1 flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-start text-sm font-semibold text-red-300/90 transition-colors hover:bg-white/5 hover:text-red-200"
        >
          <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
          تسجيل الخروج
        </button>
      </div>
    </div>
  );
}
