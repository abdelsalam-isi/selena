import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser } from "@/lib/selena/auth";

export const dynamic = "force-dynamic";

// ═══════════════════════════════════════════════════════════════════
// شروط الاستخدام (ISO-LOGIN 2026-10-05):
//   GET  → عام (صفحة الدخول بتجيبه قبل تسجيل الدخول — مفيش auth)
//   POST → سوبر أدمن بس (تحديث نص الشروط من صفحة الأدمن)
// المصدر: Setting(legal.termsAr). لو مفيش صف → النص الافتراضي تحت.
// النص HTML موثوق (السوبر أدمن بس اللي يقدر يكتبه) — صفحة الدخول
// بتعمله inject جوه نافذة الموافقة.
// ═══════════════════════════════════════════════════════════════════

const SETTING_KEY = "legal.termsAr";

const DEFAULT_TERMS_AR = `<h3>1. قبول الشروط</h3>
<p>باستخدامك منصة <strong>سيلينا AI</strong> المقدّمة من <strong>ISI Company</strong>، فأنت موافق على كل الشروط اللي تحت. لو مش موافق، من فضلك ما تكملش تسجيل الدخول.</p>
<h3>2. الاشتراك والدفع</h3>
<p>الخدمة بتوفّر باقات مدفوعة اختيارية. <span class="bad">أي مبلغ بيتحط في الحساب (رصيد / شحن / تجديد باقة) مش بيرجع نهائيًا</span> — فلوسك مش بترجع كاش ولا رصيد، فاتأكد إنك عايز الخدمة قبل ما تدفع.</p>
<h3>3. ممنوع التحايل</h3>
<p><span class="bad">التحايل على النظام ممنوع منعًا باتًا</span> — بأي شكل: استغلال ثغرات، انتحال هوية، إساءة استخدام الموديلات، محاولة الوصول لحسابات أو بيانات الغير، أو أي محاولة للتلاعب في العدّادات أو الفواتير.</p>
<p>في حالة وجود أي تحايل، بيتم:</p>
<ul>
  <li>إبلاغ المسؤولين والإداريين في الشركة فورًا.</li>
  <li><span class="bad">غلق حسابك ومنعك من استخدام المنصة مدى الحياة.</span></li>
</ul>
<h3>4. برنامج الإحالة (خصم 10%)</h3>
<p>لو جبت شخص وسجّل عن طريقك، وكتب في <strong>ملاحظات الشحن</strong> إنه جاي عن طريق جيميلك (وحط الجيميل بتاعك)، <span class="good">بيتم خصم 10% على أي باقة من اختيارك</span>.</p>
<h3>5. المحتوى والمسؤولية</h3>
<p>أنت المسؤول بالكامل عن أي محتوى ترفعه أو تولّده من خلال المنصة. ممنوع استخدام المنصة في أي نشاط غير قانوني أو مخالف.</p>
<h3>6. الخصوصية</h3>
<p>بياناتك محفوظة ومشفّرة، وبنستخدمها بس لتشغيل الخدمة وتحسينها. مش بنبيع بياناتك لأي طرف تالت.</p>
<h3>7. التعديلات على الشروط</h3>
<p>الشركة بتحق تعدّل الشروط دي في أي وقت، واستمرارك في الاستخدام معناه موافقتك على النسخة الأحدث.</p>
<h3>8. تواصل معنا</h3>
<p>لأي استفسار أو شكوى، كلّم إدارة المنصة من داخل الحساب.</p>
<p style="text-align:center;margin-top:18px"><strong>Powered By ISI Company — Owner: Abdelsalam</strong></p>`;

async function readTerms(): Promise<string> {
  const row = await db.setting.findUnique({ where: { key: SETTING_KEY } }).catch(() => null);
  const v = row?.value;
  return typeof v === "string" && v.trim().length > 0 ? v : DEFAULT_TERMS_AR;
}

export async function GET() {
  const terms = await readTerms();
  return NextResponse.json(
    { terms },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated || user.role !== "superadmin") {
    return NextResponse.json(
      { error: { code: 403, message: "تحديث شروط الاستخدام للسوبر أدمن بس" } },
      { status: 403 }
    );
  }
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const t = typeof body.terms === "string" ? body.terms.trim().slice(0, 20000) : "";
  if (!t) {
    return NextResponse.json(
      { error: { code: 400, message: "اكتب نص الشروط الأول" } },
      { status: 400 }
    );
  }
  await db.setting.upsert({
    where: { key: SETTING_KEY },
    update: { value: t },
    create: { key: SETTING_KEY, value: t },
  });
  return NextResponse.json({ ok: true, terms: t });
}
