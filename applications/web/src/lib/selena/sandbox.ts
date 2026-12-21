// ═══════════════════════════════════════════════════════════════════
// Full Capability User Docker (أمر المالك — النقطة الحرجة):
//
//   User → Selena Agent → Dynamic Capability Discovery → ALL SERVER
//   CAPABILITIES (Tools/Skills/MCP/Agents/Subagents/Providers/RPC) →
//   Dynamic Orchestration → Real Execution → Persistent User Output →
//   Library/Chat/Database
//
// القواعد:
//   • الـmanifest **ديناميكي** — بيتعمل وقت إنشاء الجلسة بالاكتشاف
//     الفعلي من سجلات المنصة (Tools الداخلية + RPC registry + roster
//     الموديلات + مهارات الداشبورد + MCP toolsets + وكلاء السوارم) —
//     أي skill/tool/MCP جديد على السيرفر بيتكتشف تلقائيًا.
//   • Full capability + User data ONLY: الكونتينر يشوف كل قدرات
//     المنصة لكن ملفات المستخدم ده بس (mount لمساحته هو).
//   • مؤقت: TTL أقصاه ٢٤ ساعة + cleanup worker تلقائي.
//   • Outputs: قبل الدمار بتتجمع وبتتحفظ في مساحة المستخدم الدايمة
//     + مكتبته (category=generated/downloads).
//   • تثبيت الحزم جوه الكونتينر المؤقت بس — الإنتاج مش بيتلمس أبدًا.
// ═══════════════════════════════════════════════════════════════════
import { execFile, execFile as exec } from "child_process";
import { promises as fs } from "fs";
import { db } from "@/lib/db";
import { userFilesRoot, categoryRoot, ensureUserTree, saveUserFile } from "./user-files";

const TTL_MS = 2 * 60 * 60 * 1000; // أقصى عمر: ساعتين (أمر المالك 2026-10-04)
export const SANDBOX_LABEL = "selena.sandbox";
const DOCKER_IMAGE = process.env.SELENA_SANDBOX_IMAGE || "python:3.11-slim";

function run(cmd: string, args: string[], timeoutMs = 60000): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      const err = error as { code?: number; killed?: boolean } | null;
      resolve({
        code: err?.killed ? 124 : err?.code ?? 0,
        out: String(stdout ?? ""),
        err: String(stderr ?? ""),
      });
    });
  });
}

/** هل Docker متاح على البيئة دي؟ (سندبوكس التطوير: لأ — بنتعامل بصدق) */
export async function dockerAvailable(): Promise<boolean> {
  const which = await run("which", ["docker"], 5000).catch(() => ({ code: 1, out: "", err: "" }));
  if (which.code !== 0) return false;
  const info = await run("docker", ["info", "--format", "{{.ServerVersion}}"], 10000).catch(() => ({ code: 1, out: "", err: "" }));
  return info.code === 0;
}

// ─── Dynamic Capability Discovery (مش hardcoded — اكتشاف حي) ───────
export interface CapabilityManifest {
  builtAt: string;
  environment: string;
  tools: { total: number; names: string[] };
  skills: { total: number; discovered: boolean; source: string; names: string[] };
  mcp: { servers: number; tools: number; discovered: boolean; source: string; names: string[] };
  agents: { total: number; discovered: boolean; source: string; names: string[] };
  subagents: { total: number; discovered: boolean; source: string };
  providers: { total: number; names: string[] };
  models: { total: number; sample: string[] };
  rpc: { internal: number; platformNoteAr?: string; names: string[] };
  services: string[];
  execution: { python: boolean; node: boolean; packageInstall: "in-container"; ttlHours: number };
  fileSystem: { workspace: string; userIsolation: boolean; persistentOutputs: boolean };
}

