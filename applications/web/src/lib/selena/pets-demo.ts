// ═══════════════════════════════════════════════════════════════════
// حالة البتكس المشتركة (معاينة) — بتتشارك بين /selena/api/pets و
// ميثودز RPC (pet.*) عشان زراير قدرات المنصة تشتغل فعلًا في السندبوكس
// (أمر المالك: «حتى الصفحات اللي مش مكتوب جنبها تشغيل بضغط عليها
// ما بعملش حاجة» — كل زر لازم يشتغل).
// ═══════════════════════════════════════════════════════════════════
import { isProdBackend } from "./llm";

export interface DemoPet {
  slug: string;
  displayName: string;
  emoji: string;
  kind: string;
  moodAr: string;
}

export const DEMO_PETS: DemoPet[] = [
  { slug: "neko-sleepy", displayName: "قطة النعسانة", emoji: "🐈", kind: "قطة", moodAr: "بتنام ٢٢ ساعة اليوم" },
  { slug: "ducksay-hobo", displayName: "بطة هوبو", emoji: "🦆", kind: "بطة", moodAr: "بتدور على بحيرة" },
  { slug: "shiba-loyal", displayName: "شيبا وفيّة", emoji: "🐕", kind: "كلب", moodAr: "متحفزة للعب" },
  { slug: "axolotl-smile", displayName: "أكسولوتل مبتسم", emoji: "🦎", kind: "أكسولوتل", moodAr: "بتسبح وتضحك" },
  { slug: "ghost-shy", displayName: "شبح خجول", emoji: "👻", kind: "شبح", moodAr: "بيطير في الكورنر" },
  { slug: "robopet-v1", displayName: "روبوت صغير", emoji: "🤖", kind: "روبوت", moodAr: "بيتشحن" },
  { slug: "frog-chill", displayName: "ضفدع الرايق", emoji: "🐸", kind: "ضفدع", moodAr: "بيسمع موسيقى" },
  { slug: "penguin-ice", displayName: "بطريق الثلج", emoji: "🐧", kind: "بطريق", moodAr: "بيتزلق على الجليد" },
];

// حالة الـdemo في الذاكرة (بتفضل خلال عمر العملية)
export const demoState: { active: string; names: Record<string, string>; scale: number; enabled: boolean } = {
  active: "neko-sleepy",
  names: {},
  scale: 1,
  enabled: true,
};

export interface PetGallery {
  enabled: boolean;
  active: string;
  pets: { slug: string; displayName: string; installed: boolean; curated?: boolean | null; generated?: boolean }[];
}

export interface PetInfo {
  enabled: boolean;
  slug?: string | null;
  displayName?: string | null;
  scale?: number | null;
  spritesheetRevision?: string;
  [k: string]: unknown;
}

export function demoGallery(): PetGallery {
  return {
    enabled: demoState.enabled,
    active: demoState.active,
    pets: DEMO_PETS.map((p) => ({
      slug: p.slug,
      displayName: demoState.names[p.slug] ?? p.displayName,
      installed: true,
      curated: true,
      generated: false,
    })),
  };
}

export function demoInfo(): PetInfo & { emoji?: string; moodAr?: string } {
  const pet = DEMO_PETS.find((p) => p.slug === demoState.active);
  return {
    enabled: demoState.enabled,
    slug: demoState.active,
    displayName: demoState.names[demoState.active] ?? pet?.displayName ?? null,
    scale: demoState.scale,
    spritesheetRevision: "demo-1",
    emoji: pet?.emoji ?? "🐾",
    moodAr: pet?.moodAr ?? "",
  };
}

/** تنفيذ إجراء بتكس في وضع المعاينة — نفس منطق /selena/api/pets */
export function demoAction(action: string, slug: string, name: string, scale: number): boolean {
  switch (action) {
    case "select":
      if (DEMO_PETS.some((p) => p.slug === slug)) demoState.active = slug;
      demoState.enabled = true;
      return true;
    case "rename": {
      const clean = name.trim().slice(0, 40);
      if (clean) demoState.names[slug] = clean;
      return true;
    }
    case "remove": {
      if (demoState.active === slug) {
        demoState.enabled = false;
        demoState.active = "";
      }
      return true;
    }
    case "disable":
      demoState.enabled = false;
      return true;
    case "scale": {
      if (Number.isFinite(scale)) demoState.scale = Math.min(3, Math.max(0.5, scale));
      return true;
    }
    default:
      return false;
  }
}

export function isPreview(): boolean {
  return !isProdBackend();
}
