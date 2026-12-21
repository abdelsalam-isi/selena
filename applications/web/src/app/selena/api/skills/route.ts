import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser } from "@/lib/selena/auth";
import { gatewayCall } from "@/lib/selena/gateway";
import { isProdBackend } from "@/lib/selena/llm";

// ═══════════════════════════════════════════════════════════════════
// V26-9 — مسار المهارات: تعليم سيلينا مهارة لأي مستخدم + الكتالوج.
// GET  : { skills, stats: { total, active, userTaught }, batch? }
//        الإنتاج: dashboard /api/skills (لو فشل/404 → نكمل محليًا مع
//        علامة fallback). المعاينة: مهارات المستخدم الحقيقية فقط.
// POST : { name, trigger, instructions, example? } — name ٢-٨٠ حرف
//        وinstructions من ٢٠ حرف عشان تكون مهارة حقيقية.
// DELETE: حذف مهارة بتاعة المستخدم نفسه (محليًا فقط — بصحة أدناه).
//
// PARITY-B4 (المهام 2-b — مهارات الصفحة FULL DEEP PARITY):
// • POST — إصلاح عدم تطابق الجسم مع عقد هرمس: هرمس بيتوقع
//   { name, content, category } (skills_router.py POST /api/skills) —
//   كنا بنبعت { name, trigger, instructions, example } → المسار
//   الإنتاجي للتعليم كان مكسور (422). دلوقتي بنؤلف SKILL.md حقيقي
//   من حقول النموذج ونرسله زي ما هرمس عايزه، والأخطاء (400/422)
//   بتترجع بأمانة بنص هرمس.
// • GET ?offset= — تمرير مباشر لهرمس: تحميل الكتالوج على دفعات
//   (حد الـ300 الأصلي بقى «حمّل المزيد» صادق مش قصّ صامت).
// • GET ?skill_content=<name> — ممرّ محتوى: هرمس GET /api/skills/content
//   (مش admin-gated — نفس إذن /api/skills) لعارض SKILL.md لكل
//   المستخدمين. 404 → «المهارة دي ملهاش SKILL.md» بأمانة.
// • normSkill — بقى بيمرر usage + provenance (hub|bundled|agent)
//   بدل ما يشيلهم — الصفحة بتعRender «استُخدمت N مرة» + شارة المنشأ.
// • stats — أمانة الأعداد: لو الدفعة راجعة كاملة (count === limit)
//   يبقى الإجمالي مجهول (null → «غير متاح») مش رقم مُختلق. العدد
//   بيتعرف فعليًا لما آخر دفعة ترجع أقل من الحد.
// • DELETE — اتشال نداء DELETE /api/skills/{id} الوهمي (هرمس مالوش
//   مسار حذف أصلًا — كان بيروح لـ404 مضمون). الحذف محلي لمهاراتك
//   انت + ملاحظة صادقة لو المهارة كانت اترفعت لكتالوج هرمس.
// ═══════════════════════════════════════════════════════════════════

export const dynamic = "force-dynamic";

const SETTING_KEY = "skills.user_taught";

interface UserSkill {
  id: string;
  userId: string;
  name: string;
  trigger: string;
  instructions: string;
  example?: string;
  /** PARITY-B4: مصير الرفع — عشان الحذف يقول الحقيقة عن الكتالوج العام */
  mode?: "prod" | "queued" | "preview";
  createdAt: string;
}

interface OutSkill {
  id?: string;
  name: string;
  description?: string;
  category?: string;
  enabled?: boolean;
  mine?: boolean;
  trigger?: string;
  /** عدد مرات الاستخدام الفعلية من هرمس (activity_count) */
  usage?: number;
  /** المنشأ: hub (من المعرض) | bundled (مدمجة) | agent (موكيل/محلية) */
  provenance?: "hub" | "bundled" | "agent";
}

// ─── أدوات Setting ────────────────────────────────────────────────
async function readUserSkills(): Promise<UserSkill[]> {
  try {
    const row = await db.setting.findUnique({ where: { key: SETTING_KEY } });
    if (!row?.value) return [];
    const parsed = JSON.parse(row.value) as UserSkill[];
    return Array.isArray(parsed)
      ? parsed.filter(
          (s) => s && typeof s.name === "string" && typeof s.userId === "string"
        )
      : [];
  } catch {
    return [];
  }
}

