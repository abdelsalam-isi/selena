// ═══════════════════════════════════════════════════════════════════
// صفحة «الدليل» 📚 — Parity مع DocsPage بتاعة هيرمس.
//
// هيرمس بيعرض دليله الرسمي (https://hermes-agent.nousresearch.com/docs/)
// جوه صفحة iframe بنفس الطريقة — وده نفس المصدر الحقيقي اللي بيوثّق
// كل قدرات الباك-ند اللي سيلينا شايلها فوقه (HERMES-FIRST).
// ═══════════════════════════════════════════════════════════════════
"use client";

import { BookOpen, ExternalLink, ShieldCheck } from "lucide-react";
import { PageFrame } from "./page-kit";

const HERMES_DOCS_URL = "https://hermes-agent.nousresearch.com/docs/";

export default function DocsPage() {
  return (
    <PageFrame
      title="الدليل"
      icon="📚"
      subtitle="توثيق هرمس الرسمي — المرجع الكامل لكل قدرات المنصة اللي سيلينا مبنية عليها"
      actions={
        <a
          href={HERMES_DOCS_URL}
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-1.5 rounded-full border border-sl-line px-3.5 py-2 text-xs font-bold text-sl-dim transition-colors hover:border-violet-400/40 hover:text-violet-300"
        >
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          فتح خارجي
        </a>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-start gap-3 rounded-2xl border border-sl-line bg-sl-surface p-4">
          <BookOpen className="mt-0.5 h-5 w-5 shrink-0 text-violet-300" aria-hidden="true" />
          <p className="text-sm leading-6 text-sl-dim">
            الدليل الرسمي لهرمس — الوكيل اللي بيدي سيلينا كل قدراتها (المهارات، الأدوات،
            MCP، القنوات، الويب هوكس، الجلسات، الملفات…). نفس الصفحة اللي بتظهر في
            لوحة هرمس الأصلية، جوه سيلينا.
          </p>
        </div>

        <div className="overflow-hidden rounded-2xl border border-sl-line">
          <iframe
            title="دليل هرمس"
            src={HERMES_DOCS_URL}
            className="h-[70vh] w-full bg-white"
            sandbox="allow-scripts allow-same-origin allow-popups allow-forms"
            referrerPolicy="no-referrer-when-downgrade"
          />
        </div>

        <p className="flex items-center gap-2 text-[11px] leading-5 text-sl-dim">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          لو الدليل مش ظاهر فوق، الشبكة ممكن تكون باينة عن السيرفر — زرار «فتح خارجي» بيفتحه في تاب جديد.
        </p>
      </div>
    </PageFrame>
  );
}
