"use client";
// ═══════════════════════════════════════════════════════════════════
// CHAT-FILES-BOX 2026-10-06 (أمر المالك) — «ملفات المهمة»: صندوق في
// الشات بيجمع كل ملفات الجلسة (اللي الوكيل عملها أو المستخدم رفعها) مع
// تحميل + معاينة. موجود فوق الكومبوزر دايمًا، ظاهر لما يكون فيه ملفات.
// ═══════════════════════════════════════════════════════════════════
import { useCallback, useEffect, useState } from "react";
import {
  ChevronDown,
  Download,
  ExternalLink,
  FileText,
  Film,
  Image as ImageIcon,
  Music,
  Paperclip,
} from "lucide-react";

type ChatFile = {
  id: string;
  fileId: string | null;
  name: string;
  mime: string;
  size: number;
  downloadUrl: string | null;
  previewUrl: string | null;
  createdAt?: string;
};

const fmtSize = (n: number) => {
  if (!Number.isFinite(n) || n <= 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
};

const kindOf = (mime: string) => {
  const m = String(mime || "").toLowerCase();
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("audio/")) return "audio";
  if (m.startsWith("video/")) return "video";
  return "doc";
};

const KIND_AR: Record<string, string> = {
  doc: "مستندات",
  image: "صور",
  audio: "صوتيات",
  video: "فيديو",
};

function KindIcon({ mime, className }: { mime: string; className?: string }) {
  const k = kindOf(mime);
  if (k === "image") return <ImageIcon className={className} />;
  if (k === "audio") return <Music className={className} />;
  if (k === "video") return <Film className={className} />;
  return <FileText className={className} />;
}

export function FilesBox({ sessionId }: { sessionId?: string | null }) {
  const [files, setFiles] = useState<ChatFile[]>([]);
  const [open, setOpen] = useState(true);
  const [filter, setFilter] = useState<string>("all");

  const load = useCallback(async () => {
    if (!sessionId) {
      setFiles([]);
      return;
    }
    try {
      const res = await fetch(
        `/selena/api/sessions/${encodeURIComponent(sessionId)}/files`,
        { cache: "no-store" }
      );
      if (!res.ok) return; // صامت — الصندوق مايكسرش الشات لو حصل خطأ
      const j = (await res.json()) as { files?: ChatFile[] };
      setFiles(Array.isArray(j?.files) ? j.files : []);
    } catch {
      /* تجاهل صامت */
    }
  }, [sessionId]);

  useEffect(() => {
    // deferred: أول تحميل بعد الـpaint — يمنع setState متزامن جوه effect
    const boot = window.setTimeout(() => void load(), 0);
    const t = window.setInterval(() => void load(), 15000);
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearTimeout(boot);
      window.clearInterval(t);
      window.removeEventListener("focus", onFocus);
    };
  }, [load]);

  if (!files.length) return null;

  const kinds = Array.from(new Set(files.map((f) => kindOf(f.mime))));
  const shown = filter === "all" ? files : files.filter((f) => kindOf(f.mime) === filter);

  return (
    <div className="mx-auto w-full max-w-3xl px-3 pb-1 sm:px-4">
      <div className="overflow-hidden rounded-2xl border border-sl-line bg-sl-surface/80 backdrop-blur">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex w-full items-center gap-2 px-3 py-2 text-right transition-colors hover:bg-white/5"
          aria-expanded={open}
        >
          <Paperclip className="h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
          <span className="text-xs font-extrabold text-sl-ink">ملفات المهمة</span>
          <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-bold text-sl-dim">
            {files.length}
          </span>
          <span className="ms-auto flex items-center gap-2">
            {open && kinds.length > 1 ? (
              <span className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                <FilterTab label="الكل" active={filter === "all"} onClick={() => setFilter("all")} />
                {kinds.map((k) => (
                  <FilterTab
                    key={k}
                    label={(KIND_AR[k] ?? k).replace("ات", "").replace("يات", "")}
                    active={filter === k}
                    onClick={() => setFilter(k)}
                  />
                ))}
              </span>
            ) : null}
            <ChevronDown
              className={`h-4 w-4 text-sl-dim transition-transform ${open ? "rotate-180" : ""}`}
              aria-hidden="true"
            />
          </span>
        </button>

        {open ? (
          <div className="flex max-h-44 flex-col gap-1 overflow-y-auto border-t border-sl-line px-2 py-2 slim-scroll">
            {shown.map((f) => (
              <div
                key={f.id}
                className="flex items-center gap-2 rounded-xl px-2 py-1.5 transition-colors hover:bg-white/5"
              >
                <KindIcon mime={f.mime} className="h-4 w-4 shrink-0 text-sl-dim" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-bold text-sl-ink" title={f.name}>
                    {f.name}
                  </span>
                  <span className="block text-[10px] text-sl-dim">{fmtSize(f.size)}</span>
                </span>
                {f.downloadUrl ? (
                  <a
                    href={f.downloadUrl}
                    aria-label={`تحميل ${f.name}`}
                    className="flex h-8 shrink-0 items-center gap-1 rounded-lg border border-sl-line px-2.5 text-[11px] font-bold text-sl-dim transition-colors hover:border-violet-400/40 hover:bg-white/10 hover:text-sl-ink"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    تحميل
                  </a>
                ) : null}
                {f.previewUrl ? (
                  <a
                    href={f.previewUrl}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`معاينة ${f.name}`}
                    className="flex h-8 shrink-0 items-center gap-1 rounded-lg border border-sl-line px-2.5 text-[11px] font-bold text-sl-dim transition-colors hover:border-violet-400/40 hover:bg-white/10 hover:text-sl-ink"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    معاينة
                  </a>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function FilterTab({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full px-2 py-0.5 text-[10px] font-bold transition-colors ${
        active
          ? "bg-violet-500/25 text-violet-100"
          : "bg-white/5 text-sl-dim hover:bg-white/10 hover:text-sl-ink"
      }`}
    >
      {label}
    </button>
  );
}
