// ═══════════════════════════════════════════════════════════════════
// جسر هيرمس JSON-RPC — نداء ميثودز البوابة (pet.* / projects.* / …223
// ميثود) من خلفية Next.js: تذكرة من POST /api/auth/ws-ticket (كوكيز
// المستخدم) ثم WebSocket على /api/ws.
// اتصال واحد مشترك multiplexed بالـ id — البوابة بترفض اتصالات متوازية
// لنفس الجلسة (بتقفل الأول) فكل النداءات بتشمّل نفس الاتصال.
// في السندبوكس (preview) بيرجّع وضع المعاينة بدل ما يفشل.
// ═══════════════════════════════════════════════════════════════════
import { isProdBackend } from "./llm";
// SESSION-ERRORS-TIMEOUTS (2026-11-17): named abort on the bridge ticket fetch.
import { fetchWithNamedTimeout } from "./fetch-timeout";

interface HermesRpcResult<T = unknown> {
  ok: boolean;
  preview?: boolean;
  result?: T;
  error?: string;
}

const DASH_BASE = () => process.env.SELENA_API_BASE || "http://127.0.0.1:8000";

/** مينفعش يكون بالحروف دي في الاسم — نمنع أي محاولة حقن */
function safeMethodName(method: string): string {
  if (!/^[a-z][a-z0-9_.]{1,80}$/i.test(method)) {
    throw new Error(`اسم الميثود مش سليم: ${method}`);
  }
  return method;
}

/** تذكرة WS من الداشبورد (كوكيز المستخدم) */
async function getWsTicket(cookie: string): Promise<string> {
  // SESSION-ERRORS-TIMEOUTS (2026-11-17): named abort (distinct label
  // from the turn-path "ws-ticket" - this is the shared-bridge ticket).
  // No retry here: bridge callers have their own retry/15s-open guard.
  const res = await fetchWithNamedTimeout(
    "bridge-ws-ticket",
    `${DASH_BASE()}/api/auth/ws-ticket`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) },
      body: "{}",
    },
    10000,
  );
  if (!res.ok) {
    throw new Error(`تذكرة البوابة رجعت ${res.status}`);
  }
  const j = (await res.json().catch(() => ({}))) as { ticket?: string };
  if (!j.ticket) throw new Error("الداشبورد مارجّعش تذكرة");
  return j.ticket;
}

