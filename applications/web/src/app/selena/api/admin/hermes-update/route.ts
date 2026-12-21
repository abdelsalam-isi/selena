import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { isProdBackend } from "@/lib/selena/llm";
import { execFile } from "child_process";
import { promisify } from "util";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const run = promisify(execFile);

// ═══════════════════════════════════════════════════════════════════
// زرار الأدمن (أمر المالك): «تعملي زرار جديد ف الإعدادات بتاعت الادمن
// اني لما اعمل من خلاله تحديث لهيرمس تلقائي بعديها يتفعل الباتش بتاع
// سيلينا علشان ترجع لطبيعتها» — POST يشغّل `hermes update` (الـwrapper
// المحمي بيعمل التحديث + selena-restore.sh اللي بيرجّع باتش سيلينا
// وبيعيد تشغيل الخدمات ويعمل فحص صحة). الأدمن بس.
// ═══════════════════════════════════════════════════════════════════

const UPDATE_LOGS: string[] = [];
let running = false;
let lastRun: { at: string; ok: boolean; log: string[] } | null = null;

// P0.10 (أمر المالك): حالة التحديث/اللوجز معلومات إدارية — الأدمن بس.
// GET قبل كده كان مكشوف لأي مستخدم/مجهول.
export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json(
      { error: { code: 401, message: "سجّل الدخول الأول" } },
      { status: 401 }
    );
  }
  if (!(user.role === "admin" || user.role === "superadmin")) {
    return NextResponse.json(
      { error: { code: 403, message: "الزرار ده للأدمن بس" } },
      { status: 403 }
    );
  }
  return NextResponse.json({
    running,
    lastRun,
    mode: isProdBackend() ? "prod" : "preview",
  });
}

