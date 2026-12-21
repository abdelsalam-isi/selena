// ═══════════════════════════════════════════════════════════════════
// مكوّن عرض شامل داخل الشات (أمر المالك): جداول · KaTeX · Mermaid
// **تفاعلية بمقاس متناسب** · تراكيب كيميائية مرسومة (SMILES) · SVG · كود
// ═══════════════════════════════════════════════════════════════════
"use client";

import { memo, useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import rehypeHighlight from "rehype-highlight";
import "katex/dist/katex.min.css";

const SVG_TAGS = ["svg","g","path","circle","ellipse","rect","line","polyline","polygon","text","tspan","defs","marker","use","clipPath","linearGradient","radialGradient","stop","title","desc","symbol","filter"];
const SVG_ATTRS = ["className","style","viewBox","xmlns","fill","stroke","strokeWidth","strokeLinecap","strokeLinejoin","strokeDasharray","d","x","y","cx","cy","r","rx","ry","width","height","points","transform","x1","y1","x2","y2","fontSize","fontFamily","fontWeight","textAnchor","dominantBaseline","offset","stopColor","stopOpacity","gradientUnits","gradientTransform","markerWidth","markerHeight","refX","refY","orient","opacity","clipPath","clipRule","fillRule","id"];
const schema: any = {
  ...defaultSchema,
  tagNames: Array.from(new Set([...(defaultSchema.tagNames || []), ...SVG_TAGS])),
  attributes: {
    ...(defaultSchema.attributes || {}),
    "*": Array.from(new Set([...((defaultSchema.attributes?.["*"] as any[]) || []), ...SVG_ATTRS])),
    svg: ["viewBox", "xmlns", "width", "height", "fill", "stroke", "className", "style"],
  },
};

/* ── ميرامايد تفاعلية: مقاس متناسب مع المحتوى + سحب + تكبير ── */
function Mermaid({ code }: { code: string }) {
  const [svg, setSvg] = useState("");
  const [scale, setScale] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [nat, setNat] = useState({ w: 0, h: 0 });
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const mermaid = (await import("mermaid")).default;
        const dark = (document.documentElement.dataset.theme || "") !== "light";
        mermaid.initialize({
          startOnLoad: false, securityLevel: "strict", theme: dark ? "dark" : "default",
          flowchart: { useMaxWidth: false, htmlLabels: true, wrappingWidth: 210, nodeSpacing: 42, rankSpacing: 52 },
          themeVariables: { fontSize: "15px" },
        });
        const id = "mmd-" + Math.random().toString(36).slice(2);
        const { svg: out } = await mermaid.render(id, code.trim());
        if (!cancelled) setSvg(out);
      } catch { if (!cancelled) setSvg(""); }
    })();
    return () => { cancelled = true; };
  }, [code]);

  // مقاس متناسب: نقيس الرسمة الطبيعية ونظبطها على عرض الصندوق
  useEffect(() => {
    if (!svg) return;
    const t = window.setTimeout(() => {
      const el = innerRef.current?.querySelector("svg");
      const cw = viewRef.current?.clientWidth || 0;
      if (!el || !cw) return;
      const r = el.getBoundingClientRect();
      const w = r.width || parseFloat(el.getAttribute("width") || "600");
      const h = r.height || parseFloat(el.getAttribute("height") || "400");
      el.setAttribute("width", String(w));
      el.setAttribute("height", String(h));
      el.style.maxWidth = "none";
      const s = Math.max(0.45, Math.min(1.0, (cw - 18) / w));
      setNat({ w, h });
      setScale(s); setPos({ x: 0, y: 0 });
    }, 60);
    return () => window.clearTimeout(t);
  }, [svg]);

  const clamp = (s: number) => Math.min(4, Math.max(0.3, s));
  const zoom = useCallback((f: number) => setScale((s) => clamp(s * f)), []);
  const refit = () => {
    const cw = viewRef.current?.clientWidth || 0;
    const s = nat.w ? Math.max(0.45, Math.min(1.0, (cw - 18) / nat.w)) : 1;
    setScale(s); setPos({ x: 0, y: 0 });
  };
  const onDown = (e: React.PointerEvent) => { drag.current = { x: e.clientX, y: e.clientY, px: pos.x, py: pos.y }; (e.target as HTMLElement).setPointerCapture?.(e.pointerId); };
  const onMove = (e: React.PointerEvent) => { if (!drag.current) return; setPos({ x: drag.current.px + (e.clientX - drag.current.x), y: drag.current.py + (e.clientY - drag.current.y) }); };
  const onUp = () => { drag.current = null; };
  const onWheel = (e: React.WheelEvent) => { e.preventDefault(); zoom(e.deltaY < 0 ? 1.12 : 0.89); };

  const boxH = nat.h ? Math.min(Math.round(nat.h * scale) + 14, 260) : 120;

  return (
    <div className="sl-mmd">
      <div className="sl-mmd-bar">
        <span className="sl-mmd-hint">🖐️ اسحب لتحريك · عجلة/إصبعين للتكبير</span>
        <button type="button" className="sl-mmd-btn" onClick={() => zoom(1.2)} aria-label="تكبير">＋</button>
        <button type="button" className="sl-mmd-btn" onClick={() => zoom(0.83)} aria-label="تصغير">−</button>
        <button type="button" className="sl-mmd-btn" onClick={refit} aria-label="ملاءمة">⟲</button>
      </div>
      <div ref={viewRef} className="sl-mmd-view" style={{ height: boxH }}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onUp} onWheel={onWheel}>
        {svg ? (
          <div ref={innerRef} className="sl-mmd-inner"
            style={{ transform: `translate(${pos.x}px, ${pos.y}px) scale(${scale})` }}
            dangerouslySetInnerHTML={{ __html: svg }} />
        ) : (<pre className="sl-mmd-raw">{code}</pre>)}
      </div>
    </div>
  );
}

