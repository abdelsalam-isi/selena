// POST /selena/api/video-lectures/[id]/cancel — إيقاف متابعة سيلينا فقط.
// صراحة: forge بلا endpoint إلغاء، فالخيط هناك قد يكمل في الخلفية —
// هذا المسار يوقف الاستطلاع ويسمّي السجل cancelled ولا يدّعي إيقافًا بعيدًا.
import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { readVideoJob, writeVideoJob, publicVideoJob } from "@/lib/selena/video-lectures";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };
const err = (status: number, message: string) =>
  NextResponse.json({ error: { code: status, message } }, { status });

export async function POST(req: NextRequest, { params }: Params) {
  const user = await resolveUser(req);
  if (!user.authenticated) return err(401, "سجّل الدخول الأول");
  const uid = ownerFilterUserId(user);
  if (!uid) return err(401, "سجّل الدخول الأول");
  const { id } = await params;
  const job = await readVideoJob(uid, id);
  if (!job) return err(404, "الشغلانة مش موجودة");
  if (job.state === "done" || job.state === "cancelled") {
    return NextResponse.json({ job: publicVideoJob(job), note: "الشغلانة منتهية بالفعل — لا إلغاء عليها" });
  }
  job.state = "cancelled";
  job.updatedAt = new Date().toISOString();
  await writeVideoJob(job);
  return NextResponse.json({
    job: publicVideoJob(job),
    note: "تم إيقاف المتابعة من سيلينا. خدمة الفيديو قد تكمل الشغلانة في الخلفية لأنها لا تدعم الإلغاء عن بُعد.",
  });
}
