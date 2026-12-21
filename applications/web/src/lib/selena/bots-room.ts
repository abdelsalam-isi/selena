// BOTS-ROOM MVP (candidate only) — shared helpers for bots + rooms.
// Approval-UX rule (minimal, enforced here, not just documented):
//  - A bot belongs to exactly one owner (userId). It chats only with its
//    owner, and only inside the owner's own scope (owner's own data).
//  - There is NO action in this MVP by which a bot messages another user,
//    spends money, or touches another user's data — no such code path
//    exists, so it cannot be triggered by prompt injection or API misuse.
//  - Publishing/sharing a bot to other users is NOT BUILT (needs an
//    approval queue + owner decision); every read/write/chat path below
//    returns 404 (never 403 with existence) for a non-owner id.
//  - Bot persona reaches Hermes ONLY via the proven session_context
//    channel, on the FIRST turn of a fresh Hermes session (contract
//    limit: resumed sessions never re-send session_context). Follow-up
//    turns on the same session rely on Hermes history. This limit is
//    reported honestly; no per-bot model isolation is claimed.
import { db } from "@/lib/db";
import type { PlatformUser } from "@/lib/selena/types";

export const BOT_MARKER_PREFIX = "BOT-PERSONA-";
export const MAX_BOTS_PER_USER = 20;
export const MAX_ROOM_BOTS = 6;
export const MAX_ROOM_ROUNDS = 20;
export const DEFAULT_ROOM_ROUNDS = 10;

export function authFail() {
  return { status: 401 as const, body: { error: { code: 401, message: "سجّل الدخول الأول" } } };
}
export function notFound() {
  // Ownership denial is always 404 with the same body, whether the row
  // does not exist or belongs to someone else — no existence leak.
  return { status: 404 as const, body: { error: { code: 404, message: "غير موجود" } } };
}

export function ownerIdOf(user: PlatformUser): string | null {
  return user.authenticated && user.userId ? user.userId : null;
}

export function cleanName(v: unknown, max = 60): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim().replace(/\s+/g, " ");
  if (!t || t.length > max) return null;
  return t;
}
export function cleanPersona(v: unknown, max = 2000): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  if (!t || t.length > max) return null;
  return t;
}

// Deterministic, content-free persona proof token: the bot id suffix is
// embedded in the session_context persona so the stub provider log can
// prove the bot's persona (not Selena's default) reached the request.
// It carries no user text and no secret.
export function botPersonaText(bot: { id: string; name: string; persona: string }): string {
  const token = `${BOT_MARKER_PREFIX}${bot.id.slice(-8)}`;
  return (
    `أنت بوت مخصص اسمه «${bot.name}». ${bot.persona}\n` +
    `تكلّم بصفتك هذا البوت فقط، ولا تدّعِ أنك سيلينا العامة. ` +
    `رمز إثبات الشخصية لهذا الدور: ${token}`
  );
}

export async function ownBot(uid: string, botId: string) {
  return db.bot.findFirst({ where: { id: botId, userId: uid } });
}
export async function ownRoom(uid: string, roomId: string) {
  return db.room.findFirst({
    where: { id: roomId, userId: uid },
    include: { participants: { include: { bot: true }, orderBy: { order: "asc" } } },
  });
}

export function botPublic(b: { id: string; name: string; persona: string; avatar: string; createdAt: Date }) {
  return { id: b.id, name: b.name, persona: b.persona, avatar: b.avatar, createdAt: b.createdAt.toISOString() };
}
