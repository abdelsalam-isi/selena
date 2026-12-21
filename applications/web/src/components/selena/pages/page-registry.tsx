// ═══════════════════════════════════════════════════════════════════
// سجل صفحات المنصة (LAZY) — كل صفحة chunk مستقل بيتحمل عند الفتح بس:
// القايمة الجانبيه بتقرأ الميتاداتا من platform-pages (بدون كومبوننتات)،
// والكومبوننت بيتجاب dynamic وقت الفتح — ده اللي بيمنع OOM وقت البناء
// مع ٥٧+ صفحة (اتعلم من مشهد الـOOM في السندبوكس).
// ═══════════════════════════════════════════════════════════════════
"use client";

import { Component, useMemo, type ComponentType, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { Construction, RefreshCw } from "lucide-react";
import { PLATFORM_PAGES } from "@/lib/selena/platform-pages";
import { PageSkeleton } from "./page-kit";
import { useSelena } from "@/lib/selena/store";

// ═══ حاجز الأخطاء (أمر المالك: «الصفحة بتضغط على حاجة بجيبلك أخطاء
// كبيرة») — أي صفحة تنهار بتظهر بطاقة خطأ واضحة بدل ما التطبيق كله
// يموت. المستخدم يقدر يقفلها أو يعيد المحاولة وكمّل شغله عادي.
class PageErrorBoundary extends Component<
  { children: ReactNode; pageId: string },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error(`[page:${this.props.pageId}]`, error);
  }
  render() {
    if (this.state.error) {
      return <PageErrorCard pageId={this.props.pageId} error={this.state.error} onRetry={() => this.setState({ error: null })} />;
    }
    return this.props.children;
  }
}

function PageErrorCard({ pageId, error, onRetry }: { pageId: string; error: Error; onRetry: () => void }) {
  const closePage = useSelena((s) => s.closePage);
  return (
    <div className="flex h-full min-h-0 flex-col bg-sl-bg">
      <div className="flex items-center gap-3 border-b border-sl-line px-4 py-3">
        <span aria-hidden="true" className="text-2xl">⚠️</span>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-extrabold text-sl-ink">حصل خطأ في الصفحة</h1>
          <p className="text-xs text-sl-dim">الباقي شغال عادي — قفل الصفحة وكمّل</p>
        </div>
        <button
          type="button"
          onClick={onRetry}
          aria-label="إعادة المحاولة"
          className="flex h-10 w-10 items-center justify-center rounded-full border border-sl-line text-sl-dim hover:bg-white/10 hover:text-sl-ink"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={closePage}
          aria-label="إغلاق الصفحة"
          className="flex h-10 w-10 items-center justify-center rounded-full text-sl-dim hover:bg-white/10 hover:text-sl-ink"
        >
          ✕
        </button>
      </div>
      <div className="slim-scroll min-h-0 flex-1 overflow-y-auto p-4">
        <div className="mx-auto max-w-lg rounded-2xl border border-amber-300/25 bg-amber-300/5 p-4">
          <p className="text-sm font-bold text-amber-200">الصفحة «{pageId}» واجهت مشكلة في العرض</p>
          <pre dir="ltr" className="slim-scroll mt-2 max-h-48 overflow-auto rounded-xl bg-black/40 p-3 text-[11px] leading-5 text-red-300">
            {String(error?.message ?? error).slice(0, 600)}
          </pre>
        </div>
      </div>
    </div>
  );
}

export interface PageEntry {
  id: string;
  component: ComponentType;
}

