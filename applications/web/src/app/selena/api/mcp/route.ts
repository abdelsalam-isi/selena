import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser } from "@/lib/selena/auth";
import { gatewayCall } from "@/lib/selena/gateway";
import { isProdBackend } from "@/lib/selena/llm";

// ═══════════════════════════════════════════════════════════════════
// V26-9 — مسار MCP: دليل السيرفرات + الإضافة لأي مستخدم مسجّل + الحذف.
// GET  : { servers, stats: { total, active, userAdded } }
//        الإنتاج (V34): dashboard /api/tools/toolsets — المصدر الحقيقي الشغال
//        لكل المستخدمين. المسار القديم /api/mcp/servers بيرجّع 403 لغير الأدمن
//        → كان وقوع دائم على الديمو المعلن. الإضافة/الحذف لسه على
//        /api/mcp/servers (أدمن-بوابة — الرفض الصادق بيوصل):
//        المعاينة: سيرفرات ديمو + اللي انتضافها من Setting.
// POST : أي مستخدم authenticated — http/sse يلزم URL صالح، stdio يلزم command.
// DELETE: حذف سيرفر أضافه المستخدم نفسه.
// ═══════════════════════════════════════════════════════════════════

export const dynamic = "force-dynamic";

const SETTING_KEY = "mcp.user_servers";

// الأعداد الحقيقية للمنصة (معروضة كإحصائيات؛ القائمة المحلية للمعاينة البصرية)

type Transport = "http" | "sse" | "stdio";
type ServerStatus = "connected" | "parked" | "error";

interface UserServer {
  id: string;
  userId: string;
  name: string;
  transport: Transport;
  url?: string;
  command?: string;
  args?: string;
  desc?: string;
  createdAt: string;
}

interface OutServer {
  id?: string;
  name: string;
  label?: string;
  transport: Transport;
  toolsCount: number;
  status: ServerStatus;
  desc?: string;
  mine?: boolean;
}

// ─── V36: سيرفرات الديمو اتشالوا خالص — في المعاينة بنعرض
// سيرفرات المستخدم الحقيقية المُضافة فعليًا فقط (المحفوظة في
// الداتابيز)، والدليل الكامل بيجي من هيرمس على الإنتاج بس. ──────

// ─── أدوات Setting (JSON في جدول الإعدادات) ────────────────────────
async function readUserServers(): Promise<UserServer[]> {
  try {
    const row = await db.setting.findUnique({ where: { key: SETTING_KEY } });
    if (!row?.value) return [];
    const parsed = JSON.parse(row.value) as UserServer[];
    return Array.isArray(parsed)
      ? parsed.filter(
          (s) => s && typeof s.name === "string" && typeof s.userId === "string"
        )
      : [];
  } catch {
    return [];
  }
}

async function writeUserServers(list: UserServer[]): Promise<void> {
  const value = JSON.stringify(list.slice(-200));
  await db.setting.upsert({
    where: { key: SETTING_KEY },
    update: { value },
    create: { key: SETTING_KEY, value },
  });
}