export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  const isAdmin = user.role === "admin" || user.role === "superadmin";
  if (!user.authenticated) {
    return NextResponse.json(
      { error: { code: 401, message: "سجّل الدخول الأول" } },
      { status: 401 }
    );
  }
  if (!isAdmin) {
    return NextResponse.json(
      { error: { code: 403, message: "الزرار ده للأدمن بس" } },
      { status: 403 }
    );
  }
  if (running) {
    return NextResponse.json({ error: { code: 409, message: "التحديث شغال بالفعل — استنى يخلص" } }, { status: 409 });
  }

  running = true;
  const log: string[] = [];
  UPDATE_LOGS.length = 0;
  const startedAt = new Date().toISOString();

  if (!isProdBackend()) {
    // محاكاة كاملة في المعاينة — بنفس مراحل الـwrapper الحقيقي
    const steps = [
      "[معاينة] selena-guard: بدأ تحديث هيرمس…",
      "[معاينة] ١/٦ تنزيل أحدث نسخة هيرمس… ✓",
      "[معاينة] ٢/٦ تثبيت الاعتماديات… ✓",
      "[معاينة] ٣/٦ إعادة تشغيل الداشبورد… ✓",
      "[معاينة] selena-restore: استرجاع ملفات باتش سيلينا (١٧١ ملف)… ✓",
      "[معاينة] ٤/٦ بوابة py_compile… ✓",
      "[معاينة] ٥/٦ تأكيد 3bsaya = superadmin… ✓",
      "[معاينة] ٦/٦ إعادة تشغيل الجيتاوي + فحص الصحة… ✓",
      "[معاينة] سيلينا رجعت لطبيعتها — التحديث تم في وضع المعاينة",
    ];
    for (const s of steps) {
      await new Promise((r) => setTimeout(r, 550));
      log.push(s);
      UPDATE_LOGS.push(s);
    }
    lastRun = { at: startedAt, ok: true, log };
    running = false;
    return NextResponse.json({ ok: true, preview: true, log });
  }

  // الإنتاج: hermes update الحقيقي (wrapper: تحديث + استرجاع باتش سيلينا)
  // إصلاح V24: خطأ «Python 3.14.7 incompatible» — هيرمس بيشغّل uv
  // فبيلاقي CPython 3.14.7 (المثبت في tools) وهي دي مش متوافقة مع
  // متطلباته. الحل: تثبيت بايثون ٣.١٢ المتوافق بـuv قبل التحديث
  // وتثبيت UV_PYTHON=3.12 في البيئة — فuv بيستخدمها بدل 3.14.
  const hermesEnv = (pyVersion: string) => ({
    ...process.env,
    HOME: "/root",
    // المفتاح: uv بيدور على المفسرو اللي في المتغير ده بدل أحدث واحد
    UV_PYTHON: pyVersion,
    PATH: process.env.PATH ?? "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
  });

  try {
    // ١) ثبت بايثون ٣.١٢ المتوافق (سريع لو موجود — بيطلع فورًا)
    try {
      log.push("تأمين بايثون ٣.١٢ المتوافق (إصلاح خطأ 3.14.7)…");
      const py = await run("/usr/local/bin/uv", ["python", "install", "3.12"], {
        timeout: 120000,
        maxBuffer: 4 * 1024 * 1024,
        env: hermesEnv("3.12"),
      });
      for (const line of String(py.stdout ?? "").split("\n")) {
        if (line.trim()) log.push(line.trim().slice(0, 240));
      }
      log.push("بايثون ٣.١٢ جاهز ✓");
    } catch (pyErr) {
      // مش قاتل — ممكن يكون متثبت بالفعل؛ نجرب نكمل
      log.push(`تثبيت بايثون ٣.١٢: ${String((pyErr as Error).message ?? "").slice(0, 160)} — نكمل بالمتاح`);
    }

    // ٢) التحديث نفسه — بـUV_PYTHON=3.12
    const { stdout } = await run("/usr/local/bin/hermes", ["update"], {
      timeout: 240000,
      maxBuffer: 10 * 1024 * 1024,
      env: hermesEnv("3.12"),
    });
    const text = String(stdout ?? "");
    for (const line of text.split("\n")) {
      if (line.trim()) log.push(line.trim().slice(0, 240));
    }

    // ٢.٥) إصلاح ملكية ما بعد التحديث (درس انهيار ٢٥ سبتمبر): التحديث
    // بيكتب ملفات باسم root والباقي ختم 600 — والداشبورد شغال باسم
    // selena فمش بيقدر يبني الـWeb UI ولا يقرا الختم → crash loop.
    // الترميم ده بيتأكد إن السيرفر يفضل شغال مهما حصل في التحديث.
    try {
      log.push("ترميم ملكية الملفات بعد التحديث (حماية الداشبورد)…");
      await run("/bin/bash", [
        "-lc",
        [
          "chown -R selena:selena /usr/local/lib/hermes-agent",
          "chmod 644 /usr/local/lib/hermes-agent/install-stamp.json 2>/dev/null || true",
          "chmod 644 /usr/local/lib/hermes-agent/pm/lock.json 2>/dev/null || true",
        ].join(" && "),
      ], { timeout: 120000, maxBuffer: 4 * 1024 * 1024 });
      log.push("الملكية اتصلحت — الداشبورد هيقدر يبني ويقرا ✓");
    } catch (fixErr) {
      log.push(`ترميم الملكية: ${String((fixErr as Error).message ?? "").slice(0, 160)} — كمّل بالمتاح`);
    }

    const ok = /Final exit=0|exit=0/i.test(text) || (!/Final exit=[1-9]/i.test(text) && /restore finished/i.test(text));
    lastRun = { at: startedAt, ok, log };
    return NextResponse.json({ ok, log });
  } catch (err) {
    const msg = (err as Error).message ?? "فشل التحديث";
    log.push(msg.slice(0, 500));
    // إصلاح إضافي: لو لسه بيقول «incompatible» — نعيد المحاولة بمسار
    // بايثون النظام مباشرة (بعض نسخ هيرمس بتتجاهل UV_PYTHON)
    if (/incompatible|interpreter|3\.14/i.test(msg)) {
      try {
        log.push("إعادة محاولة ببايثون النظام مباشرة…");
        const retry = await run("/usr/local/bin/hermes", ["update"], {
          timeout: 240000,
          maxBuffer: 10 * 1024 * 1024,
          env: {
            ...hermesEnv("3.12"),
            UV_PYTHON: "/usr/bin/python3",
            HERMES_PYTHON: "/usr/bin/python3",
          },
        });
        const rtext = String(retry.stdout ?? "");
        for (const line of rtext.split("\n")) {
          if (line.trim()) log.push(line.trim().slice(0, 240));
        }
        const ok2 = /Final exit=0|exit=0/i.test(rtext) || (!/Final exit=[1-9]/i.test(rtext) && /restore finished/i.test(rtext));
        lastRun = { at: startedAt, ok: ok2, log };
        return NextResponse.json({ ok: ok2, log });
      } catch (retryErr) {
        const rmsg = (retryErr as Error).message ?? "";
        log.push(rmsg.slice(0, 500));
        lastRun = { at: startedAt, ok: false, log };
        return NextResponse.json(
          {
            error: {
              code: 500,
              message:
                "التحديث فشل: مشكلة توافق بايثون (3.14.7 غير متوافقة مع هيرمس). جرب: uv python install 3.12 على السيرفر ثم أعد الزرار — أو شوف اللوج.",
            },
            log,
          },
          { status: 500 }
        );
      }
    }
    lastRun = { at: startedAt, ok: false, log };
    return NextResponse.json(
      { error: { code: 500, message: "التحديث فشل — راجع اللوج" }, log },
      { status: 500 }
    );
  } finally {
    running = false;
  }
}