const AbdelsalamPage = dynamic(() => import("./abdelsalam"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const AccountPage = dynamic(() => import("./account"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const AdminHubPage = dynamic(() => import("./admin-hub"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const SurveyInboxPage = dynamic(() => import("./survey-inbox"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const SurveyRepliesPage = dynamic(() => import("./survey-replies"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const AllchatsPage = dynamic(() => import("./allchats"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const AnalyticsPage = dynamic(() => import("./analytics"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const AudioPage = dynamic(() => import("./audio"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const AuditPage = dynamic(() => import("./audit"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
// v25 — الهوية البصرية الكاملة (لوحة الهوية: ١٣ نسخة + ألوان + خطوط + وردمارك)
const BrandIdentityPage = dynamic(() => import("./brand-identity"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
// V29 — جرد القدرات بأرقام موثقة المصدر (أمر المالك نقطة ٢٣)
const CapabilityAuditPage = dynamic(() => import("./capability-audit"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
// ISO-LOGIN (2026-10-05) — محرر شروط الاستخدام (سوبر أدمن)
const TermsAdminPage = dynamic(() => import("./terms-admin"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const AboutAdminPage = dynamic(() => import("./about-admin"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const ChannelsPage = dynamic(() => import("./channels"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const ChannelsLinkPage = dynamic(() => import("./channels-link"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const ConfigPage = dynamic(() => import("./config"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const ConnectionsPage = dynamic(() => import("./connections"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const CreditsPage = dynamic(() => import("./credits"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
// API-SERVER (2026-10-17) — صفحة المطوّرين: مفاتيح الـAPI + توثيق + MCB
const DeveloperPage = dynamic(() => import("./developer"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const CronPage = dynamic(() => import("./cron"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const EngineRoomPage = dynamic(() => import("./engine-room"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const EnginesAdminPage = dynamic(() => import("./engines-admin"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const EnvPage = dynamic(() => import("./env"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const FeaturesPage = dynamic(() => import("./features"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const FilesPage = dynamic(() => import("./files"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const GitPage = dynamic(() => import("./git"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const GithubPage = dynamic(() => import("./github"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
// V28 — ربط الحسابات + المهام المجدولة + الساندبوكس (صفحات المستخدم الحقيقية)
const IntegrationsPage = dynamic(() => import("./integrations"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const ScheduledPage = dynamic(() => import("./scheduled"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const SandboxPage = dynamic(() => import("./sandbox"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
// V29 — بانى الجدول الرياضي (نقاط 58-64)
const WorkoutPage = dynamic(() => import("./workout"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const JevLabPage = dynamic(() => import("./jev-lab"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const KanbanPage = dynamic(() => import("./kanban"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const LearningPage = dynamic(() => import("./learning"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const LogsPage = dynamic(() => import("./logs"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const McpPage = dynamic(() => import("./mcp"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const MemoryPage = dynamic(() => import("./memory"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const GoalsPage = dynamic(() => import("./goals"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const ModelCatalogPage = dynamic(() => import("./model-catalog"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
// IDEA2-SURFACE (2026-11-06, Option A): صفحة وكيل الكتالوج (إدارية)
const CatalogAgentPage = dynamic(() => import("./catalog-agent"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
// FREEMODELS-2026-10-08 — صفحة الموديلات المجانية (زرار مستقل في الكتالوج)
const FreeModelsPage = dynamic(() => import("./free-models"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const ModelManagerPage = dynamic(() => import("./model-manager"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const ModelMapPage = dynamic(() => import("./model-map"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const ModelsPage = dynamic(() => import("./models"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const MyfilesPage = dynamic(() => import("./myfiles"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
// T2-BUILD-SESSIONS — جلسات هيرمس الحقيقية للمستخدم العادي
const MySessionsPage = dynamic(() => import("./my-sessions"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
// V2-BUILD — فيديوهات الشرح (تكامل video-forge من سيلينا)
const VideoLecturesPage = dynamic(() => import("./video-lectures"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
// V2-BUILD — أدوات الجلسة: الخمسة أفعال النائمة لها باك-إند حقيقي (rpc-registry)
const SessionToolsPage = dynamic(() => import("./session-tools"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const OverviewPage = dynamic(() => import("./overview"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const PaymentsPage = dynamic(() => import("./payments"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const DocsPage = dynamic(() => import("./docs"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const DiscoverPage = dynamic(() => import("./discover"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const CapabilityCenterPage = dynamic(() => import("./capability-center"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const BotsPage = dynamic(() => import("./bots"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const AgentsRoomPage = dynamic(() => import("./agents-room"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const GroupsPage = dynamic(() => import("./groups"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const PairingPage = dynamic(() => import("./pairing"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const PetsPage = dynamic(() => import("./pets"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const PlansPage = dynamic(() => import("./plans"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
// PARITY-B4 (Task 2-c): PluginsPage رجعت — النسخة الجديدة HERMES-FIRST
// موصّلة بمسارات هيرمس الحقيقية (hub/catalog/install/consent/visibility/
// plugin-providers/memory-providers) — مش أعلام feature-flags الوهمية القديمة.
const PluginsPage = dynamic(() => import("./plugins"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const PricingPage = dynamic(() => import("./pricing"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const ProfilesPage = dynamic(() => import("./profiles"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const ProviderStatusPage = dynamic(() => import("./provider-status"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const LocalModelsPage = dynamic(() => import("./local-models"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const WorkspacesPage = dynamic(() => import("./workspaces"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const FinancePage = dynamic(() => import("./finance"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const ReaderPage = dynamic(() => import("./reader"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const SearchCenterPage = dynamic(() => import("./search-center"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const SessionsPage = dynamic(() => import("./sessions"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
// B5-PATCH (٥) — إظهار الصفحات للمستخدمين (سوبر أدمن)
const ShowPagesPage = dynamic(() => import("./show-pages"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const SkillsPage = dynamic(() => import("./skills"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
// B6P6 — صفحة النظام: سطح عمليات هيرمس الحقيقي (٩ أقسام)
const SystemPage = dynamic(() => import("./system"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const StatusPage = dynamic(() => import("./status"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const SubscriptionsPage = dynamic(() => import("./subscriptions"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const TasksMonitorPage = dynamic(() => import("./tasks-monitor"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const ThemesPage = dynamic(() => import("./themes"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const ToolsPage = dynamic(() => import("./tools"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const TopupPage = dynamic(() => import("./topup"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const UsagePage = dynamic(() => import("./usage"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const UsersPage = dynamic(() => import("./users"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const VisionLabPage = dynamic(() => import("./vision-lab"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const VoiceLabPage = dynamic(() => import("./voice-lab"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const WebagentPage = dynamic(() => import("./webagent"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });
const WebhooksPage = dynamic(() => import("./webhooks"), { ssr: false, loading: () => <PageSkeleton rows={5} /> });

const ALL_ENTRIES: PageEntry[] = [
  { id: "abdelsalam", component: AbdelsalamPage },
  { id: "account", component: AccountPage },
  { id: "admin-hub", component: AdminHubPage },
    // SURVEY-2026-11-04 — صندوق الاستطلاعات (إدارة) + ردود فريق سيلينا (مستخدم)
  { id: "survey-inbox", component: SurveyInboxPage },
  { id: "survey-replies", component: SurveyRepliesPage },
  { id: "allchats", component: AllchatsPage },
  { id: "analytics", component: AnalyticsPage },
  { id: "audio", component: AudioPage },
  { id: "audit", component: AuditPage },
  { id: "capability-audit", component: CapabilityAuditPage },
  // ISO-LOGIN (2026-10-05) — محرر شروط الاستخدام (سوبر أدمن)
  { id: "terms-admin", component: TermsAdminPage },
  { id: "about-admin", component: AboutAdminPage },
  { id: "channels", component: ChannelsPage },
  { id: "channels-link", component: ChannelsLinkPage },
  { id: "config", component: ConfigPage },
  // B6P6 — الدليل: دليل هيرمس الرسمي (نفس مصدر DocsPage هيرمس)
  { id: "docs", component: DocsPage },
  // AUDIT-FRONTEND (2026-10-31): سطح اكتشاف القدرات للمستخدم
  { id: "discover", component: DiscoverPage },
  // PHASE2-HUB: مركز القدرات — تجميع + بحث + ترقيم فوق الكتالوج الحي
  { id: "capability-center", component: CapabilityCenterPage },
  { id: "bots", component: BotsPage },
  { id: "agents-room", component: AgentsRoomPage },
  { id: "groups", component: GroupsPage },
  { id: "connections", component: ConnectionsPage },
  { id: "credits", component: CreditsPage },
  { id: "developer", component: DeveloperPage },
  { id: "cron", component: CronPage },
  { id: "engine-room", component: EngineRoomPage },
  { id: "engines-admin", component: EnginesAdminPage },
  { id: "env", component: EnvPage },
  { id: "features", component: FeaturesPage },
  { id: "files", component: FilesPage },
  { id: "git", component: GitPage },
  { id: "github", component: GithubPage },
  { id: "integrations", component: IntegrationsPage },
  { id: "scheduled", component: ScheduledPage },
  { id: "sandbox", component: SandboxPage },
  { id: "workout", component: WorkoutPage },
  { id: "jev-lab", component: JevLabPage },
  { id: "kanban", component: KanbanPage },
  { id: "learning", component: LearningPage },
  { id: "logs", component: LogsPage },
  { id: "mcp", component: McpPage },
  { id: "memory", component: MemoryPage },
  // Phase 2 (Selena like Muse): تبويب الأهداف — GOALS.md + صف Task دائم.
  { id: "goals", component: GoalsPage },
  { id: "model-catalog", component: ModelCatalogPage },
  { id: "catalog-agent", component: CatalogAgentPage },
  { id: "free-models", component: FreeModelsPage },
  { id: "model-manager", component: ModelManagerPage },
  { id: "model-map", component: ModelMapPage },
  { id: "models", component: ModelsPage },
  { id: "myfiles", component: MyfilesPage },
  { id: "my-sessions", component: MySessionsPage },
  { id: "session-tools", component: SessionToolsPage },
  { id: "video-lectures", component: VideoLecturesPage },
  { id: "overview", component: OverviewPage },
  // B6P6 — طلبات الربط: إدارة pairing الحقيقية من هيرمس
  { id: "pairing", component: PairingPage },
  { id: "payments", component: PaymentsPage },
  { id: "pets", component: PetsPage },
  { id: "plans", component: PlansPage },
  { id: "plugins", component: PluginsPage },
  { id: "pricing", component: PricingPage },
  { id: "profiles", component: ProfilesPage },
  { id: "provider-status", component: ProviderStatusPage },
  { id: "local-models", component: LocalModelsPage },
  { id: "brand-identity", component: BrandIdentityPage },
  { id: "workspaces", component: WorkspacesPage },
  { id: "finance", component: FinancePage },
  { id: "reader", component: ReaderPage },
  { id: "search-center", component: SearchCenterPage },
  { id: "sessions", component: SessionsPage },
  { id: "show-pages", component: ShowPagesPage },
  { id: "skills", component: SkillsPage },
  { id: "status", component: StatusPage },
  // B6P6 — النظام: عمليات المضيف/الذاكرة/المفاتيح/الهوكات/النقاط
  { id: "system", component: SystemPage },
  // PARITY-B4 (§2): صفحة Studio اتشالت من التنقل (أمر المالك — مش جزء
  // من المنتج). الملف studio.tsx لسه موجود (غير تدميري) لو رجع القرار.
  // { id: "studio", component: StudioPage },
  { id: "subscriptions", component: SubscriptionsPage },
  { id: "tasks-monitor", component: TasksMonitorPage },
  { id: "themes", component: ThemesPage },
  { id: "tools", component: ToolsPage },
  { id: "topup", component: TopupPage },
  { id: "usage", component: UsagePage },
  { id: "users", component: UsersPage },
  { id: "vision-lab", component: VisionLabPage },
  { id: "voice-lab", component: VoiceLabPage },
  { id: "webagent", component: WebagentPage },
  { id: "webhooks", component: WebhooksPage },
];

const COMPONENTS: Map<string, ComponentType> = new Map(
  ALL_ENTRIES.map((e) => [e.id, e.component])
);

export interface PageMeta {
  id: string;
  labelAr: string;
  icon: string;
  group: "user" | "admin";
  backend?: { service: string; path: string; method: string };
}

export const ALL_PAGES: PageMeta[] = PLATFORM_PAGES
  .filter((p) => p.kind !== "static")
  .map((p) => ({
    id: p.id,
    labelAr: p.labelAr,
    icon: p.icon,
    group: p.group,
    backend: p.backend,
  }));

export const USER_PAGES = ALL_PAGES.filter((p) => p.group === "user");
export const ADMIN_PAGES = ALL_PAGES.filter((p) => p.group === "admin");

/** الصفحات اللي عندها كومبوننت فعلي (للعدادات) */
export function pageAvailable(id: string): boolean {
  return COMPONENTS.has(id);
}

/** صفحة «قيد البناء» — fallback لأي id من غير كومبوننت
 *  EXECUTION-R8: the old text claimed for EVERY unbuilt id that "the
 *  backend is ready and the page agent is building it" — false for
 *  static catalog entries with no backend at all (e.g. "privacy",
 *  kind "static", no component, no backend). Now the claim appears
 *  only when the catalog entry actually declares a backend; otherwise
 *  the page honestly says it is not available yet. No privacy page
 *  was invented, and the catalog entry itself is left untouched. */
function UnderConstructionPage({ meta }: { meta: PageMeta | null }) {
  const hasBackend = Boolean(meta?.backend);
  return (
    <div className="flex h-full min-h-0 flex-col bg-sl-bg">
      <div className="flex items-center gap-3 border-b border-sl-line px-4 py-3 pt-[max(0.9rem,env(safe-area-inset-top))]">
        <span aria-hidden="true" className="text-2xl">{meta?.icon ?? "🚧"}</span>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-extrabold text-sl-ink">{meta?.labelAr ?? "صفحة"}</h1>
          <p className="text-xs text-sl-dim">
            {hasBackend ? "قيد البناء — وكيل الصفحات شغال عليها" : "غير متاحة حاليًا"}
          </p>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <Construction className="h-10 w-10 text-sl-dim" aria-hidden="true" />
        <p className="max-w-xs text-sm leading-6 text-sl-dim">
          {hasBackend
            ? "الصفحة دي مسجلة في كتالوج المنصة والباك-إند بتاعها جاهز — الواجهة بتتبني حاليًا وهتظهر قريب."
            : "الصفحة دي مسجلة في الكتالوج بس لسه ملهاش واجهة — ومش هيتعرض محتوى بديل لحد ما تتجهز فعلًا."}
        </p>
        {meta?.backend ? (
          <p dir="ltr" className="rounded-lg bg-black/30 px-3 py-1.5 font-mono text-[10px] text-sl-dim">
            {meta.backend.service} {meta.backend.method} {meta.backend.path}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** PRODUCT-2026-10-31 (مراجعة منتج، ملحق 4/1) — صفحتا إجراء بلا
 * كومبوننت: «live» و«settings-hub» مدخلان في الكتالوج لكن السايدبار
 * وحده يعترضهما (live → LiveView، settings-hub → SettingsView).
 * أي وصول آخر عبر openPage — مثل زر «إعداداتك» في features.tsx
 * (PageLinkBtn pageId="settings-hub") — كان يسقط على
 * UnderConstructionPage «غير متاحة حاليًا» رغم أن الوجهة موجودة.
 * هذه البطاقة تحوّل الطريق المسدود إلى إجراء واحد واضح يفتح
 * الوجهة الحقيقية ويغلق طبقة الصفحة. لا تغيّر أي سلوك للصفحات
 * ذات الكومبوننت، ولا تفتح شيئًا تلقائيًا عند العرض. */
function ActionPageCard({ pageId, meta }: { pageId: string; meta: PageMeta | null }) {
  const closePage = useSelena((s) => s.closePage);
  const openOverlay = useSelena((s) => s.openOverlay);
  const setLiveOpen = useSelena((s) => s.setLiveOpen);
  const isLive = pageId === "live";
  const title = meta?.labelAr ?? (isLive ? "الوضع الحي" : "الإعدادات");
  return (
    <div className="flex h-full min-h-0 flex-col bg-sl-bg">
      <div className="flex items-center gap-3 border-b border-sl-line px-4 py-3 pt-[max(0.9rem,env(safe-area-inset-top))]">
        <span aria-hidden="true" className="text-2xl">{meta?.icon ?? "⚙️"}</span>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-extrabold text-sl-ink">{title}</h1>
          <p className="text-xs text-sl-dim">{isLive ? "محادثة صوتية حية" : "إعدادات حسابك والمنصة"}</p>
        </div>
        <button
          type="button"
          onClick={closePage}
          aria-label="إغلاق الصفحة"
          className="flex h-10 w-10 items-center justify-center rounded-full text-sl-dim hover:bg-white/10 hover:text-sl-ink"
        >
          ✕
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="max-w-xs text-sm leading-6 text-sl-dim">
          {isLive
            ? "الوضع الحي بيفتح كطبقة مستقلة — اضغط الزر لفتحه."
            : "الإعدادات بتفتح كلوحة مستقلة — اضغط الزر لفتحها."}
        </p>
        <button
          type="button"
          onClick={() => {
            closePage();
            if (isLive) setLiveOpen(true);
            else openOverlay("settings");
          }}
          className="sl-grad-bg rounded-full px-5 py-2.5 text-sm font-bold text-white"
        >
          {isLive ? "فتح الوضع الحي" : "فتح الإعدادات"}
        </button>
      </div>
    </div>
  );
}

/** overlay الصفحة — بيرندر كومبوننت الصفحة النشطة داخل حاجز أخطاء */
export function PlatformPageOverlay({ pageId }: { pageId: string }) {
  const meta = useMemo(() => ALL_PAGES.find((p) => p.id === pageId) ?? null, [pageId]);
  // B5-PATCH (٦) — حارس الرؤية: صفحة مخفية مقفولة على غير السوبر أدمن
  // (نفس مصدر الحقيقة من السيرفر — مش إخفاء قوائم بس).
  const hiddenPages = useSelena((s) => s.hiddenPages);
  const role = useSelena((s) => s.user?.role);
  const pageHidden = hiddenPages.includes(pageId) && role !== "superadmin";
  // B7P1 (20261002) — حماية حقيقية لطبقة العرض: صفحات المجموعة الإدارية
  // مقفولة على غير الأدمن/السوبر أدمن — الوصول المباشر (زرّ قائمة/رابط
  // متقاطع/openPage) ما بيعرضش الكومبوننت أصلًا. مصدر الحقيقة = تقييم
  // الكتالوج group (نفس اللي الباكند بيفرضه على platform.call بالفعل).
  const isAdminPage = meta?.group === "admin";
  const isAdminRole = role === "admin" || role === "superadmin";
  if (pageHidden) {
    return <HiddenPageCard meta={meta} />;
  }
  if (isAdminPage && !isAdminRole) {
    return <AdminOnlyPageCard meta={meta} />;
  }
  // PRODUCT-2026-10-31: صفحتا إجراء بلا كومبوننت — لا تسقط على
  // «قيد البناء» أبدًا؛ البطاقة أعلاه توصّل للوجهة الحقيقية.
  // يبقى حارس الإخفاء/الأدمن أعلاه هو المتحكم أولًا.
  if (pageId === "live" || pageId === "settings-hub") {
    return <ActionPageCard pageId={pageId} meta={meta} />;
  }
  const Comp = COMPONENTS.get(pageId);
  if (Comp) {
    return (
      <PageErrorBoundary pageId={pageId}>
        {/* المرجع ثابت على مستوى الموديول — القاعدة مش بتفهم خريطة الكومبوننتات الثابتة */}
        {/* eslint-disable-next-line react-hooks/static-components */}
        <Comp />
      </PageErrorBoundary>
    );
  }
  return <UnderConstructionPage meta={meta} />;
}

/** B5-PATCH (٦) — صفحة مخفية (لغير السوبر أدمن): وصول مرفوض بوضوح */
function HiddenPageCard({ meta }: { meta: PageMeta | null }) {
  const closePage = useSelena((s) => s.closePage);
  return (
    <div className="flex h-full min-h-0 flex-col bg-sl-bg">
      <div className="flex items-center gap-3 border-b border-sl-line px-4 py-3">
        <span aria-hidden="true" className="text-2xl">🔒</span>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-extrabold text-sl-ink">{meta?.labelAr ?? "صفحة"}</h1>
          <p className="text-xs text-sl-dim">الصفحة دي مش متاحة دلوقتي</p>
        </div>
        <button
          type="button"
          onClick={closePage}
          aria-label="إغلاق الصفحة"
          className="flex h-10 w-10 items-center justify-center rounded-full text-sl-dim hover:bg-white/10 hover:text-sl-ink"
        >
          ✕
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <div className="sl-grad-bg flex h-16 w-16 items-center justify-center rounded-2xl text-3xl">🚫</div>
        <p className="max-w-xs text-sm leading-6 text-sl-dim">
          الصفحة دي اتخفت عن المستخدمين مؤقتًا من إدارة المنصة. لو محتاجها رجعها كلم السوبر أدمن.
        </p>
      </div>
    </div>
  );
}

/** B7P1 (20261002) — صفحة إدارية (لغير الأدمن): رفض واضح على طبقة العرض.
 * الواجهات البرمجية محمية بالفعل (platform.call allowlist-inversion +
 * فحص الدور لكل راوت محلي) — دي طبقة العرض بنفس مصدر الحقيقة. */
function AdminOnlyPageCard({ meta }: { meta: PageMeta | null }) {
  const closePage = useSelena((s) => s.closePage);
  return (
    <div className="flex h-full min-h-0 flex-col bg-sl-bg">
      <div className="flex items-center gap-3 border-b border-sl-line px-4 py-3">
        <span aria-hidden="true" className="text-2xl">🛡️</span>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-extrabold text-sl-ink">{meta?.labelAr ?? "صفحة"}</h1>
          <p className="text-xs text-sl-dim">صفحة إدارية — للإدارة بس</p>
        </div>
        <button
          type="button"
          onClick={closePage}
          aria-label="إغلاق الصفحة"
          className="flex h-10 w-10 items-center justify-center rounded-full text-sl-dim hover:bg-white/10 hover:text-sl-ink"
        >
          ✕
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <div className="sl-grad-bg flex h-16 w-16 items-center justify-center rounded-2xl text-3xl">⛔</div>
        <p className="max-w-xs text-sm leading-6 text-sl-dim">
          السطح ده من أسطح إدارة المنصة ومتاح لأدمن/سوبر أدمن بس. لو شايف ده غلط كلم الإدارة.
        </p>
      </div>
    </div>
  );
}