async function writeUserSkills(list: UserSkill[]): Promise<void> {
  const value = JSON.stringify(list.slice(-300));
  await db.setting.upsert({
    where: { key: SETTING_KEY },
    update: { value },
    create: { key: SETTING_KEY, value },
  });
}

// ─── تطبيع متسامح لردود باك-إند الإنتاج ───────────────────────────
function normSkill(e: unknown): OutSkill | null {
  if (!e || typeof e !== "object") return null;
  const o = e as Record<string, unknown>;
  const name =
    (typeof o.name === "string" && o.name.trim()) ||
    (typeof o.title === "string" && o.title.trim()) ||
    "";
  if (!name) return null;
  // PARITY-B4 (P1): usage + provenance بيمروا زي ما هما — الصفحة
  // بتعرضهم (استُخدمت N مرة / مدمجة / من المعرض / موكيل).
  const usage =
    typeof o.usage === "number" && Number.isFinite(o.usage) ? o.usage : undefined;
  const prov = o.provenance;
  const provenance =
    prov === "hub" || prov === "bundled" || prov === "agent" ? prov : undefined;
  return {
    id: typeof o.id === "string" ? o.id : undefined,
    name,
    description: typeof o.description === "string"
      ? o.description
      : typeof o.desc === "string"
        ? o.desc
        : typeof o.summary === "string"
          ? o.summary
          : undefined,
    category: typeof o.category === "string" ? o.category : undefined,
    enabled: o.enabled === false ? false : o.enabled === true ? true : undefined,
    ...(usage !== undefined ? { usage } : {}),
    ...(provenance !== undefined ? { provenance } : {}),
  };
}

/** إحصائيات من رد الباك-إند لو موجودة (counts/total) */
function pickBackendCounts(d: Record<string, unknown>): { total?: number; active?: number } {
  const c = (d.counts ?? d.stats) as Record<string, unknown> | undefined;
  const num = (v: unknown): number | undefined =>
    typeof v === "number" && Number.isFinite(v) ? v : undefined;
  const total = num(c?.total) ?? num(d.total) ?? num(d.count);
  const active = num(c?.active) ?? num(c?.connected) ?? num(c?.enabled) ?? num(d.active);
  return { total, active };
}

/** استخراج نص خطأ المنبع (هرمس/FastAPI: detail نص أو مصفوفة validation) */
function upstreamMessage(data: unknown): string {
  if (!data || typeof data !== "object") return "";
  const d = data as Record<string, unknown>;
  if (typeof d.detail === "string") return d.detail;
  if (Array.isArray(d.detail)) {
    return d.detail
      .map((x) => {
        if (x && typeof x === "object") {
          const m = (x as Record<string, unknown>).msg;
          return typeof m === "string" ? m : "";
        }
        return "";
      })
      .filter(Boolean)
      .join(" · ");
  }
  if (typeof d.error === "string") return d.error;
  if (d.error && typeof d.error === "object") {
    const m = (d.error as Record<string, unknown>).message;
    if (typeof m === "string") return m;
  }
  return typeof d.message === "string" ? d.message : "";
}

// ─── PARITY-B4 (P0-1): تأليف SKILL.md من حقول نموذج التعليم ───────
// عقد هرمس (POST /api/skills): { name, content, category } — الـcontent
// هو نص SKILL.md كامل. بنركّب frontmatter + الأقسام العربية، والوصف
// أول سطر مشغول من التعليمات (مقصوص لـ160 حرف عشان فهرس البرومبت
// مضلعش — نفس فلسفة ميزانية الفهرس في PARITY-B3).
function composeSkillMd(fields: {
  name: string;
  trigger: string;
  instructions: string;
  example?: string;
}): string {
  const firstLine =
    fields.instructions
      .split("\n")
      .map((l) => l.trim())
      .find(Boolean) ?? "";
  const rawDesc = firstLine.length > 160 ? `${firstLine.slice(0, 157)}…` : firstLine;
  // اقتباس YAML مزدوج آمن (وصف فيه ":" مش بيكسر الـfrontmatter)
  const desc = `"${rawDesc.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

  const lines: string[] = [
    "---",
    `name: ${fields.name}`,
    `description: ${desc}`,
    "category: سيلينا",
    "---",
    "",
    `# ${fields.name}`,
    "",
    "## التعليمات",
    fields.instructions,
    "",
  ];
  if (fields.trigger) {
    lines.push("## متى تنفّذ؟", fields.trigger, "");
  }
  if (fields.example) {
    lines.push("## مثال", fields.example, "");
  }
  return lines.join("\n");
}

