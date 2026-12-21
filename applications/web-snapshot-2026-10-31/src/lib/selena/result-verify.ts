// ═══════════════════════════════════════════════════════════════════
// result-verify.ts — التحقق الفعلي من النواتج (B5P3 → B6P6 restore).
//
// «الأداة قالت نجحت» مش دليل — الناتج بيتفحص من مصدره بالملكية:
//   • user-file: صف FileAsset في قاعدة البيانات بيتقرأ فعليًا
//     (ملكية + وجود + حجم غير صفري). الملف المشترك في الجلسة
//     لازم يكون ملك صاحب الجلسة.
//
// عقد الجسر (hermes-agent.ts): verifyArtifacts(items) → outcomes
// [{ok, labelAr}] + verificationFooter(outcomes) → نص الفوتر (أو ""
// لو مفيش نتائج). الفشل بيتلقط برا — التسليم بيكمل بصدق بلا فوتر
// وهمي.
// ═══════════════════════════════════════════════════════════════════
import { db } from "@/lib/db";

export type VerifyKind = "user-file";

export interface VerifyItem {
  kind: VerifyKind;
  /** FileAsset id أو الاسم */
  ref: string;
  ownerId?: string;
  labelAr: string;
}

export interface VerifyOutcome {
  ok: boolean;
  labelAr: string;
  reasonAr?: string;
}

// ─── التحقق الفعلي ────────────────────────────────────────────────
export async function verifyArtifacts(items: VerifyItem[]): Promise<VerifyOutcome[]> {
  const outcomes: VerifyOutcome[] = [];
  for (const it of items) {
    if (it.kind === "user-file") {
      try {
        // ref = FileAsset id (uuid) → صف حقيقي بملكية
        let row: { id: string; userId: string; size: number } | null = null;
        if (/^[0-9a-f-]{16,}$/i.test(it.ref)) {
          row = await db.fileAsset.findUnique({
            where: { id: it.ref },
            select: { id: true, userId: true, size: true },
          });
        }
        if (!row) {
          // fallback بالاسم داخل ملكية صاحب الجلسة
          row = await db.fileAsset.findFirst({
            where: it.ownerId
              ? { name: it.ref, userId: it.ownerId }
              : { name: it.ref },
            select: { id: true, userId: true, size: true },
          });
        }
        if (!row) {
          outcomes.push({ ok: false, labelAr: it.labelAr, reasonAr: "الناتج مش موجود في المكتبة" });
          continue;
        }
        if (it.ownerId && row.userId !== it.ownerId) {
          outcomes.push({ ok: false, labelAr: it.labelAr, reasonAr: "الناتج مسجّل على ملكية مختلفة" });
          continue;
        }
        if (row.size <= 0) {
          outcomes.push({ ok: false, labelAr: it.labelAr, reasonAr: "الناتج فاضي (صفر بايت)" });
          continue;
        }
        outcomes.push({ ok: true, labelAr: it.labelAr });
      } catch {
        outcomes.push({ ok: false, labelAr: it.labelAr, reasonAr: "تعذر التحقق من الناتج" });
      }
    } else {
      outcomes.push({ ok: false, labelAr: it.labelAr, reasonAr: "نوع ناتج غير مدعوم للتحقق" });
    }
  }
  return outcomes;
}

// ─── فوتر الترسيم ─────────────────────────────────────────────────
export function verificationFooter(outcomes: VerifyOutcome[]): string {
  if (!outcomes.length) return "";
  const passed = outcomes.filter((o) => o.ok).length;
  const lines = outcomes.map((o) => {
    const mark = o.ok ? "✅" : "⚠️";
    return `- ${mark} ${o.labelAr}${o.reasonAr ? ` — ${o.reasonAr}` : ""}`;
  });
  return [
    `**تحقق فعلي من النواتج: ${passed}/${outcomes.length} سليم**`,
    ...lines,
  ].join("\n");
}