// ─── الجسر المشترك: اتصال واحد + نداءات متعددة بالـ id ───────────
interface PendingCall {
  resolve: (json: string) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface Bridge {
  ws: WebSocket;
  cookie: string;
  pending: Map<number, PendingCall>;
  dead: boolean;
}

// PROD-BRIDGE (2026-10-31): كان الجسر متغيرًا عامًا واحدًا — أي
// مستخدم ثانٍ يطلب اتصالًا كان يقتل اتصال المستخدم الأول
// (killBridge بلا تمييز) ويُفشل نداءاته المعلقة. الإصلاح: خريطة
// جسر لكل كوكي مستخدم؛ اتصال مستخدم لا يمس اتصال مستخدم آخر أبدًا.
// كل جسر ما زال multiplexed بالـ id داخل مستخدمه فقط.
const bridgesByCookie: Map<string, Bridge> = new Map();
const bridgesConnectingByCookie: Map<string, Promise<Bridge>> = new Map();

function killBridge(errMsg: string, cookie: string): void {
  const bridge = bridgesByCookie.get(cookie);
  if (!bridge) return;
  bridgesByCookie.delete(cookie);
  bridge.dead = true;
  for (const [, call] of bridge.pending) {
    clearTimeout(call.timer);
    call.reject(new Error(errMsg));
  }
  bridge.pending.clear();
  try { bridge.ws.close(); } catch { /* already closed */ }
}

async function getBridge(cookie: string): Promise<Bridge> {
  // اتصال حي لنفس الكوكيز → استخدمه (multiplexed)
  const existing = bridgesByCookie.get(cookie);
  if (existing && !existing.dead && existing.ws.readyState === 1 /* OPEN */) {
    return existing;
  }
  if (existing) killBridge("اتصال البوابة اتجدد", cookie);
  const connecting = bridgesConnectingByCookie.get(cookie);
  if (connecting) return connecting;

  const bridgeConnecting = (async () => {
    const WS = (globalThis as { WebSocket?: typeof WebSocket }).WebSocket;
    if (!WS) throw new Error("البيئة الحالية مش داعمة WebSocket");
    const ticket = await getWsTicket(cookie);
    const base = DASH_BASE().replace(/^http/, "ws");
    const sock: WebSocket = new WS(`${base}/api/ws?ticket=${encodeURIComponent(ticket)}`);
    const b: Bridge = { ws: sock, cookie, pending: new Map(), dead: false };
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error("البوابة اتأخرت أكتر من ١٥ ثانية"));
        try { sock.close(); } catch { /* noop */ }
      }, 15000);
      sock.onopen = () => {
        clearTimeout(timer);
        resolve();
      };
      sock.onerror = () => {
        clearTimeout(timer);
        reject(new Error("الاتصال ببوابة هيرمس فشل"));
      };
      sock.onclose = () => {
        clearTimeout(timer);
        reject(new Error("بوابة هيرمس قفلت الاتصال"));
      };
    });
    // dispatch incoming frames to pending calls by id (ignore events)
    sock.onmessage = (ev: MessageEvent) => {
      try {
        const frame = JSON.parse(String(ev.data)) as {
          id?: number; result?: unknown; error?: { message?: string };
        };
        if (typeof frame.id === "number") {
          const call = b.pending.get(frame.id);
          if (call) {
            b.pending.delete(frame.id);
            clearTimeout(call.timer);
            if (frame.error) {
              call.reject(new Error(String(frame.error.message ?? "خطأ من البوابة")));
            } else {
              call.resolve(JSON.stringify(frame.result ?? null));
            }
          }
        }
      } catch { /* skip non-JSON frames */ }
    };
    sock.onclose = () => {
      if (bridgesByCookie.get(cookie) === b) killBridge("بوابة هيرمس قفلت الاتصال", cookie);
    };
    sock.onerror = () => {
      if (bridgesByCookie.get(cookie) === b) killBridge("اتصال بوابة هيرمس فشل", cookie);
    };
    bridgesByCookie.set(cookie, b);
    return b;
  })().finally(() => {
    bridgesConnectingByCookie.delete(cookie);
  });
  bridgesConnectingByCookie.set(cookie, bridgeConnecting);
  return bridgeConnecting;
}

/** نداء واحد JSON-RPC عبر الجسر المشترك */
export async function hermesRpc<T = unknown>(
  method: string,
  params: Record<string, unknown> = {},
  cookie = ""
): Promise<HermesRpcResult<T>> {
  try {
    safeMethodName(method);
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
  if (!isProdBackend()) {
    return { ok: false, preview: true, error: "وضع المعاينة — جسر هيرمس شغال على الإنتاج فقط" };
  }
  if (!cookie) {
    return { ok: false, error: "مفيش كوكيز جلسة — سجّل الدخول" };
  }
  try {
    const b = await getBridge(cookie);
    const id = Math.floor(Math.random() * 1e9);
    const json = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        b.pending.delete(id);
        reject(new Error("البوابة اتأخرت أكتر من ١٥ ثانية في الرد"));
      }, 15000);
      b.pending.set(id, { resolve, reject, timer });
      try {
        b.ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
      } catch (err) {
        b.pending.delete(id);
        clearTimeout(timer);
        reject(err as Error);
      }
    });
    return { ok: true, result: JSON.parse(json) as T };
  } catch (err) {
    return { ok: false, error: (err as Error).message ?? "نداء البوابة فشل" };
  }
}

// ─── الحيوان الأليف (pet.*) — كيانات مأخوذة من عقود البوابة ─────────
export interface PetGalleryEntry {
  slug: string;
  displayName: string;
  installed: boolean;
  spritesheetUrl?: string;
  curated?: boolean | null;
  generated?: boolean;
}
export interface PetGallery {
  enabled: boolean;
  active: string;
  pets: PetGalleryEntry[];
}
export interface PetInfo {
  enabled: boolean;
  slug?: string | null;
  displayName?: string | null;
  scale?: number | null;
  spritesheetRevision?: string | null;
}

export async function petGallery(cookie = ""): Promise<PetGallery> {
  const r = await hermesRpc<PetGallery>("pet.gallery", {}, cookie);
  if (r.ok && r.result && Array.isArray((r.result as PetGallery).pets)) {
    return r.result;
  }
  throw new Error(r.error ?? "معرض الحيوانات فشل");
}