// ─── PARITY-B4 (P1-4): ممرّ محتوى مهارة (GET ?skill_content=name) ──
// هرمس GET /api/skills/content?name= (مش admin-gated — نفس إذن
// /api/skills) — عارض SKILL.md لكل المستخدمين المسجّلين.
async function getSkillContent(name: string, req: NextRequest): Promise<NextResponse> {
  const clean = name.trim().slice(0, 200);
  if (!clean) {
    return NextResponse.json(
      { error: { code: 400, message: "اسم المهارة مطلوب لجلب محتواها" } },
      { status: 400 }
    );
  }
  if (!isProdBackend()) {
    return NextResponse.json(
      {
        preview: true,
        error: {
          code: 501,
          message: "محتوى SKILL.md بيجي من كتالوج هرمس الحقيقي — متاح على الإنتاج بس",
        },
      },
      { status: 501 }
    );
  }
  const cookie = req.headers.get("cookie") ?? "";
  try {
    const res = await gatewayCall(
      "dashboard",
      "/api/skills/content",
      "GET",
      undefined,
      { name: clean },
      cookie
    );
    if (res.status === 404) {
      const detail = upstreamMessage(res.data);
      return NextResponse.json(
        {
          error: {
            code: 404,
            message: detail
              ? `المهارة دي ملهاش SKILL.md — ${detail}`
              : "المهارة دي ملهاش SKILL.md",
          },
        },
        { status: 404 }
      );
    }
    if (!res.ok) {
      const upstream = upstreamMessage(res.data);
      return NextResponse.json(
        {
          error: {
            code: 502,
            message: upstream
              ? `تعذر جلب SKILL.md من هرمس: ${upstream}`
              : "تعذر جلب SKILL.md من هرمس — جرّب تاني",
          },
        },
        { status: 502 }
      );
    }
    const d = (res.data ?? {}) as Record<string, unknown>;
    return NextResponse.json({
      preview: false,
      name: typeof d.name === "string" ? d.name : clean,
      content: typeof d.content === "string" ? d.content : "",
      path: typeof d.path === "string" ? d.path : "",
    });
  } catch {
    return NextResponse.json(
      { error: { code: 502, message: "مش قادر أوصل لهرمس دلوقتي — جرّب تاني" } },
      { status: 502 }
    );
  }
}

