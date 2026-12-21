// GET/DELETE /selena/api/video-lectures/[id] — استطلاع شغلانة + حذف سجلها.
// الاستطلاع: إن كانت الحالة نهائية يُعاد السجل المخزون بلا نداء forge.
// وإلا يُستطلع forge من السيرفر، وتُعقَّم النتيجة، وتُنسخ المخرجات عند done.
// forge 404 → محاولة استئناف واحدة ثم إعادة استطلاع؛ ثم خطأ صريح.
// forge غير متاح → آخر حالة معروفة + stale:true (لا تقدّم مزيّف).
import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import {
  readVideoJob, publicVideoJob, refreshVideoJob, deleteVideoJob,
} from "@/lib/selena/video-lectures";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };
const err = (status: number, message: string) =>
  NextResponse.json({ error: { code: status, message } }, { status });
const TERMINAL = new Set(["done", "error", "cancelled"]);

export async function GET(req: NextRequest, { params }: Params) {
  const user = await resolveUser(req);
  if (!user.authenticated) return err(401, "سجّل الدخول الأول");
  const uid = ownerFilterUserId(user);
  if (!uid) return err(401, "سجّل الدخول الأول");
  const { id } = await params;
  const job = await readVideoJob(uid, id);
  if (!job) return err(404, "الشغلانة مش موجودة");
  if (TERMINAL.has(job.state)) return NextResponse.json({ job: publicVideoJob(job) }, { headers: { "Cache-Control": "no-store" } });
  const { job: updated, stale } = await refreshVideoJob(job);
  if (stale) {
    return NextResponse.json(
      { job: publicVideoJob(updated), stale: true, staleNote: "خدمة الفيديو غير متاحة الآن — حالتك المحفوظة معروضة، والتحديث سيعود تلقائيًا" },
      { headers: { "Cache-Control": "no-store" } }
    );
  }
  return NextResponse.json({ job: publicVideoJob(updated) }, { headers: { "Cache-Control": "no-store" } });
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const user = await resolveUser(req);
  if (!user.authenticated) return err(401, "سجّل الدخول الأول");
  const uid = ownerFilterUserId(user);
  if (!uid) return err(401, "سجّل الدخول الأول");
  const { id } = await params;
  const ok = await deleteVideoJob(uid, id);
  if (!ok) return err(404, "الشغلانة مش موجودة");
  return NextResponse.json({ ok: true });
}