/* ── رسم التركيب الكيميائي (SMILES) — المكتبة تتْحمّل من CDN كـglobal ── */
const SD_URL = "/smiles-drawer.min.js"; // self-hosted (CSP-safe)

function loadSmilesDrawer(): Promise<any> {
  const w: any = window as any;
  if (w.SmilesDrawer && typeof w.SmilesDrawer.parse === "function") return Promise.resolve(w.SmilesDrawer);
  if (w.__sdLoading) return w.__sdLoading;
  w.__sdLoading = new Promise((resolve, reject) => {
    const sc = document.createElement("script");
    sc.src = SD_URL; sc.async = true;
    sc.onload = () => (w.SmilesDrawer ? resolve(w.SmilesDrawer) : reject(new Error("no global")));
    sc.onerror = () => reject(new Error("cdn fail"));
    document.head.appendChild(sc);
  });
  return w.__sdLoading;
}

function Molecule({ code }: { code: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"load" | "ok" | "fail">("load");
  useEffect(() => {
    let cancelled = false;
    // deferred: setState الأول بعد الـpaint — يمنع cascading render
    const boot = window.setTimeout(() => { if (!cancelled) setState("load"); }, 0);
    (async () => {
      try {
        const SD: any = await loadSmilesDrawer();
        if (cancelled || !hostRef.current) return;
        // SvgDrawer هو اللي بيرسم على عنصر SVG (Drawer بيفتح canvas فقط)
        const drawer = new SD.SvgDrawer({ width: 340, height: 240, bondThickness: 1.4, padding: 10, compactDrawing: true });
        const canvas = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        canvas.setAttribute("xmlns", "http://www.w3.org/2000/svg");
        canvas.setAttribute("viewBox", "0 0 340 240");
        canvas.setAttribute("preserveAspectRatio", "xMidYMid meet");
        hostRef.current.innerHTML = "";
        hostRef.current.appendChild(canvas);
        SD.parse(code.trim(), (tree: any) => {
          try {
            drawer.draw(tree, canvas, "dark");
            if (!cancelled) setState(canvas.querySelectorAll("path,line,polyline").length ? "ok" : "fail");
          } catch { if (!cancelled) setState("fail"); }
        }, () => { if (!cancelled) setState("fail"); });
        window.setTimeout(() => { if (!cancelled) setState((s0) => (s0 === "load" ? "fail" : s0)); }, 4000);
      } catch { if (!cancelled) setState("fail"); }
    })();
    return () => { cancelled = true; window.clearTimeout(boot); };
  }, [code]);
  return (
    <div className="sl-molecule-wrap">
      <div ref={hostRef} className="sl-molecule" />
      {state === "load" ? <div className="sl-molecule-fail">⏳ بيرسم التركيب…</div> : null}
      {state === "fail" ? <div className="sl-molecule-fail">⚠️ مكانش ينفع أرسم التركيب — الصيغة: {code.trim()}</div> : null}
    </div>
  );
}

const components: any = {
  a: ({ href, children }: any) => (<a href={href} target="_blank" rel="noopener noreferrer">{children}</a>),
  table: ({ children }: any) => (<div className="sl-md-tablewrap"><table>{children}</table></div>),
  code: ({ className, children, ...props }: any) => {
    const cls = className || "";
    if (cls.includes("language-mermaid")) return <Mermaid code={String(children ?? "")} />;
    if (cls.includes("language-smiles") || cls.includes("language-smi")) return <Molecule code={String(children ?? "")} />;
    return <code className={className} {...props}>{children}</code>;
  },
};

function SelenaMarkdownInner({ content }: { content: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeRaw, [rehypeSanitize, schema], rehypeKatex, rehypeHighlight]} components={components}>
      {content}
    </ReactMarkdown>
  );
}

export const SelenaMarkdown = memo(SelenaMarkdownInner);