/** بناء الـmanifest بالاكتشاف الفعلي من سجلات المنصة الحية */
export async function buildCapabilityManifest(cookie?: string): Promise<CapabilityManifest> {
  const isProd = process.env.SELENA_BACKEND === "prod";
  // 1) الأدوات الداخلية للوكيل — من سجل الأدوات الفعلي
  const { TOOL_LABELS } = await import("./tools");
  const toolNames = Object.keys(TOOL_LABELS);

  // 2) RPC الداخلي — من الـregistry الفعلي
  const { RPC_REGISTRY } = await import("./rpc-registry");
  const rpcNames = Object.keys(RPC_REGISTRY);

  // 3) الموديلات والمزودين — من التشكيلة الفعلية
  const { MODEL_ROSTER } = await import("./models");
  const providerSet = new Set(MODEL_ROSTER.map((m) => m.provider || "openrouter"));
  let modelSample = MODEL_ROSTER.slice(0, 12).map((m) => m.id);
  let modelsTotal = MODEL_ROSTER.length;

  // اكتشاف حي من خدمات المنصة (الإنتاج: داشبورد/سوارم/a2a-mcp)
  let skills = { total: 0, discovered: false, source: "dashboard /api/skills", names: [] as string[] };
  let mcp = { servers: 0, tools: 0, discovered: false, source: "dashboard /api/tools/toolsets + a2a-mcp", names: [] as string[] };
  let agents = { total: 0, discovered: false, source: "swarm /api/work/config", names: [] as string[] };
  let subagents = { total: 0, discovered: false, source: "swarm subagents" };
  if (isProd && cookie) {
    const { gatewayCall } = await import("./gateway");
    // SIDEBAR-AUDIT-FIX — الاكتشاف المتوازي: النداءات الثلاثة كانت
    // متتابعة (3× مهلة بوابة 20 ثانية = 60 ثانية أسوأ حالة) فظهرت
    // صفحة الساندبوكس وقسم أدوات الوكيل كأنهما معلّقتان عند بطء
    // الداشبورد. النداءات مستقلة تمامًا، فتُنفذ متوازية (أسوأ حالة
    // ≈ 20 ثانية) مع بقاء كل فشل معزولًا (try/catch لكل نداء).
    await Promise.all([
      (async () => {
    // المهارات — اكتشاف حي
    try {
      const res = await gatewayCall("dashboard", "/api/skills", "GET", undefined, undefined, cookie);
      const data = res.data as { skills?: { name?: string; id?: string }[] } | { skills?: { name?: string; id?: string }[] } | { items?: { name?: string; id?: string }[] };
      const list = (data as { skills?: { name?: string; id?: string }[] })?.skills ?? (data as { items?: { name?: string; id?: string }[] })?.items ?? [];
      skills = {
        total: Array.isArray(list) ? list.length : 0,
        discovered: true,
        source: "dashboard /api/skills (live)",
        names: Array.isArray(list) ? list.slice(0, 60).map((s) => String(s.name ?? s.id ?? "")).filter(Boolean) : [],
      };
    } catch { /* الأمان: الاكتشاف مش بيكسر الإنشاء */ }
      })(),
      (async () => {
    // MCP toolsets — اكتشاف حي
    try {
      const res = await gatewayCall("dashboard", "/api/tools/toolsets", "GET", undefined, undefined, cookie);
      const data = res.data as { toolsets?: { name?: string; tools?: unknown[] }[] } | { servers?: { name?: string; tools?: unknown[] }[] };
      const list = (data as { toolsets?: { name?: string; tools?: unknown[] }[] })?.toolsets ?? (data as { servers?: { name?: string; tools?: unknown[] }[] })?.servers ?? [];
      mcp = {
        servers: Array.isArray(list) ? list.length : 0,
        tools: Array.isArray(list) ? list.reduce((a, s) => a + (Array.isArray(s.tools) ? s.tools.length : 0), 0) : 0,
        discovered: true,
        source: "dashboard /api/tools/toolsets (live)",
        names: Array.isArray(list) ? list.slice(0, 40).map((s) => String(s.name ?? "")).filter(Boolean) : [],
      };
    } catch { /* ignore */ }
      })(),
      (async () => {
    // وكلاء السوارم — اكتشاف حي
    try {
      const res = await gatewayCall("swarm", "/api/work/config", "GET", undefined, undefined, cookie);
      const data = res.data as { agents?: unknown[]; subagents?: unknown[]; models?: string[] };
      const ag = Array.isArray(data.agents) ? data.agents : [];
      const sa = Array.isArray(data.subagents) ? data.subagents : [];
      agents = {
        total: ag.length,
        discovered: true,
        source: "swarm /api/work/config (live)",
        names: ag.slice(0, 30).map((a) => String((a as { name?: string; id?: string })?.name ?? (a as { id?: string })?.id ?? "")).filter(Boolean),
      };
      subagents = { total: sa.length, discovered: true, source: "swarm subagents (live)" };
      if (Array.isArray(data.models)) {
        modelsTotal += data.models.length;
        modelSample = [...modelSample, ...data.models.slice(0, 8)];
      }
    } catch { /* ignore */ }
      })(),
    ]);
  }

  return {
    builtAt: new Date().toISOString(),
    environment: isProd ? "production" : "sandbox",
    tools: { total: toolNames.length, names: toolNames },
    skills,
    mcp,
    agents,
    subagents,
    providers: { total: providerSet.size, names: Array.from(providerSet) },
    models: { total: modelsTotal, sample: modelSample },
    // V36 — عدد ميثودز البوابة الحقيقي بيتقاس من المحرك نفسه وقت
    // الإنتاج (223 كانت رقم مثبت مش مصدر) — في المعاينة بنعرض العدد
    // الداخلي الفعلي بس ومينفعش ندّعي عدد منصة غير مقيس.
    rpc: {
      internal: rpcNames.length,
      platformNoteAr: "عدد ميثودز بوابة هيرمس بيتقاس على الإنتاج من البوابة نفسها",
      names: rpcNames.slice(0, 50),
    },
    services: ["dashboard", "swarm", "hermes-gateway", "a2a-mcp", "billing", "live-engine"],
    execution: { python: true, node: true, packageInstall: "in-container", ttlHours: 24 },
    fileSystem: {
      workspace: "/workspace (user-scoped mount — بيانات المستخدم ده بس)",
      userIsolation: true,
      persistentOutputs: true,
    },
  };
}