// ─── GET ──────────────────────────────────────────────────────────
export async function GET(req: NextRequest) {
  // V34 — بوابة دخول: كتالوج المهارات للمستخدمين المسجّلين بس
  const authUser = await resolveUser(req);
  if (!authUser.authenticated) {
    return NextResponse.json(
      { error: { code: 401, message: "سجّل الدخول الأول عشان تشوف مهارات المنصة" } },
      { status: 401 }
    );
  }

  // PARITY-B4 (P1-4): ممرّ محتوى مهارة واحدة — قبل الكتالوج
  const contentName = req.nextUrl.searchParams.get("skill_content");
  if (contentName !== null) {
    return getSkillContent(contentName, req);
  }

  const user = authUser;
  const mine = (await readUserSkills()).filter((s) => s.userId === user.userId);

  if (isProdBackend()) {
    const cookie = req.headers.get("cookie") ?? "";
    // V34 — الرد الكامل للكتالوج ٣.٦MB: كان بيعدي على حد قصّ الـgateway
    // → JSON.parse بيقع → القايمة بترجع فاضية بصمت مع fallback:false.
    // الداشبورد بيدعم limit/q/offset — بنطلب أول ٣٠٠ مهارة والبحث
    // بيتبعت من الفرونت لو المستخدم بيدور.
    // PARITY-B4 (P0-3): offset بيتمرر زي ما هو — «حمّل المزيد»
    // في الصفحة بيطلب الدفعات التالية بدل القصّ الصامت.
    const q = req.nextUrl.searchParams.get("q");
    const limit = Math.min(Math.max(Number(req.nextUrl.searchParams.get("limit")) || 300, 1), 1000);
    const offset = Math.max(Number(req.nextUrl.searchParams.get("offset")) || 0, 0);
    let backendSkills: OutSkill[] = [];
    let counts: { total?: number; active?: number } = {};
    let fallback = false;
    try {
      const res = await gatewayCall(
        "dashboard",
        "/api/skills",
        "GET",
        undefined,
        { limit, offset, ...(q ? { q } : {}) },
        cookie
      );
      // V34 — رد مقصوص أو غير محلّل = فشل بيانات مش نجاح فاضي
      if (res.ok && !res.truncated && res.data && typeof res.data === "object") {
        const d = res.data as Record<string, unknown>;
        const list: unknown[] = Array.isArray(d)
          ? (d as unknown[])
          : Array.isArray(d.items)
            ? (d.items as unknown[])
            : Array.isArray(d.skills)
              ? (d.skills as unknown[])
              : Array.isArray(d.results)
                ? (d.results as unknown[])
                : [];
        backendSkills = list
          .map(normSkill)
          .filter((s): s is OutSkill => Boolean(s));
        counts = pickBackendCounts(d);
        // رد سليم بس فاضي عند أول دفعة = مصدر غير مفهوم (fallback).
        // دفعة تالية فاضية (offset>0) = وصلنا لآخر الكتالوج — مش fallback.
        if (!backendSkills.length && !q && offset === 0) fallback = true;
      } else {
        fallback = true;
      }
    } catch {
      fallback = true;
    }

    if (!fallback) {
      // PARITY-B4 (P0-3 — أمانة الأعداد): الدفعة الكاملة (count === limit)
      // معناها إن فيه احتمال مهارات أكتر → الإجمالي/النشطة مجهولين
      // (null → «غير متاح» في الواجهة) — عمرنا ما بنقول رقم مُختلق.
      // آخر دفعة أقل من الحد → عرفنا العدد الحقيقي.
      const batchCount = backendSkills.length;
      const hasMore = batchCount === limit;
      const enabledCount = backendSkills.filter((s) => s.enabled !== false).length;
      const stats = {
        // V35 (§34): أرقام الباك-إند الأولًا لو رجّعها؛ وإلا العدد
        // الفعلي المُستنتج من اكتمال الدفعات بس
        total: counts.total ?? (q || hasMore ? null : offset + batchCount),
        active: counts.active ?? (q || hasMore ? null : enabledCount),
        userTaught: mine.length,
      };

      // مهارات المستخدم بتندمج في أول دفمة بس (offset=0) — الدفعات
      // التالية كتالوج صافي عشان الـoffset يفضل مضبوط. بنثبّت id
      // المحلي دايمًا عشان زر الحذف يلاقي المهارة في السجل المحلي.
      if (offset === 0) {
        const byName = new Map(backendSkills.map((s) => [s.name.trim().toLowerCase(), s]));
        for (const u of mine) {
          const existing = byName.get(u.name.trim().toLowerCase());
          if (existing) {
            existing.mine = true;
            existing.id = u.id;
            existing.trigger = u.trigger;
          } else {
            const merged: OutSkill = {
              id: u.id,
              name: u.name,
              description: u.instructions.slice(0, 160),
              mine: true,
              trigger: u.trigger,
            };
            backendSkills.push(merged);
            byName.set(u.name.trim().toLowerCase(), merged);
          }
        }
      }

      return NextResponse.json({
        preview: false,
        fallback: false,
        skills: backendSkills,
        batch: { offset, count: batchCount, limit, hasMore },
        stats,
      });
    }
    // الباك-إند رجّع 404/فشل → نكمل بالمحلي الحقيقي مع علامة fallback
  }

  // المعاينة (أو fallback الإنتاج) — مهارات المستخدم الحقيقية فقط
  const skills: OutSkill[] = mine.map<OutSkill>((u) => ({
    id: u.id,
    name: u.name,
    description: u.instructions.slice(0, 160),
    mine: true,
    trigger: u.trigger,
  }));
  return NextResponse.json({
    preview: true,
    fallback: isProdBackend() || undefined,
    skills,
    // V35 (§34): المعاينة = أرقام القايمة المعروضة نفسها (لا رقم مُختلق)
    stats: { total: skills.length, active: skills.length, userTaught: mine.length },
  });
}

