// /api/v1/files — قائمة ورفع ملفات المستخدم (نفس عزل الإنتاج بالملكية)
import { NextRequest, NextResponse } from "next/server";
import { authenticateApiRequest } from "@/lib/selena/api-auth";
import {
  listUserFiles,
  saveUserFile,
  ensureUserTree,
  type FileCategory,
} from "@/lib/selena/user-files";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const CATS: FileCategory[] = ["uploads", "generated", "library", "downloads"];

export async function GET(req: NextRequest) {
  const auth = await authenticateApiRequest(req, "files");
  if (!auth.ok) return NextResponse.json({ error: { code: auth.code, message: auth.message } }, { status: auth.status });
  const uid = String(auth.caller.user.userId);
  const cat = req.nextUrl.searchParams.get("category");
  const query = req.nextUrl.searchParams.get("q") ?? undefined;
  const category = cat && CATS.includes(cat as FileCategory) ? (cat as FileCategory) : undefined;
  await ensureUserTree(uid).catch(() => undefined);
  const files = await listUserFiles(uid, { category, query });
  return NextResponse.json(
    { files, total: files.length, categories: CATS },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(req: NextRequest) {
  const auth = await authenticateApiRequest(req, "files", "upload");
  if (!auth.ok) return NextResponse.json({ error: { code: auth.code, message: auth.message } }, { status: auth.status });
  const uid = String(auth.caller.user.userId);
  const body = (await req.json().catch(() => ({}))) as {
    name?: string;
    mime?: string;
    dataBase64?: string;
    category?: string;
    origin?: string;
    meta?: Record<string, unknown>;
  };
  const name = String(body.name ?? "").trim();
  const dataBase64 = String(body.dataBase64 ?? "").replace(/^data:[^,]+,/, "");
  if (!name || !dataBase64) {
    return NextResponse.json({ error: { code: 400, message: "name و dataBase64 مطلوبين" } }, { status: 400 });
  }
  if (dataBase64.length > 11 * 1024 * 1024) {
    return NextResponse.json({ error: { code: 413, message: "الملف أكبر من 10MB" } }, { status: 413 });
  }
  const category = CATS.includes(body.category as FileCategory) ? (body.category as FileCategory) : "uploads";
  const saved = await saveUserFile({
    userId: uid,
    category,
    origin: body.origin ?? "api",
    name,
    mime: String(body.mime || "application/octet-stream"),
    dataBase64,
    meta: body.meta,
  });
  if (!saved) {
    return NextResponse.json({ error: { code: 500, message: "تعذر حفظ الملف" } }, { status: 500 });
  }
  return NextResponse.json({ file: saved }, { status: 201 });
}
