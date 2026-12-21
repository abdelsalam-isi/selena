// ═══════════════════════════════════════════════════════════════════
// Asset Pipeline (أمر المالك V27) — «أي شيء يرفعه المستخدم أو تولّده
// المنصة له يدخل مكتبته ويظهر في الشات»:
//   Create/Upload → Save → Associate with User → User Library →
//   usable reference → Display in Chat → باقي بعد انتهاء الشات
//
// العزل: كل الأصول بتتحفظ بـ userId وبتتقرا بفلتر الملكية — User A
// عمره ما يشوف أصول User B (DB records + API responses + Library).
// في السندبوكس: مالك واحد (dev). في الإنتاج: userId الحقيقي.
// ═══════════════════════════════════════════════════════════════════
import { db } from "@/lib/db";

export type AssetOrigin = "upload" | "generated" | "chat" | "live";
export type AssetType = "image" | "audio" | "video" | "file" | "note";

function assetTypeFromMime(mime: string, name = ""): AssetType {
  const m = String(mime || "").toLowerCase();
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("audio/")) return "audio";
  if (m.startsWith("video/")) return "video";
  if (/pdf|doc|txt|md|csv|json|xml|html|js|ts|py|sheet|msword|officedocument/.test(m) || /\.(txt|md|csv|json|pdf|docx?|xlsx?)$/i.test(name)) return "file";
  return "file";
}

export interface SaveAssetInput {
  userId: string | null;
  origin: AssetOrigin;
  name: string;
  mime: string;
  dataBase64: string; // بدون data: prefix
  fileId?: string | null; // V28 — ربط بأصل الـfilesystem الدايم
  meta?: Record<string, unknown>;
}

/** حفظ أصل في مكتبة المستخدم — البيبين لكل المشاركين (الشات + المكتبة) */
export async function saveAssetToLibrary(input: SaveAssetInput): Promise<string | null> {
  try {
    const type = assetTypeFromMime(input.mime, input.name);
    const row = await db.libraryItem.create({
      data: {
        userId: input.userId ?? null,
        origin: input.origin,
        type,
        name: input.name.slice(0, 200),
        mime: input.mime.slice(0, 100),
        size: Math.ceil((input.dataBase64.length * 3) / 4),
        dataBase64: input.dataBase64.slice(0, 10 * 1024 * 1024),
        fileId: input.fileId ?? null,
        meta: input.meta ? JSON.stringify(input.meta).slice(0, 4000) : null,
      },
    });
    return row.id;
  } catch {
    return null; // حفظ المكتبة ميسش بيكسرش الشات — الأصل موجود كمرفق
  }
}

/** فلتر المكتبة بملكية المستخدم (العزل الكامل — أمر المالك):
 *  المستخدم الحقيقي بيشوف أصوله بس · مستخدم السندبوكس (dev) بيرث
 *  الصفوف القديمة اللي كانت قبل إضافة العزل · المجهول: مفيش حاجة */
export function libraryOwnershipFilter(
  userId: string | null
): { userId: string } | { OR: { userId: string | null }[] } {
  if (!userId) return { userId: "__none__" };
  if (userId === "dev") return { OR: [{ userId }, { userId: null }] };
  return { userId };
}