// ─── تطبيع متسامح لردود باك-إند الإنتاج ───────────────────────────
function normTransport(e: Record<string, unknown>): Transport {
  const t = String(e.transport ?? e.type ?? e.platform ?? "").toLowerCase();
  if (t.includes("sse")) return "sse";
  if (t.includes("http") || t.includes("streamable") || t.includes("remote") || t.includes("web")) return "http";
  if (t.includes("stdio") || t.includes("local") || t.includes("subprocess") || t.includes("cli")) return "stdio";
  const url = typeof e.url === "string" ? e.url : typeof e.endpoint === "string" ? e.endpoint : "";
  if (/^https?:\/\//i.test(url)) return "http";
  return "stdio";
}

function normStatus(e: Record<string, unknown>): ServerStatus {
  // V34 — شكل /api/tools/toolsets: {enabled, available, configured} بوليانز
  if (e.available === true && e.configured !== false) return "connected";
  if (e.available === true && e.configured === false) return "parked";
  if (e.enabled === false) return "parked";
  const raw = e.status ?? e.state ?? (e.enabled === false ? "disabled" : "active");
  const st = String(raw).toLowerCase();
  if (/(connect|active|ok|runn|enabl|online|ready|healthy)/.test(st)) return "connected";
  if (/(error|fail|down|dead|unreach|crash|invalid)/.test(st)) return "error";
  return "parked";
}

function normServer(e: unknown): OutServer | null {
  if (!e || typeof e !== "object") return null;
  const o = e as Record<string, unknown>;
  const name =
    (typeof o.name === "string" && o.name.trim()) ||
    (typeof o.id === "string" && o.id.trim()) ||
    (typeof o.slug === "string" && o.slug.trim()) ||
    "";
  if (!name) return null;
  const toolsRaw = o.toolsCount ?? o.tools ?? o.tool_count ?? o.toolCount;
  const toolsCount =
    typeof toolsRaw === "number"
      ? toolsRaw
      : Array.isArray(toolsRaw)
        ? toolsRaw.length
        : 0;
  return {
    name,
    label: typeof o.label === "string" ? o.label : undefined,
    transport: normTransport(o),
    toolsCount,
    status: normStatus(o),
    desc: typeof o.desc === "string"
      ? o.desc
      : typeof o.description === "string"
        ? o.description
        : undefined,
  };
}

// ─── GET ──────────────────────────────────────────────────────────
export async function GET(req: NextRequest) {
  // V34 — بوابة دخول: دليل البوابات للمستخدمين المسجّلين بس
  const authUser = await resolveUser(req);
  if (!authUser.authenticated) {
    return NextResponse.json(
      { error: { code: 401, message: "سجّل الدخول الأول عشان تشوف بوابات المنصة" } },
      { status: 401 }
    );
  }
  const user = authUser;
  const myServers = user.authenticated
    ? (await readUserServers()).filter((s) => s.userId === user.userId)
    : [];

  if (isProdBackend()) {
    const cookie = req.headers.get("cookie") ?? "";
    let backendServers: OutServer[] = [];
    let fallback = false;
    try {
      const res = await gatewayCall("dashboard", "/api/tools/toolsets", "GET", undefined, undefined, cookie);
      if (res.ok && !res.truncated && Array.isArray(res.data)) {
        backendServers = (res.data as unknown[])
          .map(normServer)
          .filter((s): s is OutServer => Boolean(s));
        if (!backendServers.length) fallback = true;
      } else {
        fallback = true;
      }
    } catch {
      fallback = true;
    }

    if (!fallback) {
      // سيرفرات المستخدم اللي انتضافت من هنا: نعلّمها «بتاعتك» — ولو
      // الباك-إند مش راجعها (لسه بتظهر بعد إعادة تحميل) نضيفها ناحيتنا.
      const byName = new Map(backendServers.map((s) => [s.name.toLowerCase(), s]));
      for (const u of myServers) {
        const existing = byName.get(u.name.toLowerCase());
        if (existing) {
          existing.mine = true;
          existing.id = u.id;
        } else {
          const merged: OutServer = {
            id: u.id,
            name: u.name,
            transport: u.transport,
            toolsCount: 0,
            status: "parked",
            desc: u.desc,
            mine: true,
          };
          backendServers.push(merged);
          byName.set(u.name.toLowerCase(), merged);
        }
      }

      // V36 — كلمات الباك-إند الفعلي فقط؛ الناقص = أطوال القايمات
      // الحقيقية الراجعة (مفيش أرقام مثبتة تتعرض كأنها حية)
      const connected = backendServers.filter((s) => s.status === "connected").length;
      return NextResponse.json({
        preview: false,
        fallback: false,
        servers: backendServers,
        stats: {
          total: backendServers.length,
          active: connected,
          userAdded: myServers.length,
        },
      });
    }
    // الداشبورد وقع → نكمل تحت بالمحلي الحقيقي مع علامة fallback
  }

  // المعاينة (أو fallback الإنتاج) — سيرفرات المستخدم الحقيقية فقط
  const servers: OutServer[] = myServers.map<OutServer>((u) => ({
    id: u.id,
    name: u.name,
    transport: u.transport,
    toolsCount: 0,
    status: "parked",
    desc: u.desc,
    mine: true,
  }));
  return NextResponse.json({
    preview: true,
    fallback: isProdBackend() || undefined,
    servers,
    // V35 (§34): أرقام القايمة المعروضة نفسها — لا أرقام ثابتة مُختلقة
    stats: { total: servers.length, active: servers.filter((s) => s.status === "connected").length, userAdded: myServers.length },
  });
}

// ─── التحقق من مدخلات الإضافة ─────────────────────────────────────
function validateDraft(
  body: Record<string, unknown>
): { ok: true; draft: { name: string; transport: Transport; url?: string; command?: string; args?: string; desc?: string } } | { ok: false; message: string } {
  const name = String(body.name ?? "").trim();
  if (name.length < 2 || name.length > 80) {
    return { ok: false, message: "اسم السيرفر لازم من ٢ لـ٨٠ حرف" };
  }
  if (!/^[\u0600-\u06FFA-Za-z0-9 ._-]+$/.test(name)) {
    return { ok: false, message: "الاسم يقبل حروف عربية/إنجليزية وأرقام ومسافات و . _ - بس" };
  }
  const transport = String(body.transport ?? "").toLowerCase();
  if (transport !== "http" && transport !== "sse" && transport !== "stdio") {
    return { ok: false, message: "نوع النقل لازم http أو sse أو stdio" };
  }

  let url: string | undefined;
  let command: string | undefined;
  if (transport === "http" || transport === "sse") {
    url = String(body.url ?? "").trim();
    if (!url) return { ok: false, message: "سيرفرات HTTP/SSE لازم ليها URL" };
    try {
      const u = new URL(url);
      if (u.protocol !== "http:" && u.protocol !== "https:") {
        return { ok: false, message: "الـURL لازم يبدأ بـ http أو https" };
      }
    } catch {
      return { ok: false, message: "الـURL مش صالح — مثال صحيح: https://mcp.example.com/sse" };
    }
  } else {
    command = String(body.command ?? "").trim();
    if (command.length < 1 || command.length > 200) {
      return { ok: false, message: "سيرفرات stdio لازم ليها أمر تشغيل (command)" };
    }
  }

  const args = String(body.args ?? "").trim().slice(0, 400) || undefined;
  const desc = String(body.desc ?? "").trim().slice(0, 300) || undefined;
  return { ok: true, draft: { name, transport: transport as Transport, url, command, args, desc } };
}

// ─── POST — أي مستخدم مسجّل يضيف سيرفر MCP ────────────────────────
export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json(
      { error: { code: 401, message: "سجّل الدخول الأول عشان تضيف سيرفر MCP" } },
      { status: 401 }
    );
  }
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const v = validateDraft(body);
  if (!v.ok) {
    return NextResponse.json({ error: { code: 400, message: v.message } }, { status: 400 });
  }
  const { draft } = v;
  const userId = user.userId ?? "dev";

  const existing = await readUserServers();
  if (existing.some((s) => s.userId === userId && s.name.toLowerCase() === draft.name.toLowerCase())) {
    return NextResponse.json(
      { error: { code: 409, message: `عندك سيرفر باسم «${draft.name}» خلاص` } },
      { status: 409 }
    );
  }

  // الإنتاج — تمرير حقيقي للداشبورد، وبعد نجاحه نسجّل ملكيته محليًا
  if (isProdBackend()) {
    const cookie = req.headers.get("cookie") ?? "";
    try {
      const res = await gatewayCall(
        "dashboard",
        "/api/mcp/servers",
        "POST",
        {
          name: draft.name,
          transport: draft.transport,
          ...(draft.url !== undefined ? { url: draft.url } : {}),
          ...(draft.command !== undefined ? { command: draft.command } : {}),
          ...(draft.args !== undefined ? { args: draft.args } : {}),
          ...(draft.desc !== undefined ? { desc: draft.desc } : {}),
        },
        undefined,
        cookie
      );
      if (!res.ok) {
        const d = (res.data ?? {}) as { error?: { message?: string } | string; message?: string };
        const upstream =
          typeof d.error === "string"
            ? d.error
            : d.error?.message ?? d.message ?? "";
        // V2-BUILD: رفض الحارس (403) يُعرض كرفض صريح — ولا يُنشأ أي صف محلي
        // بعده (الكود أدناه لا يعمل إلا بعد نجاح upstream)، فلا يوجد صف
        // «parked» مزيف يدّعي نجاحًا لم يحدث.
        if (res.status === 403) {
          return NextResponse.json(
            {
              error: {
                code: 403,
                message: upstream
                  ? `الإدارة/حارس هرمس رفض إضافة السيرفر: ${upstream} — السيرفر لم يُسجَّل`
                  : "الإدارة/حارس هرمس رفض إضافة السيرفر — السيرفر لم يُسجَّل",
              },
            },
            { status: 403 }
          );
        }
        return NextResponse.json(
          {
            error: {
              code: 502,
              message: upstream
                ? `الداشبورد رفض السيرفر: ${upstream}`
                : "تعذر إضافة السيرفر على داشبورد المنصة — جرّب تاني",
            },
          },
          { status: 502 }
        );
      }
    } catch (err) {
      return NextResponse.json(
        { error: { code: 502, message: (err as Error).message ?? "مش قادر أوصل للداشبورد دلوقتي" } },
        { status: 502 }
      );
    }
  }

  // تسجيل الملكية محليًا (شارة «بتاعتك» + إمكانية الحذف)
  const entry: UserServer = {
    id: crypto.randomUUID(),
    userId,
    name: draft.name,
    transport: draft.transport,
    url: draft.url,
    command: draft.command,
    args: draft.args,
    desc: draft.desc,
    createdAt: new Date().toISOString(),
  };
  await writeUserServers([...existing, entry]);

  return NextResponse.json({
    ok: true,
    mode: isProdBackend() ? "prod" : "preview",
    server: entry,
    messageAr: isProdBackend()
      ? "السيرفر اتسجّل في حسابك (parked) — مش متوصّل للمحادثات لحد ما الإدارة تثبّته في هرمس"
      : "اتسجل السيرفر في حسابك — في المعاينة بيظهر «متوقف» لحد ما يتفعّل على الإنتاج",
  });
}

