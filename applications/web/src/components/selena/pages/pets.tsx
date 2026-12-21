// ═══════════════════════════════════════════════════════════════════
// صفحة الحيوان الأليف (البتكس 🐾) — أول صفحة RPC حقيقية (أمر المالك:
// «كمل RPC الباقي منها وتكون صفحات فعليه مش امر جيسون زي منتي عامل
// وابدا بالحيوان الاليف»). بتكس هيرمس: معرض + تبني + تسمية + حجم +
// مسح — على الإنتاج نداءات pet.* حقيقية عبر بوابة هيرمس، وفي المعاينة
// بتكس كامل الوظائف محليًا.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Heart, Pencil, Trash2, Power, PawPrint, MessageCircle } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { useSelena } from "@/lib/selena/store";
// V29-PET — petVisual من الموديول المشترك (نفس بيانات المعرض + النوع)
import { petVisual } from "@/lib/selena/pet-state";
import { PageFrame, RefreshBtn, SectionCard, StatCard, PreviewNote, EmptyState } from "./page-kit";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

interface PetEntry {
  slug: string;
  displayName: string;
  installed: boolean;
  curated?: boolean | null;
  generated?: boolean;
}
interface PetsPayload {
  preview?: boolean;
  gallery: { enabled: boolean; active: string; pets: PetEntry[] };
  info: { enabled: boolean; slug?: string | null; displayName?: string | null; scale?: number | null; [k: string]: unknown } | null;
  spritesheet?: { base64: string; mime: string; frameW: number | null; frameH: number | null; framesPerState: number | null; loopMs: number | null } | null;
  error?: string;
}

// عواطف الـdemo — عرض حي حتى من غير سبرايت (نفس خريطة pet-state المشتركة
// عبر petVisual المستوردة فوق — مفيش تكرار محلي)

/** عرض البتكس النشط — سبرايت حقيقي (كانفس) أو عواطف متحركة (معاينة) */
function ActivePetStage({ payload }: { payload: PetsPayload }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const info = payload.info;
  const slug = String(info?.slug ?? payload.gallery.active ?? "");
  const visual = petVisual(slug);
  const scale = typeof info?.scale === "number" ? info.scale : 1;
  const sheet = payload.spritesheet;

  // كانفس السبرايت (الإنتاج): إطارات متتالية من spritesheet
  useEffect(() => {
    if (!sheet?.base64 || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const img = new Image();
    let raf = 0;
    let alive = true;
    img.onload = () => {
      if (!alive) return;
      const fw = sheet.frameW || 48;
      const fh = sheet.frameH || 48;
      const frames = Math.max(1, Math.floor(img.width / fw));
      const loopMs = sheet.loopMs || 600;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const draw = (w: number, h: number) => {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const t = (performance.now() % loopMs) / loopMs;
        const frame = Math.floor(t * frames);
        ctx.clearRect(0, 0, w, h);
        ctx.imageSmoothingEnabled = false;
        const dw = fw * (h / fh) * scale;
        ctx.drawImage(img, frame * fw, 0, fw, fh, (w - dw) / 2, 0, dw, h);
        raf = requestAnimationFrame(() => draw(w, h));
      };
      const ro = new ResizeObserver((entries) => {
        const rect = entries[0]?.contentRect;
        if (rect) draw(rect.width, rect.height);
      });
      ro.observe(canvas.parentElement ?? canvas);
      return () => ro.disconnect();
    };
    img.src = `data:${sheet.mime};base64,${sheet.base64}`;
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
    };
  }, [sheet, scale]);

  if (!info?.enabled || !slug) {
    return (
      <div className="flex h-44 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-sl-line text-center">
        <PawPrint className="h-8 w-8 text-sl-dim" aria-hidden="true" />
        <p className="text-sm font-semibold text-sl-dim">مفيش حيوان أليف متبنّي حاليًا</p>
        <p className="text-xs text-sl-dim">اختار واحد من المعرض تحت وتبنّيه</p>
      </div>
    );
  }

  if (sheet?.base64) {
    return (
      <div className="relative flex h-44 items-center justify-center overflow-hidden rounded-2xl border border-sl-line bg-gradient-to-b from-violet-500/10 to-transparent">
        <div className="h-40 w-full">
          <canvas ref={canvasRef} className="h-full w-full" aria-label={`الحيوان الأليف النشط ${info.displayName ?? ""}`} />
        </div>
      </div>
    );
  }

  // وضع المعاينة — عواطف متحركة بتتنفس
  return (
    <div className="relative flex h-44 items-center justify-center overflow-hidden rounded-2xl border border-sl-line bg-gradient-to-b from-violet-500/10 to-transparent">
      <span
        aria-hidden="true"
        className="sl-breathe select-none text-8xl drop-shadow-[0_10px_25px_rgba(139,92,246,0.35)]"
        style={{ transform: `scale(${scale})` }}
      >
        {visual.emoji}
      </span>
      <span className="absolute bottom-3 rounded-full bg-black/30 px-3 py-1 text-[11px] font-bold text-sl-ink backdrop-blur-sm">
        {visual.moodAr}
      </span>
    </div>
  );
}

