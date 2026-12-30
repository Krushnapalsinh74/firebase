import React, { useEffect, useMemo, useRef } from "react";
import katex from "katex";
import "katex/dist/katex.min.css";
import DOMPurify from "dompurify";
import SmilesDrawer from "smiles-drawer";

type Part =
  | { type: "text"; content: string }
  | { type: "inline"; content: string }
  | { type: "display"; content: string }
  | { type: "diagram"; format: "image" | "svg" | "smiles"; content: string; url?: string };

function splitLatex(text: string): Part[] {
  const parts: Part[] = [];
  const re =
    /<diagram type="([^"]+)"(?: url="([^"]+)")?>([\s\S]*?)<\/diagram>|\$\$([\s\S]*?)\$\$|\\\[([\s\S]*?)\\\]|\$([^$\r\n]+?)\$|\\\(([\s\S]*?)\\\)/g;
  let last = 0;
  let m: RegExpExecArray | null;

  while ((m = re.exec(text)) !== null) {
    if (m.index > last) {
      parts.push({ type: "text", content: text.slice(last, m.index) });
    }
    if (m[1] !== undefined) {
      parts.push({
        type: "diagram",
        format: m[1] as "image" | "svg" | "smiles",
        url: m[2],
        content: m[3] || "",
      });
    } else if (m[4] !== undefined) {
      parts.push({ type: "display", content: m[4].trim() });
    } else if (m[5] !== undefined) {
      parts.push({ type: "display", content: m[5].trim() });
    } else if (m[6] !== undefined) {
      parts.push({ type: "inline", content: m[6].trim() });
    } else if (m[7] !== undefined) {
      parts.push({ type: "inline", content: m[7].trim() });
    }
    last = m.index + m[0].length;
  }

  if (last < text.length) {
    parts.push({ type: "text", content: text.slice(last) });
  }
  return parts;
}

function KatexSpan({ latex, display }: { latex: string; display: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!ref.current) return;
    try {
      katex.render(latex, ref.current, {
        displayMode: display,
        throwOnError: false,
        strict: false,
        trust: true,
      });
    } catch {
      if (ref.current) ref.current.textContent = latex;
    }
  }, [latex, display]);

  return (
    <span
      ref={ref}
      className={
        display
          ? "block my-2 overflow-x-auto text-center max-w-full"
          : "inline-block align-middle max-w-full overflow-x-auto"
      }
    />
  );
}

function normalizeSvgForWhitePaper(rawSvg: string): string {
  const unescaped = String(rawSvg || "").replace(/\\n/g, "\n").replace(/\\"/g, '"');
  const hasDarkBg = /<rect[^>]*fill=["'](?:#0|#1|#2|rgb\s*\(\s*[0-4]\d|black|slate)/i.test(unescaped);
  if (hasDarkBg) return unescaped;
  return unescaped
    .replace(/\bstroke=(["'])(?:#fff|#ffffff|white)\1/gi, "stroke=$1#111827$1")
    .replace(/(<text[^>]*\bfill=)(["'])(?:#fff|#ffffff|white)\2/gi, "$1$2#111827$2");
}

function SmilesDiagram({ smiles }: { smiles: string }) {
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const svgEl = svgRef.current;
    const clean = (smiles || "").trim();
    if (!svgEl || !clean) return;
    svgEl.innerHTML = "";
    try {
      const drawer = new SmilesDrawer.SvgDrawer({ width: 340, height: 210, bondThickness: 1.4 });
      SmilesDrawer.parse(
        clean,
        (tree: any) => {
          drawer.draw(tree, svgEl, "light");
        },
        () => {
          svgEl.innerHTML = "";
        }
      );
    } catch {
      // ignore invalid smiles
    }
  }, [smiles]);

  return (
    <div className="my-3 flex justify-center bg-white text-slate-900 rounded-2xl p-3 max-w-full overflow-x-auto border border-slate-200">
      <svg ref={svgRef} className="max-w-full h-auto" />
    </div>
  );
}

function SvgDiagram({ content }: { content: string }) {
  const cleanSvg = useMemo(
    () =>
      DOMPurify.sanitize(normalizeSvgForWhitePaper(content), {
        USE_PROFILES: { svg: true, svgFilters: true },
        ADD_TAGS: ["foreignObject"],
        ADD_ATTR: ["xmlns", "requiredFeatures"],
      }),
    [content]
  );

  return (
    <div
      className="my-3 flex justify-center bg-white text-slate-900 rounded-2xl p-3 max-w-full overflow-x-auto border border-slate-200"
      dangerouslySetInnerHTML={{ __html: cleanSvg }}
    />
  );
}

export function MathText({
  text,
  className = "",
  block = false,
}: {
  text?: string | null;
  className?: string;
  block?: boolean;
}) {
  const raw = text != null ? String(text) : "";
  if (!raw.trim()) return null;

  const parts = splitLatex(raw);
  const hasDisplay = parts.some((p) => p.type === "display");
  const Tag = block || hasDisplay ? "div" : "span";

  return (
    <Tag className={`break-words ${className}`}>
      {parts.map((part, idx) => {
        if (part.type === "text") {
          return (
            <span key={idx} style={{ whiteSpace: "pre-wrap" }}>
              {part.content}
            </span>
          );
        }
        if (part.type === "diagram") {
          if (part.format === "image" && part.url) {
            return (
              <div key={idx} className="my-3 flex justify-center">
                <img
                  src={part.url}
                  alt="Diagram"
                  className="max-w-full h-auto max-h-56 object-contain rounded-xl border border-slate-200 bg-white"
                />
              </div>
            );
          }
          if (part.format === "svg") {
            return <SvgDiagram key={idx} content={part.content} />;
          }
          if (part.format === "smiles") {
            return <SmilesDiagram key={idx} smiles={part.content} />;
          }
          return null;
        }
        return <KatexSpan key={idx} latex={part.content} display={part.type === "display"} />;
      })}
    </Tag>
  );
}