// ─── POST — تعليم سيلينا مهارة (أي مستخدم مسجّل) ───────────────────
export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json(
      { error: { code: 401, message: "سجّل الدخول الأول عشان تعلّم سيلينا مهارة" } },
      { status: 401 }
    );
  }
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const name = String(body.name ?? "").trim();
  const trigger = String(body.trigger ?? "").trim();
  const instructions = String(body.instructions ?? "").trim();
  const example = String(body.example ?? "").trim().slice(0, 600) || undefined;

  if (name.length < 2 || name.length > 80) {
    return NextResponse.json(
      { error: { code: 400, message: "اسم المهارة لازم من ٢ لـ٨٠ حرف" } },
      { status: 400 }
    );
  }
  if (trigger && trigger.length > 200) {
    return NextResponse.json(
      { error: { code: 400, message: "الكلمات المفتاحية طويلة — خليها أقصر من ٢٠٠ حرف" } },
      { status: 400 }
    );
  }
  if (instructions.length < 20) {
    return NextResponse.json(
      { error: { code: 400, message: "التعليمات قصيرة أوي — اكتب ٢٠ حرف ع الأقل توضّح بالظبط شو سيلينا تعمل" } },
      { status: 400 }
    );
  }
  if (instructions.length > 4000) {
    return NextResponse.json(
      { error: { code: 400, message: "التعليمات طويلة — الحد ٤٠٠٠ حرف" } },
      { status: 400 }
    );
  }

  const userId = user.userId ?? "dev";
  const existing = await readUserSkills();
  if (existing.some((s) => s.userId === userId && s.name.toLowerCase() === name.toLowerCase())) {
    return NextResponse.json(
      { error: { code: 409, message: `علّمت سيلينا مهارة باسم «${name}» قبل كده` } },
      { status: 409 }
    );
  }

  // الإنتاج — PARITY-B4 (P0-1): تعليم حقيقي بعقد هرمس الصحيح:
  // POST /api/skills بجسم { name, content, category } — الـcontent
  // SKILL.md مؤلّف من حقول النموذج (composeSkillMd فوق).
  let mode: "prod" | "queued" | "preview" = "preview";
  if (isProdBackend()) {
    const cookie = req.headers.get("cookie") ?? "";
    const content = composeSkillMd({ name, trigger, instructions, example });
    try {
      const res = await gatewayCall(
        "dashboard",
        "/api/skills",
        "POST",
        { name, content, category: "سيلينا" },
        undefined,
        cookie
      );
      if (res.ok) {
        mode = "prod";
      } else if (res.status === 404 || res.status === 405) {
        // السطح مش موجود — نخزّن محليًا ونيجّل الرد بصراحة
        mode = "queued";
      } else {
        // رفض حقيقي من هرمس (400 تعارض اسم / 422 validation / …) —
        // بنرجّع نصه بأمانة وحالة الرفض نفسها، ممنوع ندّعي النجاح
        const upstream = upstreamMessage(res.data);
        const st = res.status >= 400 && res.status < 500 ? res.status : 502;
        return NextResponse.json(
          {
            error: {
              code: st,
              message: upstream
                ? `هرمس رفض المهارة (حالة ${res.status}): ${upstream}`
                : `تعذر تعليم المهارة على هرمس (حالة ${res.status}) — جرّب تاني`,
            },
          },
          { status: st }
        );
      }
    } catch {
      // الباك-إند مش متاح — تخزين محلي صادق بتصريح واضح
      mode = "queued";
    }
  }

  const entry: UserSkill = {
    id: crypto.randomUUID(),
    userId,
    name,
    trigger,
    instructions,
    example,
    mode,
    createdAt: new Date().toISOString(),
  };
  await writeUserSkills([...existing, entry]);

  // V2-BUILD: صراحة الاستدعاء — المهارة المعلمة لا تُستدعى من هنا مباشرة
  // ولا تُحقن في محرك سيلينا المحلي؛ تفعيلها الوحيد المحتمل هو تحفيز
  // ضمني داخل دور هرمس بعد فهرسة SKILL.md، ولا يوجد تأكيد فهرسة في الرد.
  const invokeNoteAr =
    "ملاحظة صادقة: المهارة لا تُستدعى من هذه الصفحة مباشرة ولا تُحقن في محرك سيلينا المحلي — جرّبها في دور هرمس (وضع الشغل) بذكر اسمها بعد فهرسة الكتالوج.";
  const messageAr =
    mode === "prod"
      ? `سيلينا اتعلمت مهارتك الجديدة على المنصة ✓ (اتنشرت SKILL.md في كتالوج هرمس). ${invokeNoteAr}`
      : mode === "queued"
        ? `مهارتك اتحفظت على حسابك — هتترفع لمحرك مهارات المنصة أول ما السطح يتفعل. ${invokeNoteAr}`
        : `مهارتك اتحفظت في حسابك (وضع المعاينة) — أول ما تشتغل على الإنتاج هتترفع لمحرك المهارات. ${invokeNoteAr}`;

  return NextResponse.json({ ok: true, mode, skill: entry, messageAr, invokeNoteAr });
}