// ─── إنشاء جلسة sandbox للمستخدم ──────────────────────────────────
export async function createSandbox(
  userId: string,
  cookie?: string,
  opts?: { taskId?: string }
): Promise<{ ok: boolean; sessionId?: string; manifest?: CapabilityManifest; error?: string }> {
  const uid = String(userId).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
  if (!uid) return { ok: false, error: "مستخدم غير صالح" };
  if (!(await dockerAvailable())) {
    return { ok: false, error: "Docker مش متاح على البيئة دي — البيئة اللي عليها الويب سيرفر مفيهاش Docker daemon. (متاح على سيرفر الإنتاج — الحالة دي بتتعرض بصدق بدون محاكاة)" };
  }
  await ensureUserTree(uid);
  // صلاحيات الكونتينر: الصورة بتشتغل بمستخدم sandbox (uid 1000) —
  // مجلدات المستخدم على الهوست بتتملك لـ1000 عشان الكونتينر يقدر
  // يكتب المخارج في generated/downloads (best-effort — root فقط يقدر).
  try {
    await fs.chown(userFilesRoot(uid), 1000, 1000).catch(() => undefined);
    for (const c of ["uploads", "generated", "library", "downloads"] as const) {
      await fs.chown(categoryRoot(uid, c), 1000, 1000).catch(() => undefined);
    }
  } catch { /* best-effort — مش بيكسر الإنشاء */ }
  const manifest = await buildCapabilityManifest(cookie);
  const row = await db.sandboxSession.create({
    data: {
      userId: uid,
      status: "creating",
      image: DOCKER_IMAGE,
      capabilityManifest: JSON.stringify(manifest),
      taskId: opts?.taskId ?? null,
      ttlExpiresAt: new Date(Date.now() + TTL_MS),
    },
  });
  const cname = `selena-sbx-${row.id.slice(0, 12)}`;
  const ttl = Math.floor(Date.now() / 1000) + TTL_MS / 1000;
  const r = await run("docker", [
    "run", "-d",
    "--name", cname,
    "--label", `${SANDBOX_LABEL}=1`,
    "--label", `selena.user=${uid}`,
    "--label", `selena.ttl=${ttl}`,
    "--label", `selena.session=${row.id}`,
    // مساحة المستخدم هو بس (العزل) — ملفاته الدايمة mount للـworkspace
    "-v", `${userFilesRoot(uid)}:/workspace`,
    // حدود الموارد + تقليص صلاحيات قصوى: كل الـcaps متنحية وممنوع
    // امتيازات جديدة — المستخدم 0:0 جوه الكونتينر بيمتلك مجلدات
    // الـmount بتاعته بس (owner write) ومفيش عنده أي قدرة نظام
    "--user", "0:0",
    "--memory", "512m",
    "--cpus", "1",
    "--cap-drop", "ALL",
    "--security-opt", "no-new-privileges",
    "-w", "/workspace",
    DOCKER_IMAGE,
    "sleep", "infinity",
  ], 120000);
  if (r.code !== 0) {
    await db.sandboxSession.update({
      where: { id: row.id },
      data: { status: "failed", lastError: r.err.slice(0, 400) },
    });
    return { ok: false, error: `docker run فشل: ${r.err.slice(0, 200)}` };
  }
  // تجهيز بيئة التنفيذ (python موجود في الصورة + مجلد المخارج)
  await run("docker", ["exec", cname, "sh", "-c", "mkdir -p /workspace/generated /workspace/downloads && python3 --version && (node --version 2>/dev/null || echo 'node: not installed (متاح للتثبيت جوه الكونتينر)')"], 60000);
  const cid = r.out.trim().slice(0, 64);
  await db.sandboxSession.update({
    where: { id: row.id },
    data: { status: "ready", containerId: cid },
  });
  return { ok: true, sessionId: row.id, manifest };
}

