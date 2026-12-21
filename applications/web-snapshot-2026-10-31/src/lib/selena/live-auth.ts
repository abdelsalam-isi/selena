// ═══════════════════════════════════════════════════════════════════
// Live auth (نقطة 19 من أمر المالك) — تذاكر موقّعة HMAC لمحرك الوضع
// الحي + سر S2S بين المحرك الحي والـNext:
//   • SELENA_LIVE_TOKEN_SECRET (≥16 حرف): توقيع تذاكر المستخدمين
//   • SELENA_LIVE_S2S_TOKEN     (≥16 حرف): سر الخدمة-للخدمة
// التذكرة: "<userId>.<expMs>.<hmac>" — التحقق ثابت الزمن.
// ═══════════════════════════════════════════════════════════════════
import { createHmac } from "crypto";

export const LIVE_TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

export function liveTokenSecret(): string | null {
  const s = process.env.SELENA_LIVE_TOKEN_SECRET;
  return s && s.length >= 16 ? s : null;
}

export function liveS2sSecret(): string | null {
  const s = process.env.SELENA_LIVE_S2S_TOKEN;
  return s && s.length >= 16 ? s : null;
}

export function signLiveToken(userId: string, exp: number): string {
  const secret = liveTokenSecret();
  if (!secret) return "";
  const payload = `${userId}.${exp}`;
  const sig = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyLiveToken(token: unknown): { userId: string } | null {
  const secret = liveTokenSecret();
  if (!secret || typeof token !== "string" || !token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const userId = parts[0];
  const exp = Number(parts[1]);
  const sig = parts[2];
  if (!userId || !Number.isFinite(exp) || exp < Date.now()) return null;
  const expected = createHmac("sha256", secret).update(`${userId}.${exp}`).digest("base64url");
  if (sig.length !== expected.length) return null;
  // مقارنة ثابتة الزمن
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
  if (diff !== 0) return null;
  return { userId };
}

/** التحقق من سر الخدمة-للخدمة (header: x-selena-s2s) */
export function isLiveS2s(req: Request): boolean {
  const secret = liveS2sSecret();
  if (!secret) return false;
  const got = req.headers.get("x-selena-s2s") ?? "";
  if (!got || got.length !== secret.length) return false;
  let diff = 0;
  for (let i = 0; i < secret.length; i++) diff |= got.charCodeAt(i) ^ secret.charCodeAt(i);
  return diff === 0;
}
