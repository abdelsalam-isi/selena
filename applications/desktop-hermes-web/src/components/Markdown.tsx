// Tiny Markdown renderer for chat messages — bold, italic, inline code,
// code blocks, headings, lists, links. No dependency, no raw HTML: all
// text is rendered as React text nodes (never dangerouslySetInnerHTML).
import type { ReactNode } from "react";

function inline(text: string, keyPrefix: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  let last = 0;
  let index = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > last) parts.push(text.slice(last, start));
    const token = match[0];
    if (token.startsWith("**")) {
      parts.push(<strong key={`${keyPrefix}-${index}`}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith("*")) {
      parts.push(<em key={`${keyPrefix}-${index}`}>{token.slice(1, -1)}</em>);
    } else if (token.startsWith("`")) {
      parts.push(
        <code
          key={`${keyPrefix}-${index}`}
          className="rounded bg-surface-sunken px-1 font-mono text-small text-gold-light"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else {
      const label = token.slice(1, token.indexOf("]"));
      const href = token.slice(token.indexOf("](") + 2, -1);
      parts.push(
        <a
          key={`${keyPrefix}-${index}`}
          className="text-gold-light underline"
          href={href}
          rel="noreferrer"
          target="_blank"
        >
          {label}
        </a>,
      );
    }
    index += 1;
    last = start + token.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

export function Markdown({ text }: { text: string }) {
  const lines = text.split("\n");
  const blocks: ReactNode[] = [];
  let listItems: string[] = [];
  // Holder object (not a plain `let`): TS control-flow narrows a `let`
  // assigned inside the forEach closure to `never` after the loop.
  const codeBuf: { lines: string[] | null } = { lines: null };

  const flushList = (key: string): void => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul key={key} className="list-disc space-y-1 ps-5">
        {listItems.map((item, i) => (
          <li key={`${key}-${i}`}>{inline(item, `${key}-${i}`)}</li>
        ))}
      </ul>,
    );
    listItems = [];
  };

  lines.forEach((line, i) => {
    if (codeBuf.lines !== null) {
      if (line.trim().startsWith("```")) {
        blocks.push(
          <pre
            key={`code-${i}`}
            className="overflow-x-auto rounded-md bg-surface-sunken p-3 font-mono text-small"
          >
            {codeBuf.lines.join("\n")}
          </pre>,
        );
        codeBuf.lines = null;
      } else {
        codeBuf.lines.push(line);
      }
      return;
    }
    if (line.trim().startsWith("```")) {
      flushList(`list-${i}`);
      codeBuf.lines = [];
      return;
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      flushList(`list-${i}`);
      blocks.push(
        <p key={`h-${i}`} className="font-display font-bold text-gold-light">
          {inline(heading[2], `h-${i}`)}
        </p>,
      );
      return;
    }
    const item = /^[-*]\s+(.*)$/.exec(line);
    if (item) {
      listItems.push(item[1]);
      return;
    }
    if (line.trim() === "") {
      flushList(`list-${i}`);
      return;
    }
    flushList(`list-${i}`);
    blocks.push(
      <p key={`p-${i}`} className="whitespace-pre-wrap">
        {inline(line, `p-${i}`)}
      </p>,
    );
  });
  flushList("list-end");
  const unclosedCode: string[] | null = codeBuf.lines;
  if (unclosedCode !== null) {
    blocks.push(
      <pre
        key="code-unclosed"
        className="overflow-x-auto rounded-md bg-surface-sunken p-3 font-mono text-small"
      >
        {unclosedCode.join("\n")}
      </pre>,
    );
  }
  return <div className="space-y-2 text-body leading-relaxed">{blocks}</div>;
}