async function ownedSession(userId: string, sessionId: string) {
  const uid = String(userId).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
  const row = await db.sandboxSession.findUnique({ where: { id: sessionId } });
  if (!row || row.userId !== uid) return null;
  return row;
}

function cnameOf(row: { id: string }): string {
  return `selena-sbx-${row.id.slice(0, 12)}`;
}

// ─── تنفيذ حقيقي جوه الكونتينر (Python/Node/معالجة ملفات/بيانات) ──
export async function execInSandbox(
  userId: string,
  sessionId: string,
  command: string,
  timeoutMs = 60000
): Promise<{ ok: boolean; output?: string; error?: string }> {
  const row = await ownedSession(userId, sessionId);
  if (!row) return { ok: false, error: "الجلسة مش موجودة أو مش بتاعتك" };
  if (row.status === "expired" || row.status === "failed") {
    return { ok: false, error: `الجلسة حالتها ${row.status} — اعمل جلسة جديدة` };
  }
  const cmd = String(command ?? "").slice(0, 8000);
  if (!cmd.trim()) return { ok: false, error: "مفيش أمر للتنفيذ" };
  // حماية أساسية: ممنوع لمس docker socket أو السيرفر المضيف
  if (/docker\s+(run|exec|system|sock)|\/var\/run\/docker\.sock|--privileged/.test(cmd)) {
    return { ok: false, error: "ممنوع التحكم في Docker من جوه الساندبوكس (عزل المنصة)" };
  }
  const r = await run("docker", ["exec", "--user", "0:0", cnameOf(row), "sh", "-c", cmd], Math.min(timeoutMs, 120000));
  return {
    ok: r.code === 0,
    output: [r.out, r.err ? `STDERR:\n${r.err}` : "", `(exit ${r.code}${r.code === 124 ? " — timeout" : ""})`].filter(Boolean).join("\n").slice(0, 20000),
    error: r.code !== 0 ? `exit ${r.code}` : undefined,
  };
}

