// ═══════════════════════════════════════════════════════════════════
// بروفايل البتكس per-user (V29-PET نقطة ٤٠) — طبقة السيرفر: قراءة/
// كتابة PetProfile من الداتابيز بملكية كاملة (userA ≠ userB) + كاش
// خفيف عشان أحداث الدور متعملش query في كل انتقال.
// ممنوع global singleton: كل صف مربوط بـuserId وحيد.
// ═══════════════════════════════════════════════════════════════════
import { db } from "@/lib/db";
import { Prisma } from "@prisma/client";
import { DEFAULT_PET_ID, PET_STATES, type PetRuntimeState } from "./pet-state";

export interface PetProfile {
  userId: string;
  petId: string;
  petType: string;
  name: string;
  personality: string;
  voice: string; // "" = صوت المستخدم نفسه (voice-settings)
  mood: string;
  state: string;
  enabled: boolean;
  soundEnabled: boolean;
  settings: Record<string, unknown>;
  exists: boolean; // الصف موجود فعلاً في الداتابيز (المستخدم لمس الإعدادات)
}

/** الشكل الافتراضي لما مفيش صف — بدون إنشاء (opt-in من صفحة pets) */
export function defaultPetProfile(userId: string): PetProfile {
  return {
    userId,
    petId: DEFAULT_PET_ID,
    petType: "cat",
    name: "",
    personality: "ودودة",
    voice: "",
    mood: "idle",
    state: "idle",
    enabled: false,
    soundEnabled: false,
    settings: {},
    exists: false,
  };
}

function rowToProfile(row: {
  userId: string;
  petId: string;
  petType: string;
  name: string;
  personality: string;
  voice: string;
  mood: string;
  state: string;
  enabled: boolean;
  soundEnabled: boolean;
  settings: unknown;
}): PetProfile {
  let settings: Record<string, unknown> = {};
  if (row.settings && typeof row.settings === "object" && !Array.isArray(row.settings)) {
    settings = row.settings as Record<string, unknown>;
  }
  return {
    userId: row.userId,
    petId: row.petId,
    petType: row.petType,
    name: row.name,
    personality: row.personality,
    voice: row.voice,
    mood: row.mood,
    state: row.state,
    enabled: row.enabled,
    soundEnabled: row.soundEnabled,
    settings,
    exists: true,
  };
}

// ── كاش خفيف (٦٠ ثانية) — أحداث الدور بتنده كتير، والـPUT بيفضّيه ──
const CACHE_TTL_MS = 60_000;
const profileCache: Map<string, { profile: PetProfile; at: number }> =
  ((globalThis as unknown as { __selenaPetProfileCache?: Map<string, { profile: PetProfile; at: number }> })
    .__selenaPetProfileCache ??= new Map());

export function bustPetProfileCache(userId: string): void {
  profileCache.delete(userId);
}

export async function getPetProfile(userId: string): Promise<PetProfile> {
  const hit = profileCache.get(userId);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.profile;
  const row = await db.petProfile.findUnique({ where: { userId } }).catch(() => null);
  const profile = row ? rowToProfile(row) : defaultPetProfile(userId);
  profileCache.set(userId, { profile, at: Date.now() });
  return profile;
}

// ── تعقيم المدخلات (PUT) ──
export interface PetProfilePatch {
  petId?: string;
  petType?: string;
  name?: string;
  personality?: string;
  voice?: string;
  mood?: string;
  state?: string;
  enabled?: boolean;
  soundEnabled?: boolean;
  settings?: Record<string, unknown>;
}

function clean(value: string | undefined, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  return value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, max);
}

export async function upsertPetProfile(userId: string, patch: PetProfilePatch): Promise<PetProfile> {
  const cur = await getPetProfile(userId);
  const data: Record<string, unknown> = {};
  if (patch.petId !== undefined) {
    const petId = clean(patch.petId, 80);
    if (petId) data.petId = petId;
  }
  if (patch.petType !== undefined) {
    const petType = clean(patch.petType, 40);
    if (petType) data.petType = petType;
  }
  if (patch.name !== undefined) data.name = clean(patch.name, 40) ?? "";
  if (patch.personality !== undefined) {
    const personality = clean(patch.personality, 60);
    if (personality) data.personality = personality;
  }
  if (patch.voice !== undefined) data.voice = clean(patch.voice, 80) ?? "";
  if (patch.mood !== undefined) {
    const mood = clean(patch.mood, 40);
    if (mood) data.mood = mood;
  }
  if (patch.state !== undefined) {
    const state = clean(patch.state, 20);
    if (state && (PET_STATES as string[]).includes(state)) data.state = state;
  }
  if (typeof patch.enabled === "boolean") data.enabled = patch.enabled;
  if (typeof patch.soundEnabled === "boolean") data.soundEnabled = patch.soundEnabled;
  if (patch.settings && typeof patch.settings === "object" && !Array.isArray(patch.settings)) {
    // دمج سطحي بحجم محدود — الإعدادات الإضافية مستقبلية
    const merged = { ...cur.settings, ...patch.settings };
    if (JSON.stringify(merged).length <= 4096) data.settings = merged;
  }

  const row = await db.petProfile.upsert({
    where: { userId },
    update: data,
    create: {
      userId,
      petId: typeof data.petId === "string" ? data.petId : cur.petId,
      petType: typeof data.petType === "string" ? data.petType : cur.petType,
      name: typeof data.name === "string" ? data.name : cur.name,
      personality: typeof data.personality === "string" ? data.personality : cur.personality,
      voice: typeof data.voice === "string" ? data.voice : cur.voice,
      mood: typeof data.mood === "string" ? data.mood : cur.mood,
      state: typeof data.state === "string" ? data.state : cur.state,
      enabled: typeof data.enabled === "boolean" ? data.enabled : cur.enabled,
      soundEnabled: typeof data.soundEnabled === "boolean" ? data.soundEnabled : cur.soundEnabled,
      settings:
        data.settings && typeof data.settings === "object"
          ? (data.settings as Prisma.InputJsonValue)
          : undefined,
    },
  });
  const profile = rowToProfile(row);
  profileCache.set(userId, { profile, at: Date.now() });
  return profile;
}

/** تحديث آخر حالة runtime (من أحداث الدور) — best-effort */
export async function setPetProfileState(userId: string, state: PetRuntimeState): Promise<void> {
  await db.petProfile
    .update({ where: { userId }, data: { state } })
    .catch(() => undefined);
  const hit = profileCache.get(userId);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    hit.profile = { ...hit.profile, state };
  }
}
