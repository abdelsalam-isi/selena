import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser } from "@/lib/selena/auth";
import { isProdBackend } from "@/lib/selena/llm";
import { gatewayCall } from "@/lib/selena/gateway";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// ═══════════════════════════════════════════════════════════════════
// GET /selena/api/admin/files — ملفات الأدمن الحقيقية (V36-6c):
//
// المشكلة (الفحص الجنائي V36-5): المسار كان بينادي هرمس
// GET /api/files ويرجّع رده كما هو — لكن هرمس بيرجّع
// ManagedFilesResponse {path, parent, entries:[{name, path,
// is_directory, size, mtime, mime_type}], root, locked_root,
// can_change_path} — مش {folders, files} → الصفحة كانت فاضية رغم
// إن هرمس فيه ملفات حقيقية.
//
// الحل هنا: تحويل entries هرمس لشكل الصفحة الحالي:
//  • ملف: {id: path, name, folderId: "hermes", size, mime (من
//    mime_type/التخمين من الامتداد), updated: ISO من mtime,
//    origin: "hermes", path} — شريحة أصل «من مساحة هرمس» في الواجهة.
//  • مجلد: {name, path} — للتنقل (البجين بيبعت ?path= تاني).
//  • parent: للرجوع لفوق.
// الإنتاج (Hermes متاح): المصدر الأساسي. لو هرمس فشل → التجميع من
// الداتابيز (بيانات حقيقية كمان) بعلم hermesError صادق. السندبوكس:
// التجميع من الداتابيز المحلية زي ما هو.
// ═══════════════════════════════════════════════════════════════════

interface FileRow {
  id: string;
  name: string;
  folderId: string; // generated | images | videos | audio | files | chat | hermes
  size: number;
  mime: string;
  updated: string;
  origin?: string;
  path?: string; // للمصدر الهرمسي: مسار الملف الكامل (للتنزيل/المسح)
  userName?: string;
}

interface DirRow {
  name: string;
  path: string;
}

function folderOf(origin: string, type: string): string {
  if (origin === "generated") return "generated";
  if (type === "image") return "images";
  if (type === "video") return "videos";
  if (type === "audio") return "audio";
  return "files";
}

/** تخمين MIME من الامتداد (هرمس بيرجّع mime_type للملفات؛ null للمجلدات) */
function guessMime(name: string): string {
  const ext = name.slice(name.lastIndexOf(".")).toLowerCase();
  const map: Record<string, string> = {
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
    ".webp": "image/webp", ".svg": "image/svg+xml", ".bmp": "image/bmp",
    ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".m4a": "audio/mp4",
    ".flac": "audio/flac", ".opus": "audio/ogg",
    ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime",
    ".pdf": "application/pdf",
    ".zip": "application/zip", ".gz": "application/gzip", ".tar": "application/x-tar",
    ".json": "application/json", ".csv": "text/csv",
    ".txt": "text/plain", ".md": "text/markdown", ".log": "text/plain",
  };
  return map[ext] ?? "application/octet-stream";
}

/** تحويل رد هرمس (ManagedFilesResponse) لشكل الصفحة */
function mapHermesFiles(raw: unknown): {
  hermes: { path: string; parent: string | null; root: string | null };
  dirs: DirRow[];
  files: FileRow[];
} | null {
  const d = (raw ?? {}) as Record<string, unknown>;
  const entries = Array.isArray(d.entries) ? d.entries : null;
  if (!entries) return null;
  const files: FileRow[] = [];
  const dirs: DirRow[] = [];
  for (const item of entries) {
    const e = (item ?? {}) as Record<string, unknown>;
    const name = String(e.name ?? "").trim();
    const path = String(e.path ?? "").trim();
    if (!name || !path) continue;
    if (e.is_directory === true || e.is_dir === true) {
      dirs.push({ name, path });
      continue;
    }
    const mtime = Number(e.mtime ?? 0);
    const size = Number(e.size ?? 0);
    files.push({
      id: path,
      name,
      folderId: "hermes",
      size: Number.isFinite(size) ? size : 0,
      mime: typeof e.mime_type === "string" && e.mime_type ? e.mime_type : guessMime(name),
      updated: Number.isFinite(mtime) && mtime > 0 ? new Date(mtime * 1000).toISOString() : new Date(0).toISOString(),
      origin: "hermes",
      path,
    });
  }
  files.sort((a, b) => (a.updated < b.updated ? 1 : -1));
  return {
    hermes: {
      path: String(d.path ?? ""),
      parent: typeof d.parent === "string" ? d.parent : null,
      root: typeof d.root === "string" ? d.root : null,
    },
    dirs,
    files,
  };
}

