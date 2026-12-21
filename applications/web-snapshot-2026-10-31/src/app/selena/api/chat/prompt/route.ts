import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { answerPrompt } from "@/lib/selena/hermes-agent";

export const dynamic = "force-dynamic";

// VAULT-PROMPT (2026-10-07): إجابة برومبت سيرفر→عميل (خزنة/كود/إلخ).
// POST /selena/api/chat/prompt  { requestId, value }
// value = نص الإجابة (JSON string لمشروع الخزنة) أو null للرفض.
export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  let body: { requestId?: unknown; value?: unknown } = {};
  try { body = await req.json(); } catch { /* body غلط */ }
  const requestId = String(body?.requestId ?? "");
  if (!requestId) {
    return NextResponse.json({ error: { code: 400, message: "requestId مطلوب" } }, { status: 400 });
  }
  const value = body?.value === null || body?.value === undefined ? null : String(body.value);
  const ok = answerPrompt(requestId, value);
  return NextResponse.json({ ok });
}
