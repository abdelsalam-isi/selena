import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { libraryOwnershipFilter } from "@/lib/selena/assets";
import { getFileStatus, getFileForUser, saveUserFileWithStatus } from "@/lib/selena/user-files";

export const dynamic = "force-dynamic";

// ═══ مكتبة المستخدم (أمر المالك V27) — مربوطة بالمالك مع عزل كامل:
// كل مستخدم بيشوف أصوله بس (uploads + generated + chat). ═══
export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  const items = await db.libraryItem.findMany({
    where: libraryOwnershipFilter(uid),
    orderBy: { createdAt: "desc" },
    take: 200,
    select: { id: true, fileId: true, type: true, name: true, origin: true, url: true, mime: true, size: true, createdAt: true, dataBase64: true },
  });
  // PROMPT3-FINAL — حالة كل عنصر بعقد الملفات الموحّد: عنصر مرتبط
  // بـ FileAsset يأخذ حالته المفحوصة؛ عنصر بلا fileId لكن ببيانات DB
  // جاهز من DB؛ عنصر برابط خارجي فقط حالته unknown (لا يُجلب الرابط
  // من السيرفر أبدًا — منع open-redirect/SSRF كما في download).
  const statuses = await Promise.all(
    items.map(async (i) => {
      if (i.fileId) {
        const st = await getFileStatus(uid ?? "", i.fileId).catch(() => null);
        if (st) return { status: st.status, ready: st.ready, extraction: st.extraction };
        return { status: "failed" as const, ready: false, extraction: "failed" as const };
      }
      if (i.dataBase64) return { status: "ready" as const, ready: true, extraction: "pending" as const };
      return { status: "unknown" as const, ready: false, extraction: "skipped" as const };
    })
  );
  return NextResponse.json(
    {
      items: items.map((i, idx) => ({
        id: i.id,
        fileId: i.fileId,
        type: i.type,
        origin: i.origin,
        name: i.name,
        url: i.url,
        mime: i.mime,
        size: i.size,
        createdAt: i.createdAt.toISOString(),
        fileStatus: statuses[idx].status,
        ready: statuses[idx].ready,
        extraction: statuses[idx].extraction,
      })),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "هوية المستخدم غير متوفرة — سجّل الدخول مجددًا" } }, { status: 401 });
  }
  const body = await req.json().catch(() => ({}));
  if (typeof body.name !== "string" || !body.name.trim()) {
    return NextResponse.json({ error: { code: 400, message: "الاسم مطلوب" } }, { status: 400 });
  }
  // PROMPT3-FINAL — إصلاح فقدان المعرف: POST كان يتجاهل body.fileId
  // تمامًا، فيُنشأ عنصر مكتبة بلا رابط لأصل الملف. الآن: fileId صالح
  // ومملوك يُحفظ؛ fileId غير صالح/غير مملوك يُرفض بسبب صريح (لا صمت)؛
  // وبيانات بلا fileId تُنشئ FileAsset وتربطه (فشل الإنشاء لا يكسر
  // حفظ عنصر المكتبة نفسه).
  let fileId: string | null = null;
  if (typeof body.fileId === "string" && body.fileId) {
    const owned = await getFileForUser(uid, body.fileId).catch(() => null);
    if (!owned) {
      return NextResponse.json(
        { error: { code: 400, message: "الملف المرتبط غير موجود أو غير متاح لهذا الحساب", reason: "file_not_found" } },
        { status: 400 }
      );
    }
    fileId = owned.id;
  } else if (typeof body.dataBase64 === "string" && body.dataBase64.length > 0 && body.dataBase64.length < 11 * 1024 * 1024) {
    const saved = await saveUserFileWithStatus({
      userId: uid,
      category: "library",
      origin: ["upload", "generated", "chat", "live"].includes(String(body.origin)) ? String(body.origin) : "upload",
      name: body.name.trim().slice(0, 200),
      mime: typeof body.mime === "string" ? body.mime : "application/octet-stream",
      dataBase64: String(body.dataBase64).replace(/^data:[^,]+,/, ""),
    }).catch(() => null);
    if (saved && saved.ok) fileId = saved.file.id;
  }
  const item = await db.libraryItem.create({
    data: {
      userId: uid,
      origin: ["upload", "generated", "chat", "live"].includes(String(body.origin))
        ? String(body.origin)
        : "upload",
      type: String(body.type ?? "file").slice(0, 30),
      name: body.name.trim().slice(0, 200),
      url: typeof body.url === "string" ? body.url.slice(0, 1000) : null,
      content: typeof body.content === "string" ? body.content.slice(0, 50000) : null,
      mime: typeof body.mime === "string" ? body.mime.slice(0, 100) : null,
      size: Number.isFinite(Number(body.size)) ? Number(body.size) : null,
      dataBase64:
        typeof body.dataBase64 === "string" && body.dataBase64.length < 11 * 1024 * 1024
          ? body.dataBase64
          : null,
      fileId,
    },
  });
  return NextResponse.json({ id: item.id, name: item.name, type: item.type, origin: item.origin, fileId, fileStatus: fileId ? "uploaded" : "unknown" });
}