// ─── DELETE — حذف مهارة بتاعة المستخدم نفسه (محليًا فقط) ───────────
// PARITY-B4 (تنظيف): اتشال نداء DELETE /api/skills/{id} للمنبع —
// هرمس مالوش مسار حذف أصلًا (skills_router.py مفيهوش DELETE) فكان
// بيروح لـ404 مضمون بعد كل حذف محلي ناجح. الحذف محلي لمهاراتك
// انت، ولو المهارة كانت اترفعت لكتالوج هرمس (mode=prod) بنقول
// الحقيقة: هتفضل في الكتالوج العام (مفيش حذف من هنا).
export async function DELETE(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json(
      { error: { code: 401, message: "سجّل الدخول الأول" } },
      { status: 401 }
    );
  }
  // الرقم بيجي من الـbody أو من query — الصفحة بتبعته body
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const id = String(body.id ?? req.nextUrl.searchParams.get("id") ?? "").trim();
  if (!id) {
    return NextResponse.json(
      { error: { code: 400, message: "رقم المهارة مطلوب للحذف" } },
      { status: 400 }
    );
  }
  const userId = user.userId ?? "dev";
  const existing = await readUserSkills();
  const mine = existing.find((s) => s.userId === userId && s.id === id);
  if (!mine) {
    return NextResponse.json(
      { error: { code: 404, message: "المهارة دي مش موجودة في مهاراتك انت" } },
      { status: 404 }
    );
  }

  // أمانة الحذف: mode=prod (أو سجل قديم كان له backendId) معناها إن
  // المهارة موجودة فعليًا في كتالوج هرمس — حذفها من هنا بي شيلها من
  // «مهاراتي» بس، وهتفضل في الكتالوج العام (هرمس مالوش مسار حذف).
  const legacyUploaded =
    typeof (mine as { backendId?: unknown }).backendId === "string";
  const wasUploaded = mine.mode === "prod" || legacyUploaded;

  await writeUserSkills(existing.filter((s) => s.id !== mine.id));
  return NextResponse.json({
    ok: true,
    mode: isProdBackend() ? "prod" : "preview",
    messageAr:
      `مهارة «${mine.name}» اتحذفت من مهاراتك ✓` +
      (wasUploaded
        ? " — وفضلت موجودة في كتالوج المنصة العام (مفيش حذف من كتالوج هرمس من هنا)"
        : ""),
  });
}