// ─── تثبيت حزم جوه الكونتينر المؤقت بس (الإنتاج مش بيتلمس) ────────
export async function installInSandbox(
  userId: string,
  sessionId: string,
  pkg: string,
  manager: "pip" | "apt" = "pip"
): Promise<{ ok: boolean; output?: string; error?: string }> {
  const safePkg = String(pkg ?? "").trim().slice(0, 200);
  if (!/^[\w.\-+<>=,\s]+$/u.test(safePkg)) return { ok: false, error: "اسم حزمة غير صالح" };
  const cmd =
    manager === "pip"
      ? `pip install --no-cache-dir ${safePkg} 2>&1 | tail -5`
      : `apt-get update -qq 2>/dev/null; apt-get install -y ${safePkg} 2>&1 | tail -5`;
  return execInSandbox(userId, sessionId, cmd, 120000);
}

// ─── جمع المخارج + التخزين الدايم (قبل الدمار — مفيش حاجة بتضيع) ──
export async function collectOutputs(
  userId: string,
  sessionId: string
): Promise<{ ok: boolean; saved: number; files: string[]; error?: string }> {
  const row = await ownedSession(userId, sessionId);
  if (!row) return { ok: false, saved: 0, files: [], error: "الجلسة مش موجودة أو مش بتاعتك" };
  const cname = cnameOf(row);
  // كل ملفات الـoutputs في مساحة الشغل (generated/downloads)
  const list = await run("docker", ["exec", "--user", "0:0", cname, "sh", "-c", "find /workspace/generated /workspace/downloads -type f 2>/dev/null | head -50"], 30000);
  const paths = list.out.split("\n").map((s) => s.trim()).filter(Boolean);
  const saved: string[] = [];
  for (const p of paths.slice(0, 50)) {
    try {
      const cat = await run("docker", ["exec", "--user", "0:0", cname, "sh", "-c", `base64 -w0 ${JSON.stringify(p)}`], 60000);
      if (cat.code !== 0 || !cat.out.trim()) continue;
      const name = p.split("/").pop() ?? "output.bin";
      const category = p.startsWith("/workspace/downloads") ? "downloads" : "generated";
      const store = await saveUserFile({
        userId,
        category,
        origin: "agent",
        name,
        mime: guessMime(name),
        dataBase64: cat.out.trim(),
        meta: { sandboxSession: row.id, collectedAt: new Date().toISOString() },
      });
      if (store) {
        saved.push(name);
        // مكتبة المستخدم كمان (نقطة ١٦ — قبل الدمار)
        const { saveAssetToLibrary } = await import("./assets");
        void saveAssetToLibrary({
          userId,
          origin: "generated",
          name: `${name} (ساندبوكس)`,
          mime: guessMime(name),
          dataBase64: cat.out.trim(),
          fileId: store.id,
          meta: { sandboxSession: row.id, via: "sandbox-output" },
        });
      }
    } catch { /* ملف واحد ميفشلش الباقي */ }
  }
  await db.sandboxSession.update({
    where: { id: row.id },
    data: { outputsCount: { increment: saved.length } },
  }).catch(() => undefined);
  return { ok: true, saved: saved.length, files: saved };
}

function guessMime(name: string): string {
  const n = name.toLowerCase();
  if (n.endsWith(".png")) return "image/png";
  if (n.endsWith(".jpg") || n.endsWith(".jpeg")) return "image/jpeg";
  if (n.endsWith(".pdf")) return "application/pdf";
  if (n.endsWith(".csv")) return "text/csv";
  if (n.endsWith(".json")) return "application/json";
  if (n.endsWith(".mp4")) return "video/mp4";
  if (n.endsWith(".mp3")) return "audio/mpeg";
  if (n.endsWith(".pptx")) return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  if (n.endsWith(".xlsx")) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  return "text/plain";
}

// ─── الدمار (بعد جمع المخاطر) ──────────────────────────────────────
export async function destroySandbox(
  userId: string,
  sessionId: string,
  opts?: { collect?: boolean }
): Promise<{ ok: boolean; collected?: { saved: number; files: string[] }; error?: string }> {
  const row = await ownedSession(userId, sessionId);
  if (!row) return { ok: false, error: "الجلسة مش موجودة أو مش بتاعتك" };
  let collected: { saved: number; files: string[] } | undefined;
  if (opts?.collect !== false && row.status !== "expired") {
    const c = await collectOutputs(userId, sessionId);
    collected = { saved: c.saved, files: c.files };
  }
  await run("docker", ["rm", "-f", cnameOf(row)], 30000);
  await db.sandboxSession.update({
    where: { id: row.id },
    data: { status: "expired", destroyedAt: new Date() },
  }).catch(() => undefined);
  return { ok: true, collected };
}


