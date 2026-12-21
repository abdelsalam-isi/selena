/**
 * V30 · بثّ أخطاء السيرفر لسنتري — من غير أي مكتبة خارجية.
 *
 * ليه كده؟ عشان مانلمسش الـbuild step ولا نضيف dependency جديدة قبل الإطلاق.
 * بنستخدم نفس بروتوكول الاستقبال الرسمي بتاع Sentry (envelope عبر HTTPS).
 *
 * الـDSN بياخد من env SENTRY_DSN ولو مش موجود بيرجع للقيمة الافتراضية.
 * الـDSN مش سِرّ خطير — Sentry بيعتبره قابل للنشر في كود العميل.
 * الدالة دي عمرها ما بترمي exception — لو البثّ نفسه فشل بنبلعه بهدوء.
 */

const DEFAULT_DSN =
  "https://user@example.com/0";

type Params = { publicKey: string; host: string; projectId: string } | null;

function parseDsn(dsn: string): Params {
  try {
    const u = new URL(dsn);
    const publicKey = u.username;
    const projectId = u.pathname.replace(/^\/+/, "");
    if (!publicKey || !projectId || !u.hostname) return null;
    return { publicKey, host: u.hostname, projectId };
  } catch {
    return null;
  }
}

function eventId(): string {
  try {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return (Date.now().toString(16) + "0".repeat(32)).slice(0, 32);
  }
}

type ErrLike = { name?: string; message?: string; stack?: string };

function asErrLike(err: unknown): ErrLike {
  return err && typeof err === "object" ? (err as ErrLike) : {};
}

function stackFrom(err: unknown): { type: string; value: string; frames: unknown[] } {
  const e = asErrLike(err);
  const type = e.name || "Error";
  const value = e.message || String(err);
  const frames: unknown[] = [];
  const stack = String(e.stack || "");
  const lines = stack.split("\n").slice(1, 30);
  for (const line of lines) {
    const m = line.match(/at\s+(?:(.*?)\s+)?\(?(.+?):(\d+):(\d+)\)?$/);
    if (!m) continue;
    frames.push({
      filename: m[2],
      function: m[1] || "?",
      lineno: Number(m[3]) || undefined,
      colno: Number(m[4]) || undefined,
      in_app: !/node_modules|\/node:/.test(m[2]),
    });
  }
  return { type, value, frames: frames.reverse() };
}

function safe(v: unknown): unknown {
  if (v === null || v === undefined) return v;
  if (typeof v === "string") return v.slice(0, 1000);
  if (typeof v === "number" || typeof v === "boolean") return v;
  try {
    const s = JSON.stringify(v);
    return s && s.length <= 2000 ? JSON.parse(s) : String(s).slice(0, 2000);
  } catch {
    return String(v).slice(0, 500);
  }
}

/** ابعت أي خطأ لسنتري. آمن تمامًا — مابيرميش استثناء أبدًا. */
export async function captureServerError(
  error: unknown,
  context: Record<string, unknown> = {},
): Promise<string | null> {
  const dsn = process.env.SENTRY_DSN || DEFAULT_DSN;
  const p = parseDsn(dsn);
  if (!p) return null;
  const id = eventId();
  const { type, value, frames } = stackFrom(error);
  const event = {
    event_id: id,
    timestamp: Date.now() / 1000,
    level: "error",
    platform: "node",
    logger: "selena-web",
    environment: process.env.NODE_ENV || "production",
    release: process.env.SELENA_RELEASE || undefined,
    server_name: "selena-web",
    exception: { values: [{ type, value: String(value).slice(0, 2000), stacktrace: { frames } }] },
    tags: { source: "server", ...(context.tags as object) },
    extra: Object.fromEntries(
      Object.entries(context).filter(([k]) => k !== "tags").map(([k, v]) => [k, safe(v)]),
    ),
  };
  const envelope =
    JSON.stringify({ event_id: id, dsn, sent_at: new Date().toISOString() }) +
    "\n" +
    JSON.stringify({ type: "event", content_type: "application/json" }) +
    "\n" +
    JSON.stringify(event) +
    "\n";
  try {
    await fetch(`https://${p.host}/api/${p.projectId}/envelope/`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-sentry-envelope",
        "X-Sentry-Auth": `Sentry sentry_version=7, sentry_client=selena-web/1.0.0, sentry_key=${p.publicKey}`,
      },
      body: envelope,
      signal: AbortSignal.timeout(8000),
    });
    return id;
  } catch {
    return null;
  }
}