export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  if (user.role !== "admin" && user.role !== "superadmin") {
    return NextResponse.json({ error: { code: 403, message: "للإدارة بس" } }, { status: 403 });
  }

  // ── الإنتاج: مساحة ملفات هرمس الحقيقية (مع دعم التنقل ?path=) ──
  if (isProdBackend()) {
    const dirPath = req.nextUrl.searchParams.get("path") ?? "";
    // AUDIT-C: رفض تسلسل المسارات قبل التمرير للبوابة — نفس قاعدة
    // DELETE أدناه (كان ?path= يُمرَّر بلا أي فحص من سيلينا).
    if (dirPath.includes("..")) {
      return NextResponse.json({ error: { code: 400, message: "مسار غير صالح" } }, { status: 400 });
    }
    const query = dirPath ? { path: dirPath } : undefined;
    try {
      const res = await gatewayCall(
        "dashboard",
        "/api/files",
        "GET",
        undefined,
        query,
        req.headers.get("cookie") ?? ""
      );
      if (res.ok) {
        const mapped = mapHermesFiles(res.data);
        if (mapped) {
          return NextResponse.json(
            {
              preview: false,
              source: "hermes",
              hermes: mapped.hermes,
              dirs: mapped.dirs,
              folders: [],
              files: mapped.files.slice(0, 400),
              storage: null, // هرمس ما بيرجعش سعة قرص في الرد — ممنوع اختراع رقم
            },
            { headers: { "Cache-Control": "no-store" } }
          );
        }
      }
      // هرمس فشل أو شكل غريب → نكمل بالتجميع الحقيقي من الداتابيز
      // مع علم صادق يوصل للواجهة (بدل إخفاء الفشل).
    } catch {
      // هرمش متاحش (شبكة/مهلة) — نكمل بالتجميع ونعلّم الخطأ
    }
  }

  // ── التجميع الحقيقي من الداتابيز (سندبوكس / فallback الإنتاج) ──
  try {
    const [attachments, libraryItems, sessions, messages, tasks, orders] = await Promise.all([
      db.attachment.findMany({
        orderBy: { createdAt: "desc" },
        take: 400,
        select: { id: true, name: true, mime: true, size: true, createdAt: true },
      }),
      db.libraryItem.findMany({
        orderBy: { createdAt: "desc" },
        take: 400,
        select: { id: true, name: true, mime: true, size: true, type: true, origin: true, createdAt: true },
      }),
      db.chatSession.count(),
      db.message.count(),
      db.task.count(),
      db.paymentOrder.count(),
    ]);

    // حجم الداتابيز الفعلي على القرص
    let usedBytes = 0;
    try {
      const fs = await import("fs");
      const dbPath = process.env.DATABASE_URL?.replace("file:", "") || "./db/custom.db";
      usedBytes = fs.statSync(dbPath).size;
    } catch {
      usedBytes = 0;
    }

    const files: FileRow[] = [
      ...libraryItems.map((l) => ({
        id: l.id,
        name: l.name,
        folderId: folderOf(l.origin ?? "upload", l.type),
        size: l.size ?? 0,
        mime: l.mime ?? (l.type === "image" ? "image/png" : "application/octet-stream"),
        updated: l.createdAt.toISOString(),
        origin: l.origin ?? "upload",
      })),
      ...attachments.map((a) => ({
        id: a.id,
        name: a.name,
        folderId: "chat",
        size: a.size,
        mime: a.mime,
        updated: a.createdAt.toISOString(),
        origin: "chat-attachment",
      })),
    ].sort((x, y) => (x.updated < y.updated ? 1 : -1));

    const folders = [
      { id: "generated", nameAr: "الأصول المتولدة (AI)", icon: "✨" },
      { id: "images", nameAr: "الصور", icon: "🖼" },
      { id: "videos", nameAr: "الفيديوهات", icon: "🎬" },
      { id: "audio", nameAr: "الصوتيات", icon: "🎵" },
      { id: "files", nameAr: "الملفات", icon: "📄" },
      { id: "chat", nameAr: "مرفقات المحادثات", icon: "💬" },
    ].filter((f) => files.some((file) => file.folderId === f.id));

    return NextResponse.json(
      {
        preview: !isProdBackend(),
        source: "database",
        hermesError: isProdBackend()
          ? "مساحة ملفات هرمس مش متاحة دلوقتي — المعروض مجمّع من قاعدة بيانات المنصة."
          : undefined,
        dirs: [] as DirRow[],
        folders,
        files: files.slice(0, 300),
        storage: { usedBytes, totalBytes: 0 }, // 0 = غير محدود (تخزين الداتابيز)
        stats: {
          libraryItems: libraryItems.length,
          attachments: attachments.length,
          sessions,
          messages,
          tasks,
          orders,
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    return NextResponse.json(
      { error: { code: 502, message: (err as Error).message ?? "تعذر تجميع الملفات" } },
      { status: 502, headers: { "Cache-Control": "no-store" } }
    );
  }
}

// ═══════════════════════════════════════════════════════════════════
// DELETE /selena/api/admin/files — مسح ملف من مساحة هرمس (V36-6c).
//
// قرار الأمانة: اخترنا توصيل المسح (مش إخفائه) لأن:
//  • الـendpoint الهرمسي (web_routers/files.py:693 DELETE /api/files)
//    عنده حراسة صريحة: ممنوع مسح جذر الملفات + denylist للمسارات
//    الحساسة + سياسة المسار المُدار.
//  • الصفحة أدمن-بس + تأكيد صريح في الواجهة قبل النداء.
// المسح محصور على مصدر هرمس (kind=hermes) — ملفات الداتابيز
// المحلية بتمسح من مساراتها الأصلية كما كانت.
// ═══════════════════════════════════════════════════════════════════
export async function DELETE(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  if (user.role !== "admin" && user.role !== "superadmin") {
    return NextResponse.json({ error: { code: 403, message: "للإدارة بس" } }, { status: 403 });
  }
  const body = (await req.json().catch(() => ({}))) as { kind?: string; path?: string };
  if (body.kind !== "hermes") {
    return NextResponse.json(
      { error: { code: 400, message: "المسح من هنا للمصدر الهرمسي بس (kind=hermes) — ملفات المكتبة بتتمسح من مسارها الأصلي" } },
      { status: 400 }
    );
  }
  const path = String(body.path ?? "").trim();
  if (!path || path.includes("..")) {
    return NextResponse.json({ error: { code: 400, message: "مسار غير صالح" } }, { status: 400 });
  }
  if (!isProdBackend()) {
    return NextResponse.json(
      {
        preview: true,
        messageAr: "وضع معاينة — المسح بيتنفذ على مساحة هرمس في الإنتاج بس (DELETE /api/files هناك).",
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  }
  try {
    const res = await gatewayCall(
      "dashboard",
      "/api/files",
      "DELETE",
      { path },
      undefined,
      req.headers.get("cookie") ?? ""
    );
    const detail = (res.data as { detail?: string } | null)?.detail;
    if (!res.ok) {
      return NextResponse.json(
        { error: { code: res.status, message: detail ?? `تعذر المسح (${res.status})` } },
        { status: res.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json(
      { ok: true, path, source: "hermes" },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    return NextResponse.json(
      { error: { code: 502, message: (err as Error).message ?? "مفيش اتصال بمساحة هرمس" } },
      { status: 502 }
    );
  }
}