// ─── أمر المالك (2026-10-04): لما جلسة الشات تخلص، ساندبوكسها يتقفل
// ويتمسح فورًا (المخارج بتتجمع لمساحة المستخدم/مكتبته الأول).
// مفيش صلاحيات عالية بتفضل حية بعد نهاية الجلسة.
export async function destroySandboxesForSession(
  userId: string,
  sessionId: string
): Promise<number> {
  const uid = String(userId).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
  const sid = String(sessionId || "").trim();
  if (!uid || !sid) return 0;
  try {
    const rows = await db.sandboxSession.findMany({
      where: { userId: uid, taskId: sid, status: { in: ["creating", "ready", "running"] } },
      select: { id: true },
    });
    let n = 0;
    for (const row of rows) {
      const res = await destroySandbox(uid, row.id, { collect: true }).catch(() => null);
      if (res && (res as { ok?: boolean }).ok !== false) n++;
    }
    return n;
  } catch {
    return 0;
  }
}

// ─── Cleanup worker (TTL ≤ ساعتين) — بيتنده من الـheartbeat ────────
export async function cleanupExpiredSandboxes(): Promise<{ destroyed: number }> {
  const ps = await run("docker", ["ps", "--filter", `label=${SANDBOX_LABEL}`, "--format", "{{.Names}}\t{{.Label}}"], 15000).catch(() => ({ code: 1, out: "", err: "" }));
  if (ps.code !== 0) return { destroyed: 0 };
  const now = Date.now();
  let destroyed = 0;
  // كل الكونتينرات عليها label selena.ttl (epoch seconds)
  const inspect = await run("docker", ["ps", "-a", "--filter", `label=${SANDBOX_LABEL}`, "--format", "{{.ID}} {{.Names}}"], 15000).catch(() => ({ code: 0, out: "", err: "" }));
  for (const line of inspect.out.split("\n").map((s) => s.trim()).filter(Boolean)) {
    const [cid, cname] = line.split(/\s+/);
    if (!cid || !cname?.startsWith("selena-sbx-")) continue;
    const lbl = await run("docker", ["inspect", "--format", "{{.Config.Labels}}", cid], 10000).catch(() => ({ code: 1, out: "", err: "" }));
    const m = lbl.out.match(/selena\.ttl[=:]\s*(\d+)/);
    const ttlMs = m ? Number(m[1]) * 1000 : 0;
    const userM = lbl.out.match(/selena\.user[=:]\s*([a-zA-Z0-9_-]+)/);
    const sessM = lbl.out.match(/selena\.session[=:]\s*([a-f0-9-]+)/i);
    if (ttlMs && now > ttlMs) {
      // انتهت المدة — جمع المخارج بتاعة مالكها + دمار
      const uid = userM?.[1];
      const sid = sessM?.[1];
      if (uid && sid) {
        await collectOutputs(uid, sid).catch(() => undefined);
        await db.sandboxSession.update({
          where: { id: sid },
          data: { status: "expired", destroyedAt: new Date() },
        }).catch(() => undefined);
      }
      await run("docker", ["rm", "-f", cid], 30000);
      destroyed++;
    }
  }
  return { destroyed };
}

/** الـheartbeat (كل ٥ دقايق) — بيتقعد من instrumentation.ts */
let cleanupStarted = false;
export function startSandboxCleanupHeartbeat(): void {
  if (cleanupStarted) return;
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.SELENA_DISABLE_SANDBOX === "1") return;
  cleanupStarted = true;
  const run2 = () => {
    void cleanupExpiredSandboxes().catch((e) => console.error("[sandbox-cleanup]", e?.message ?? e));
  };
  setInterval(run2, 2 * 60_000);
  console.log("[sandbox-cleanup] heartbeat كل دقيقتين — TTL ≤ ساعتين");
}