// ─── DELETE — حذف سيرفر أضافه المستخدم نفسه ───────────────────────
export async function DELETE(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json(
      { error: { code: 401, message: "سجّل الدخول الأول" } },
      { status: 401 }
    );
  }
  // الاسم بيجي من الـbody أو من query — الصفحة بتبعته body
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const name = String(body.name ?? req.nextUrl.searchParams.get("name") ?? "").trim();
  if (!name) {
    return NextResponse.json(
      { error: { code: 400, message: "اسم السيرفر مطلوب للحذف" } },
      { status: 400 }
    );
  }
  const userId = user.userId ?? "dev";
  const existing = await readUserServers();
  const mine = existing.find(
    (s) => s.userId === userId && s.name.toLowerCase() === name.toLowerCase()
  );
  if (!mine) {
    return NextResponse.json(
      { error: { code: 404, message: `مفيش سيرفر باسم «${name}» بتاعك — اللي بتاع المنصة مينفعش يحذف من هنا` } },
      { status: 404 }
    );
  }

  if (isProdBackend()) {
    const cookie = req.headers.get("cookie") ?? "";
    let upstreamMsg = "";
    try {
      const res = await gatewayCall(
        "dashboard",
        `/api/mcp/servers/${encodeURIComponent(mine.name)}`,
        "DELETE",
        undefined,
        undefined,
        cookie
      );
      if (!res.ok) {
        const d = (res.data ?? {}) as { error?: { message?: string } | string; message?: string };
        upstreamMsg =
          typeof d.error === "string" ? d.error : d.error?.message ?? d.message ?? `الحالة ${res.status}`;
      }
    } catch (err) {
      upstreamMsg = (err as Error).message ?? "مش قادر أوصل للداشبورد";
    }
    if (upstreamMsg) {
      // صادقين: مانحذفش المحلي لو الباك-إند لسه شايله — السيرفر
      // هيفضل مهيأ على المنصة واختفاؤه من قائمتك هيبقى مضلل.
      return NextResponse.json(
        {
          error: {
            code: 502,
            message: `حذف السيرفر من داشبورد المنصة فشل (${upstreamMsg}) — السيرفر لسه مهيأ، جرّب تاني أو كلّم الإدارة`,
          },
        },
        { status: 502 }
      );
    }
  }

  await writeUserServers(existing.filter((s) => s.id !== mine.id));
  return NextResponse.json({
    ok: true,
    mode: isProdBackend() ? "prod" : "preview",
    messageAr: `«${mine.name}» اتحذف من سيرفراتك ✓`,
  });
}
