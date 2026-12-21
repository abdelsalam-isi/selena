// POST /selena/api/video-lectures/[id]/resume — استئناف من حالة error فقط.
import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { readVideoJob, writeVideoJob, publicVideoJob, forgeResume } from "@/lib/selena/video-lectures";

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
  if (job.state !== "error") return err(400, "الاستئناف متاح من حالة الخطأ فقط");
  if (!job.forgeJobId) return err(400, "الشغلانة دي لم تصل لخدمة الفيديو أصلًا — أعد إرسالها كشغلانة جديدة");
  const r = await forgeResume(job.forgeJobId);
  if (!r.ok) return err(502, r.error ?? "الاستئناف فشل");
  job.state = "queued";
  job.error = null;
  job.errorKind = null;
  // P0-GATE 2C: do not carry the old failure's step/detail into the resumed
  // job — a `queued` job must not display a "failed" step. Stage/progress
  // stay as last-known position; the next Forge poll overwrites them.
  job.detail = null;
  job.step = null;
  job.updatedAt = new Date().toISOString();
  await writeVideoJob(job);
  return NextResponse.json({ job: publicVideoJob(job) });
}