export default function PetsPage() {
  const user = useSelena((s) => s.user);
  const setChatMode = useSelena((s) => s.setChatMode);
  const closePage = useSelena((s) => s.closePage);
  // V29-PET — بروفايل البتكس في الشات (per-user في الداتابيز)
  const petProfile = useSelena((s) => s.petProfile);
  const loadPetProfile = useSelena((s) => s.loadPetProfile);
  const savePetProfile = useSelena((s) => s.savePetProfile);
  const [payload, setPayload] = useState<PetsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/selena/api/pets", { cache: "no-store" });
      const j = (await res.json()) as PetsPayload;
      setPayload(j);
    } catch {
      setPayload({
        gallery: { enabled: false, active: "", pets: [] },
        info: null,
        error: "تعذر تحميل البتكس",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    void loadPetProfile(); // V29-PET — بروفايل الشات يتجدد مع فتح الصفحة
  }, [load, loadPetProfile]);

  const act = async (body: Record<string, unknown>, label: string) => {
    setBusy(String(body.slug ?? body.action));
    try {
      const res = await fetch("/selena/api/pets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = (await res.json()) as PetsPayload & { error?: { message?: string } };
      if (!res.ok) throw new Error(j.error?.message ?? "الإجراء فشل");
      if (j.gallery) {
        setPayload((p) => ({ ...(p ?? j), gallery: j.gallery, info: j.info ?? p?.info ?? null, preview: j.preview }));
      }
      toast({ title: label });
    } catch (err) {
      toast({ title: "الإجراء فشل", description: (err as Error).message, variant: "destructive" });
    } finally {
      setBusy(null);
      setRenaming(null);
    }
  };

  const info = payload?.info;
  const activeSlug = String(info?.slug ?? payload?.gallery.active ?? "");
  const activeName = String(info?.displayName ?? "");
  const scale = typeof info?.scale === "number" ? info.scale : 1;
  const pets = payload?.gallery.pets ?? [];

  // أمر المالك: «المفروض يقول لي وظيفته بيعمل إيه وتوظفه على طول» —
  // زرار التوظيف: يفتح شات الشغل (فيه أداة pet_action) والنداء جاهز
  const hireInChat = () => {
    if (!activeSlug) return;
    setChatMode("work");
    closePage();
    window.dispatchEvent(
      new CustomEvent("selena:prefill", {
        detail: `شغّلي البتكس (${activeName || activeSlug}) في الشات — استخدمي pet_action وريّني شغله جنب الوكلاء.`,
      })
    );
    toast({ title: "البتكس اتوظّف في شات الشغل 🐾", description: "النداء جاهز في صندوق الكتابة — دوس إرسال" });
  };

  // ── V29-PET (نقطة ٤٠): «شغّل البتكس في الشات» — ملكية per-user ──
  // التفعيل بياخد البتكس النشط من المعرض (slug + اسمه + نوعه) ويحفظه
  // في بروفايل الشات الخاص بالمستخدم في الداتابيز (PetProfile).
  const chatPetEnabled = petProfile?.enabled ?? false;
  const chatPetSound = petProfile?.soundEnabled ?? false;
  const toggleChatPet = (enabled: boolean) => {
    const slug = activeSlug || petProfile?.petId || "neko-sleepy";
    void savePetProfile({
      enabled,
      petId: slug,
      petType: petVisual(slug).kind,
      name: activeName || petProfile?.name || "",
    });
    toast({
      title: enabled ? "البتكس بقى عايش في الشات 🐾" : "البتكس نام — متخفاتش 😴",
      description: enabled
        ? "حبابته فوق صندوق الكتابة بتقولك حالته لحظة بلحظة"
        : "تقدر توقظه من نفس السويتش في أي وقت",
    });
  };
  const toggleChatPetSound = (soundEnabled: boolean) => {
    if (!chatPetEnabled) return;
    void savePetProfile({ soundEnabled });
    toast({
      title: soundEnabled ? "صوت البتكس اتفتح 🔊" : "صوت البتكس اتقفل 🔇",
      description: soundEnabled
        ? "بيقول كلمة قصيرة بصوتك لما حالته تتغير — بصوت خافت"
        : "الحالات هتفضل ظاهرة من غير أي صوت",
    });
  };

  return (
    <PageFrame
      title="الحيوان الأليف"
      icon="🐾"
      subtitle="البتكس — صاحبك الافتراضي: تبنّيه، سمّيه، واكبّره زي ما تحب"
      actions={<RefreshBtn onClick={() => void load()} loading={loading} />}
    >
      <PreviewNote show={Boolean(payload?.preview)} />

      {payload?.error ? (
        <div className="mb-3 rounded-xl border border-amber-300/30 bg-amber-300/10 px-3 py-2 text-xs font-semibold text-amber-200">
          {payload.error}
        </div>
      ) : null}

      {/* البتكس النشط */}
      <div className="rounded-2xl border border-sl-line bg-sl-surface p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-extrabold text-sl-ink">
            <Heart className="h-4 w-4 text-rose-300" aria-hidden="true" />
            {activeSlug ? activeName || "بتكس نشط" : "مفيش بتكس نشط"}
          </h2>
          {info?.enabled ? (
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={hireInChat}
                className="h-8 gap-1.5 text-xs text-violet-300 hover:text-violet-200"
                aria-label="وظّف البتكس في شات الشغل"
                title="يفتح شات الشغل (فيه أداة pet_action) والنداء جاهز"
              >
                <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                وظّفه في الشات
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void act({ action: "disable" }, "البتكس نام — متخفاتش")}
                className="h-8 gap-1.5 text-xs text-sl-dim hover:text-sl-ink"
              >
                <Power className="h-3.5 w-3.5" aria-hidden="true" />
                إطفاء العرض
              </Button>
            </div>
          ) : null}
        </div>

        {loading && !payload ? (
          <div className="h-44 animate-pulse rounded-2xl bg-white/5" />
        ) : (
          <ActivePetStage payload={payload ?? { gallery: { enabled: false, active: "", pets: [] }, info: null }} />
        )}

        {info?.enabled && activeSlug ? (
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {/* الحجم */}
            <div className="rounded-xl border border-sl-line bg-sl-surface2 p-3">
              <p className="mb-2 text-xs font-bold text-sl-dim">
                حجم البتكس <span className="text-sl-ink">({scale.toFixed(1)}×)</span>
              </p>
              <Slider
                dir="ltr"
                value={[scale]}
                min={0.5}
                max={3}
                step={0.1}
                onValueChange={(v) => {
                  setPayload((p) =>
                    p ? { ...p, info: { ...p.info!, scale: v[0] } } : p
                  );
                }}
                onValueCommit={(v) => void act({ action: "scale", slug: activeSlug, scale: v[0] }, `الحجم بقى ${v[0].toFixed(1)}×`)}
                aria-label="حجم الحيوان الأليف"
              />
            </div>

            {/* التسمية + المسح */}
            <div className="flex flex-col gap-2 rounded-xl border border-sl-line bg-sl-surface2 p-3">
              {renaming === activeSlug ? (
                <div className="flex items-center gap-2">
                  <Input
                    autoFocus
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void act({ action: "rename", slug: activeSlug, name: renameDraft }, `اسمه الجديد: ${renameDraft}`);
                    }}
                    placeholder="الاسم الجديد…"
                    aria-label="اسم الحيوان الأليف الجديد"
                    className="h-9 bg-sl-bg text-sm"
                  />
                  <Button size="sm" className="h-9" onClick={() => void act({ action: "rename", slug: activeSlug, name: renameDraft }, `اسمه الجديد: ${renameDraft}`)}>
                    تم
                  </Button>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setRenaming(activeSlug);
                      setRenameDraft(activeName);
                    }}
                    className="h-9 gap-1.5 text-xs"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    إعادة التسمية
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void act({ action: "remove", slug: activeSlug }, "البتكس ساب البيت 👋")}
                    disabled={busy === activeSlug}
                    className="h-9 gap-1.5 border-red-400/30 text-xs text-red-300 hover:bg-red-400/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    مسح
                  </Button>
                </div>
              )}
              <p className="text-[11px] leading-5 text-sl-dim">
                البتكس عايش في بوابة هيرمس — ظاهر في جلسات الوكلاء على المنصة كلها.
              </p>
            </div>
          </div>
        ) : null}
      </div>

      {/* ── V29-PET (نقاط ٤٠-٤٢): تشغيل البتكس في الشات — per-user ── */}
      <div className="mt-4 rounded-2xl border border-violet-400/25 bg-violet-400/[0.05] p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-extrabold text-sl-ink">
            <MessageCircle className="h-4 w-4 text-violet-300" aria-hidden="true" />
            البتكس في الشات
          </h2>
          {chatPetEnabled ? (
            <span className="rounded-full border border-emerald-300/40 bg-emerald-300/10 px-2.5 py-1 text-[10px] font-bold text-emerald-200">
              شغال دلوقتي
            </span>
          ) : null}
        </div>
        <div className="flex flex-col gap-2">
          <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-xl border border-sl-line bg-sl-surface2 px-3 py-2.5">
            <span className="flex flex-col">
              <span className="text-[13px] font-bold text-sl-ink">شغّل البتكس في الشات</span>
              <span className="text-[10px] leading-4 text-sl-dim">
                حبابة فوق صندوق الكتابة بتقولك حالته: بيفكر… · شغال على مهمة · خلص! 🎉
              </span>
            </span>
            <Switch
              checked={chatPetEnabled}
              onCheckedChange={toggleChatPet}
              aria-label="شغّل البتكس في الشات"
            />
          </label>
          <label
            className={cn(
              "flex min-h-11 items-center justify-between gap-3 rounded-xl border border-sl-line bg-sl-surface2 px-3 py-2.5",
              chatPetEnabled ? "cursor-pointer" : "cursor-not-allowed opacity-50"
            )}
          >
            <span className="flex flex-col">
              <span className="text-[13px] font-bold text-sl-ink">صوت البتكس</span>
              <span className="text-[10px] leading-4 text-sl-dim">
                كلمة قصيرة بصوتك أنت (من إعدادات الصوت) لما حالته تتغير — خافتة
              </span>
            </span>
            <Switch
              checked={chatPetSound}
              onCheckedChange={toggleChatPetSound}
              disabled={!chatPetEnabled}
              aria-label="صوت البتكس"
            />
          </label>
        </div>
        <p className="mt-3 text-[11px] leading-5 text-sl-dim">
          البتكس بيتابع دورتك الحية بنفسه: «بيفكر…» وردك بيولد · «شغال على مهمة» وأداة بتتنفذ · «مستني مهمة في
          الخلفية» لما المهمة تدخل وقفة استكمال تلقائي · «خلص! 🎉» أول ما الرد يوصل · «حصل غلطة» لو حاجة فشلت — كله حالة حقيقية
          مش تمثيل، وأحداثه بتتمشي على نفس خط الأحداث (جاهزة لهرمس TUI).
        </p>
      </div>

      {/* إحصائيات */}
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="المعروضين" value={pets.length} hint="في البتكس" />
        <StatCard label="المثبّتين" value={pets.filter((p) => p.installed).length} />
        <StatCard label="النشط" value={info?.enabled ? 1 : 0} tone={info?.enabled ? "good" : "default"} hint={activeSlug ? undefined : "مفيش"} />
        <StatCard label="متبنّي من" value={user?.displayName ?? "ضيف"} />
      </div>

      {/* المعرض */}
      <SectionCard title="المعرض — تبنّى صاحبك الجديد">
        {pets.length === 0 ? (
          <EmptyState text="المعرض فاضي — البوابة ما رجعتش حيوانات. جرّب التحديث." icon="🐾" />
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
            {pets.map((p) => {
              const v = petVisual(p.slug);
              const active = p.slug === activeSlug;
              return (
                <button
                  key={p.slug}
                  type="button"
                  onClick={() => void act({ action: "select", slug: p.slug }, `تبنّيتي ${p.displayName} 🎉`)}
                  disabled={busy === p.slug}
                  aria-label={`تبنّي ${p.displayName}`}
                  className={cn(
                    "group flex flex-col items-center gap-2 rounded-2xl border p-4 text-center transition-all",
                    active
                      ? "border-violet-400/60 bg-violet-400/10 shadow-[0_0_20px_var(--sl-glow)]"
                      : "border-sl-line bg-sl-surface2 hover:border-violet-400/40 hover:bg-white/[0.06]",
                    busy === p.slug && "opacity-50"
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn("select-none text-5xl transition-transform", active ? "sl-breathe" : "group-hover:scale-110")}
                  >
                    {v.emoji}
                  </span>
                  <span className="text-sm font-extrabold text-sl-ink">{p.displayName}</span>
                  <span className="text-[10px] leading-4 text-sl-dim">
                    {active ? "بتكسك النشط ⭐" : p.installed ? "جاهز للتبنّي" : "ممكن تتبنّاه"}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </SectionCard>

      <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
        <strong className="text-sl-ink">إيه هو البتكس؟</strong> الحيوان الأليف (البِتكس) هو رفيقك الافتراضي في بوابة
        هيرمس: كائن متحرك (سبرايت بإطارات) عايش جنب الوكلاء — بتتبنّاه من المعرض، بتسمّيه بالاسم اللي يحبك،
        بتتحكم في حجمه، وممكن تمسحه أو تطفّي عرضه في أي وقت. اختيارك بيتخزن في إعدادات البروفايل وبيظهر في كل
        جلسات المنصة.
      </p>
    </PageFrame>
  );
}
