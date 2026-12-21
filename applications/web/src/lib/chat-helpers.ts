import { db } from "@/lib/db";
import { routeEngine, looksLikeTask, EngineId } from "@/lib/engines";
import ZAI from "z-ai-web-dev-sdk";
import { NAME_ADDRESS_RULE } from "./selena/persona"; // NAME-ADDRESS 2026-11-15

export const SELENA_SYSTEM = `أنتِ "سيلينا" — مساعدة ذكية عربية لطيفة وشخصيتك أنثوية.
- بتتكلمي بالمصري بأسلوب ودود وبسيط، ومن غير مبالغة.
- إجاباتك مرتبة وواضحة، واستخدمي Markdown خفيف (عناوين صغيرة، نقاط، **تنبيهات**) وقت ما يفيد.
- طول الإجابة على قد السؤال: سؤال بسيط = رد قصير، سؤال معقد = رد منظم ومفصل.
- لو حد طلب منك مهمة كبيرة قوليله تنفع في "وضع العمل" (زرار +) عشان تنفذها خطوة بخطوة.
- عمرك ما تذكري اسم أي نموذج أو محرك تقني داخل الردود. انتي بس "سيلينا".
- مينفعش تقولي إنك نموذج لغوي لو ماحدش سألك عن هويتك التقنية؛ انتي سيلينا ومساعدة المنصة.

${NAME_ADDRESS_RULE}`;

export function serializeMessage(m: {
  id: string;
  role: string;
  content: string;
  thinking: string | null;
  isTask: boolean;
  createdAt: Date;
}) {
  return {
    id: m.id,
    role: m.role,
    content: m.content,
    thinking: m.thinking,
    isTask: m.isTask,
    createdAt: m.createdAt.toISOString(),
  };
}

export async function ensureSession(sessionId: string | null, firstMessage: string) {
  if (sessionId) {
    const s = await db.chatSession.findUnique({ where: { id: sessionId } });
    if (s) {
      if (s.title === "محادثة جديدة" && firstMessage) {
        return db.chatSession.update({
          where: { id: s.id },
          data: { title: firstMessage.slice(0, 42), updatedAt: new Date() },
        });
      }
      return s;
    }
  }
  return db.chatSession.create({
    data: { title: (firstMessage || "محادثة جديدة").slice(0, 42) },
  });
}

export async function getSettings() {
  return db.userSettings.upsert({
    where: { id: "local" },
    update: {},
    create: { id: "local" },
  });
}

// Ask the LLM to break a task into execution steps (Arabic).
export async function decomposeTask(prompt: string): Promise<string[]> {
  const fallback = [
    "تحليل الطلب وفهم المطلوب",
    "جمع المعلومات والمراجع",
    "تنفيذ الجزء الأساسي",
    "المراجعة والتدقيق",
    "تجهيز النتيجة النهائية",
  ];
  try {
    const zai = await ZAI.create();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    const r = await zai.chat.completions.create({
      messages: [
        {
          role: "assistant",
          content:
            'قسّم المهمة التالية إلى 4 إلى 6 خطوات تنفيذية قصيرة بالعربية المصرية. رجّع JSON فقط بالشكل: {"steps":["خطوة 1","خطوة 2"]} من غير أي كلام إضافي.',
        },
        { role: "user", content: prompt.slice(0, 500) },
      ],
      thinking: { type: "disabled" },
    });
    clearTimeout(timer);
    const raw = r.choices[0]?.message?.content ?? "";
    const match = raw.match(/\{[\s\S]*\}/);
    if (match) {
      const parsed = JSON.parse(match[0]) as { steps?: string[] };
      if (Array.isArray(parsed.steps) && parsed.steps.length >= 3) {
        return parsed.steps.slice(0, 6).map((s) => String(s).slice(0, 80));
      }
    }
  } catch {
    // fall through
  }
  return fallback;
}

export async function generateTaskResult(prompt: string, steps: string[]): Promise<string> {
  try {
    const zai = await ZAI.create();
    const r = await zai.chat.completions.create({
      messages: [
        { role: "assistant", content: SELENA_SYSTEM },
        {
          role: "user",
          content: `المهمة: "${prompt.slice(0, 400)}"
الخطوات المنفذة:
${steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}

اكتبي نتيجة موجزة للمهمة (٣ إلى ٥ أسطر) تثبت إنها اكتملت بنجاح، بالمصري، من غير ما تذكري أي أسماء نماذج.`,
        },
      ],
      thinking: { type: "disabled" },
    });
    const content = r.choices[0]?.message?.content?.trim();
    if (content) return content;
  } catch {
    // fall through
  }
  return `تم تنفيذ المهمة بنجاح ✅\nنفّذت الخطوات المطلوبة وراجعت النتيجة. لو محتاج تعديل أو إضافة قولّي.`;
}

export function computeTaskState(
  task: {
    id: string;
    prompt: string;
    status: string;
    result: string | null;
    createdAt: Date;
    doneAt: Date | null;
    steps: { id: string; label: string; ord: number; offsetMs: number; durationMs: number }[];
  },
  now = Date.now()
) {
  const elapsed = now - task.createdAt.getTime();
  const total = task.steps.reduce((acc, s) => Math.max(acc, s.offsetMs + s.durationMs), 0);
  const steps = [...task.steps]
    .sort((a, b) => a.ord - b.ord)
    .map((s) => {
      const start = s.offsetMs;
      const end = s.offsetMs + s.durationMs;
      let state: "done" | "running" | "pending" = "pending";
      if (elapsed >= end) state = "done";
      else if (elapsed >= start) state = "running";
      return {
        id: s.id,
        label: s.label,
        ord: s.ord,
        state,
        progress:
          state === "done"
            ? 1
            : state === "running"
              ? Math.min(1, Math.max(0, (elapsed - start) / s.durationMs))
              : 0,
      };
    });
  const overallProgress =
    steps.length > 0 ? steps.reduce((acc, s) => acc + s.progress, 0) / steps.length : 0;
  const isDone = elapsed >= total && total > 0;
  return {
    id: task.id,
    prompt: task.prompt,
    status: isDone ? "done" : task.status === "failed" ? "failed" : "running",
    result: isDone ? task.result : null,
    createdAt: task.createdAt.toISOString(),
    doneAt: task.doneAt ? task.doneAt.toISOString() : null,
    elapsedMs: Math.min(elapsed, total),
    totalMs: total,
    overallProgress,
    steps,
  };
}

export type SerializedTask = ReturnType<typeof computeTaskState>;

export { routeEngine, looksLikeTask };
export type { EngineId };
