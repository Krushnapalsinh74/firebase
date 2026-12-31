import React, { useEffect, useRef, useMemo } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import {
  KATEX_BASE_OPTIONS,
  normalizeMathEnvironment,
  preprocessLatexText,
  renderInlineKatexString,
} from '@/lib/latex-utils';

import DOMPurify from 'dompurify';
import SmilesDrawer from 'smiles-drawer';

type Part =
  | { type: 'text'; content: string }
  | { type: 'inline'; content: string }
  | { type: 'display'; content: string }
  | { type: 'diagram'; format: 'image' | 'svg' | 'smiles'; content: string; url?: string };

/**
 * Splits a string into text and math segments.
 * Handles: $$...$$, \[...\], $...$, \(...\)
 * Uses capture groups so inner content is extracted correctly.
 */
function splitLatex(text: string): Part[] {
  const normalized = preprocessLatexText(text);
  const parts: Part[] = [];
  // Group 1 = diagram type, 2 = diagram url, 3 = diagram content
  // Group 4 = $$...$$ display
  // Group 5 = \[...\] display
  // Group 6 = $...$ inline (allows escaped \$ and ignores newlines)
  // Group 7 = \(...\) inline
  const re = /<diagram type="([^"]+)"(?: url="([^"]+)")?>([\s\S]*?)<\/diagram>|\$\$([\s\S]*?)\$\$|\\\[([\s\S]*?)\\\]|(?<!\\)\$(?!\$)((?:[^$\r\n\\]|\\.)+?)(?<!\\)\$|\\\(([\s\S]*?)\\\)/g;
  let last = 0;
  let m: RegExpExecArray | null;

  while ((m = re.exec(normalized)) !== null) {
    if (m.index > last) {
      parts.push({ type: 'text', content: normalized.slice(last, m.index) });
    }

    if (m[1] !== undefined) {
      parts.push({ type: 'diagram', format: m[1] as 'image' | 'svg' | 'smiles', url: m[2], content: m[3] || '' });
    } else if (m[4] !== undefined) {
      parts.push({ type: 'display', content: m[4].trim() });
    } else if (m[5] !== undefined) {
      parts.push({ type: 'display', content: m[5].trim() });
    } else if (m[6] !== undefined) {
      parts.push({ type: 'inline', content: m[6].trim() });
    } else if (m[7] !== undefined) {
      parts.push({ type: 'inline', content: m[7].trim() });
    }

    last = m.index + m[0].length;
  }

  if (last < normalized.length) {
    parts.push({ type: 'text', content: normalized.slice(last) });
  }

  return parts;
}

function KatexSpan({ latex, display }: { latex: string; display: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!ref.current) return;
    try {
      katex.render(normalizeMathEnvironment(latex), ref.current, {
        ...KATEX_BASE_OPTIONS,
        displayMode: display,
        output: 'html',
      });
    } catch {
      if (ref.current) ref.current.textContent = latex;
    }
  }, [latex, display]);

  return (
    <span
      ref={ref}
      className={display ? 'block my-2 overflow-x-auto text-center' : 'inline-block align-middle'}
    />
  );
}

/** Renders a string that may contain $math$ segments into KaTeX HTML. */
function renderMathToHtml(raw: string): string {
  const normalized = preprocessLatexText(raw);
  return normalized.replace(/(?<!\\)\$(?!\$)((?:[^$\r\n\\]|\\.)+?)(?<!\\)\$/g, (_, math) =>
    renderInlineKatexString(math.trim(), false)
  );
}

function normalizeSvgForWhitePaper(rawSvg: string): string {
  const unescaped = String(rawSvg || '').replace(/\\n/g, '\n').replace(/\\"/g, '"');
  // Preserve legacy SVGs that explicitly draw their own dark background rect
  const hasDarkBg = /<rect[^>]*fill=["'](?:#0|#1|#2|rgb\s*\(\s*[0-4]\d|black|slate)/i.test(unescaped);
  if (hasDarkBg) return unescaped;
  return unescaped
    .replace(/\bstroke=(["'])(?:#fff|#ffffff|white)\1/gi, 'stroke=$1#111827$1')
    .replace(/(<text[^>]*\bfill=)(["'])(?:#fff|#ffffff|white)\2/gi, '$1$2#111827$2');
}

function SmilesDiagram({ smiles }: { smiles: string }) {
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const svgEl = svgRef.current;
    const clean = (smiles || '').trim();
    if (!svgEl || !clean) return;
    svgEl.innerHTML = '';
    try {
      const drawer = new SmilesDrawer.SvgDrawer({ width: 360, height: 220, bondThickness: 1.4 });
      SmilesDrawer.parse(
        clean,
        (tree: any) => {
          drawer.draw(tree, svgEl, 'light');
        },
        () => {
          svgEl.innerHTML = '';
        }
      );
    } catch {
      // leave empty cleanly
    }
  }, [smiles]);

  return (
    <div className="my-4 flex flex-col items-center justify-center bg-white text-slate-900 rounded-lg p-3 max-w-full overflow-x-auto shadow-xs border border-slate-200 print:border-slate-300">
      <svg ref={svgRef} className="max-w-full h-auto" />
    </div>
  );
}

/**
 * Renders an SVG diagram, post-processing any <text> elements that contain
 * $math$ expressions by replacing them with <foreignObject> + KaTeX HTML.
 */
function SvgDiagram({ content }: { content: string }) {
  const containerRef = useRef<HTMLDivElement>(null);

  const cleanSvg = useMemo(() =>
    DOMPurify.sanitize(normalizeSvgForWhitePaper(content), {
      USE_PROFILES: { svg: true, svgFilters: true },
      ADD_TAGS: ['foreignObject'],
      ADD_ATTR: ['xmlns', 'requiredFeatures'],
    }),
    [content]
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const svg = container.querySelector('svg');
    if (!svg) return;

    const textEls = Array.from(svg.querySelectorAll('text'));
    for (const textEl of textEls) {
      const raw = textEl.textContent || '';
      if (!raw.includes('$')) continue;

      // Gather style/position from the original <text> element
      const x = parseFloat(textEl.getAttribute('x') || '0');
      const y = parseFloat(textEl.getAttribute('y') || '0');
      const fill = textEl.getAttribute('fill') || textEl.style.fill || '#111827';
      const fontSizeAttr = textEl.getAttribute('font-size') || textEl.style.fontSize || '14';
      const fontSize = parseFloat(fontSizeAttr) || 14;
      const textAnchor = textEl.getAttribute('text-anchor') || 'start';

      // Build KaTeX HTML for the label
      const htmlContent = renderMathToHtml(raw);

      // Size the foreignObject to comfortably hold the label
      const foWidth = Math.max(200, raw.length * fontSize * 0.7);
      const foHeight = fontSize * 3;

      // Align horizontally the same way the <text> element would
      let foX = x;
      if (textAnchor === 'middle') foX = x - foWidth / 2;
      else if (textAnchor === 'end') foX = x - foWidth;

      // y in SVG text is the baseline; shift up so the label is centred
      const foY = y - fontSize * 1.4;

      const fo = document.createElementNS('http://www.w3.org/2000/svg', 'foreignObject');
      fo.setAttribute('x', String(foX));
      fo.setAttribute('y', String(foY));
      fo.setAttribute('width', String(foWidth));
      fo.setAttribute('height', String(foHeight));

      const div = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
      const styles: string[] = [
        `color: ${fill}`,
        `font-size: ${fontSize}px`,
        `height: ${foHeight}px`,
        `display: flex`,
        `align-items: center`,
        `line-height: 1`,
        `white-space: nowrap`,
      ];
      if (textAnchor === 'middle') styles.push('justify-content: center');
      else if (textAnchor === 'end') styles.push('justify-content: flex-end');

      (div as HTMLElement).style.cssText = styles.join('; ');
      (div as HTMLElement).innerHTML = htmlContent;

      fo.appendChild(div);
      textEl.parentNode?.replaceChild(fo, textEl);
    }
  }, [cleanSvg]);

  return (
    <div
      ref={containerRef}
      className="my-4 flex justify-center bg-white text-slate-900 rounded-lg p-4 max-w-full overflow-x-auto shadow-xs border border-slate-200 print:border-slate-300"
      dangerouslySetInnerHTML={{ __html: cleanSvg }}
    />
  );
}

interface MathTextProps {
  children?: React.ReactNode;
  text?: string | null | undefined;
  className?: string;
  block?: boolean;
}

function renderPartNode(part: Part, key: string): React.ReactNode {
  if (part.type === 'diagram') {
    if (part.format === 'image' && part.url) {
      return (
        <div key={key} className="my-4 flex justify-center">
          <img src={part.url} alt="Generated Diagram" className="max-w-full h-auto max-h-64 object-contain rounded-lg shadow-xs border border-slate-200 bg-white" />
        </div>
      );
    }
    if (part.format === 'svg') {
      return <SvgDiagram key={key} content={part.content} />;
    }
    if (part.format === 'smiles') {
      return <SmilesDiagram key={key} smiles={part.content} />;
    }
    return null;
  }
  if (part.type === 'inline' || part.type === 'display') {
    return (
      <KatexSpan
        key={key}
        latex={part.content}
        display={part.type === 'display'}
      />
    );
  }
  return null;
}

function readBracedArg(src: string, openIdx: number): { inner: string; endIdx: number } | null {
  if (src[openIdx] !== '{') return null;
  let depth = 0;
  let i = openIdx;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return { inner: src.slice(openIdx + 1, i), endIdx: i + 1 };
      }
    }
    i++;
  }
  return null;
}

function findEnvClose(src: string, startIdx: number, envName: 'enumerate' | 'itemize'): { bodyEnd: number; closeEnd: number } | null {
  const beginTok = `\\begin{${envName}}`;
  const endTok = `\\end{${envName}}`;
  let depth = 1;
  let i = startIdx;
  while (i < src.length) {
    const nextBegin = src.indexOf(beginTok, i);
    const nextEnd = src.indexOf(endTok, i);
    if (nextEnd === -1) return null;
    if (nextBegin !== -1 && nextBegin < nextEnd) {
      depth++;
      i = nextBegin + beginTok.length;
    } else {
      depth--;
      if (depth === 0) {
        return { bodyEnd: nextEnd, closeEnd: nextEnd + endTok.length };
      }
      i = nextEnd + endTok.length;
    }
  }
  return null;
}

function splitListItems(body: string): string[] {
  const items: string[] = [];
  let enumDepth = 0;
  let itemizeDepth = 0;
  let lastSplit = -1;
  let i = 0;

  while (i < body.length) {
    if (body.startsWith('\\begin{enumerate}', i)) {
      enumDepth++;
      i += '\\begin{enumerate}'.length;
      continue;
    }
    if (body.startsWith('\\end{enumerate}', i)) {
      enumDepth = Math.max(0, enumDepth - 1);
      i += '\\end{enumerate}'.length;
      continue;
    }
    if (body.startsWith('\\begin{itemize}', i)) {
      itemizeDepth++;
      i += '\\begin{itemize}'.length;
      continue;
    }
    if (body.startsWith('\\end{itemize}', i)) {
      itemizeDepth = Math.max(0, itemizeDepth - 1);
      i += '\\end{itemize}'.length;
      continue;
    }
    if (enumDepth === 0 && itemizeDepth === 0 && /^\\item(?![a-zA-Z])/.test(body.slice(i))) {
      if (lastSplit !== -1) {
        items.push(body.slice(lastSplit, i).trim());
      }
      let nextPos = i + 5;
      // Skip optional label like [1)] or [(a)] and spaces
      const optMatch = body.slice(nextPos).match(/^\s*\[[^\]]*\]/);
      if (optMatch) nextPos += optMatch[0].length;
      while (nextPos < body.length && (body[nextPos] === ' ' || body[nextPos] === '\t')) nextPos++;
      lastSplit = nextPos;
      i = nextPos;
      continue;
    }
    i++;
  }

  if (lastSplit !== -1) {
    items.push(body.slice(lastSplit).trim());
  } else if (body.trim()) {
    items.push(body.trim());
  }

  return items.filter(Boolean);
}

function parsePipeTableCells(line: string): string[] | null {
  if (!line.includes('|')) return null;
  let s = line.trim();
  if (!s) return null;
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  for (let idx = 0; idx < s.length; idx++) {
    if (s[idx] === '\\' && s[idx + 1] === '|') {
      cur += '|';
      idx++;
      continue;
    }
    if (s[idx] === '|') {
      cells.push(cur.trim());
      cur = '';
      continue;
    }
    cur += s[idx];
  }
  cells.push(cur.trim());
  return cells.length >= 2 ? cells : null;
}

function tryParseMarkdownTable(src: string, startIdx: number): {
  headers: string[];
  alignments: ('left' | 'center' | 'right')[];
  rows: string[][];
  endIdx: number;
} | null {
  if (startIdx > 0 && src[startIdx - 1] !== '\n') return null;
  const lines: { text: string; end: number }[] = [];
  let pos = startIdx;
  while (pos < src.length) {
    const nl = src.indexOf('\n', pos);
    const lineEnd = nl === -1 ? src.length : nl;
    const rawLine = src.slice(pos, lineEnd).replace(/\r$/, '');
    if (!rawLine.trim() || !rawLine.includes('|')) break;
    lines.push({ text: rawLine, end: nl === -1 ? src.length : nl + 1 });
    pos = nl === -1 ? src.length : nl + 1;
  }
  if (lines.length < 2) return null;

  const headers = parsePipeTableCells(lines[0]!.text);
  const sep = parsePipeTableCells(lines[1]!.text);
  if (!headers || !sep || sep.length < 2) return null;
  const isStrictPipeLine = lines[1]!.text.trim().startsWith('|') && lines[1]!.text.trim().endsWith('|');
  const sepRe = isStrictPipeLine ? /^:?-{1,}:?$/ : /^:?-{2,}:?$/;
  if (!sep.every((c) => sepRe.test(c))) return null;

  const colCount = Math.max(headers.length, sep.length);
  const alignments: ('left' | 'center' | 'right')[] = Array.from({ length: colCount }, (_, ci) => {
    const cell = sep[ci] || '';
    if (cell.startsWith(':') && cell.endsWith(':')) return 'center';
    if (cell.endsWith(':')) return 'right';
    return 'left';
  });
  const normHeaders = Array.from({ length: colCount }, (_, ci) => headers[ci] ?? '');
  const rows: string[][] = [];
  for (let r = 2; r < lines.length; r++) {
    const parsed = parsePipeTableCells(lines[r]!.text);
    if (!parsed) break;
    rows.push(Array.from({ length: colCount }, (_, ci) => parsed[ci] ?? ''));
  }

  return {
    headers: normHeaders,
    alignments,
    rows,
    endIdx: lines[lines.length - 1]!.end,
  };
}

function renderProseNodes(src: string, tokens: Part[], keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let i = 0;
  let textBuf = '';
  let nodeIdx = 0;

  const flushText = () => {
    if (textBuf) {
      nodes.push(
        <span key={`${keyPrefix}-t-${nodeIdx++}`} style={{ whiteSpace: 'pre-wrap' }}>
          {textBuf}
        </span>
      );
      textBuf = '';
    }
  };

  while (i < src.length) {
    // Markdown pipe table block
    const mdTable = tryParseMarkdownTable(src, i);
    if (mdTable) {
      flushText();
      const tblKey = `${keyPrefix}-tbl-${nodeIdx++}`;
      nodes.push(
        <div key={tblKey} className="my-2 overflow-x-auto max-w-full">
          <table className="w-full border-collapse border border-slate-300 text-sm bg-white">
            <thead>
              <tr className="bg-slate-50">
                {mdTable.headers.map((h, ci) => (
                  <th
                    key={ci}
                    style={{ textAlign: mdTable.alignments[ci] }}
                    className="border border-slate-300 px-3 py-1.5 font-semibold text-slate-900"
                  >
                    {renderProseNodes(h, tokens, `${tblKey}-h-${ci}`)}
                  </th>
                ))}
              </tr>
            </thead>
            {mdTable.rows.length > 0 && (
              <tbody>
                {mdTable.rows.map((row, ri) => (
                  <tr key={ri}>
                    {row.map((cell, ci) => (
                      <td
                        key={ci}
                        style={{ textAlign: mdTable.alignments[ci] }}
                        className="border border-slate-300 px-3 py-1.5 align-top"
                      >
                        {renderProseNodes(cell, tokens, `${tblKey}-r-${ri}-${ci}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            )}
          </table>
        </div>
      );
      i = mdTable.endIdx;
      continue;
    }

    // Embedded math/diagram placeholder
    if (src[i] === '\x00') {
      const m = src.slice(i).match(/^\x00P(\d+)\x00/);
      if (m) {
        flushText();
        const part = tokens[Number(m[1])];
        if (part) nodes.push(renderPartNode(part, `${keyPrefix}-p-${nodeIdx++}`));
        i += m[0].length;
        continue;
      }
    }

    // Enumerate / itemize environment
    const envMatch = src.slice(i).match(/^\\begin\{(enumerate|itemize)\}(?:\s*\[[^\]]*\])?/);
    if (envMatch) {
      const envName = envMatch[1] as 'enumerate' | 'itemize';
      const bodyStart = i + envMatch[0].length;
      const closed = findEnvClose(src, bodyStart, envName);
      if (closed) {
        flushText();
        const items = splitListItems(src.slice(bodyStart, closed.bodyEnd));
        const ListTag = envName === 'enumerate' ? 'ol' : 'ul';
        const listCls = envName === 'enumerate'
          ? 'list-decimal pl-6 my-2 space-y-1.5'
          : 'list-disc pl-6 my-2 space-y-1.5';
        nodes.push(
          <ListTag key={`${keyPrefix}-l-${nodeIdx++}`} className={listCls}>
            {items.map((itemStr, idx) => (
              <li key={idx} className="leading-relaxed">
                {renderProseNodes(itemStr, tokens, `${keyPrefix}-li-${nodeIdx}-${idx}`)}
              </li>
            ))}
          </ListTag>
        );
        // Trim a single trailing newline right after \end{enumerate} to avoid excessive gap
        i = closed.closeEnd;
        if (src[i] === '\r') i++;
        if (src[i] === '\n') i++;
        continue;
      }
    }

    // Text formatting macros outside math: \textit{}, \emph{}, \textbf{}, \underline{}, \texttt{}, \textrm{}, \text{}, \textsf{}, \textsc{}, \textsuperscript{}, \textsubscript{}
    const macroMatch = src.slice(i).match(/^\\(textit|emph|textbf|underline|texttt|textrm|textsf|text|textsc|textsuperscript|textsubscript)\s*\{/);
    if (macroMatch) {
      const cmd = macroMatch[1];
      const braceIdx = i + macroMatch[0].length - 1;
      const arg = readBracedArg(src, braceIdx);
      if (arg) {
        flushText();
        const children = renderProseNodes(arg.inner, tokens, `${keyPrefix}-m-${nodeIdx++}`);
        if (cmd === 'textit' || cmd === 'emph') {
          nodes.push(<em key={`${keyPrefix}-em-${nodeIdx++}`} className="italic">{children}</em>);
        } else if (cmd === 'textbf') {
          nodes.push(<strong key={`${keyPrefix}-b-${nodeIdx++}`} className="font-semibold">{children}</strong>);
        } else if (cmd === 'underline') {
          nodes.push(<span key={`${keyPrefix}-u-${nodeIdx++}`} className="underline">{children}</span>);
        } else if (cmd === 'texttt') {
          nodes.push(<code key={`${keyPrefix}-c-${nodeIdx++}`} className="font-mono text-[0.9em] px-1 py-0.5 rounded bg-muted">{children}</code>);
        } else if (cmd === 'textsc') {
          nodes.push(<span key={`${keyPrefix}-sc-${nodeIdx++}`} style={{ fontVariant: 'small-caps' }}>{children}</span>);
        } else if (cmd === 'textsuperscript') {
          nodes.push(<sup key={`${keyPrefix}-sup-${nodeIdx++}`}>{children}</sup>);
        } else if (cmd === 'textsubscript') {
          nodes.push(<sub key={`${keyPrefix}-sub-${nodeIdx++}`}>{children}</sub>);
        } else {
          nodes.push(<React.Fragment key={`${keyPrefix}-f-${nodeIdx++}`}>{children}</React.Fragment>);
        }
        i = arg.endIdx;
        continue;
      }
    }

    // Standalone \item outside an explicit list block
    const looseItem = src.slice(i).match(/^\\item(?![a-zA-Z])(?:\s*\[[^\]]*\])?\s*/);
    if (looseItem) {
      textBuf += '• ';
      i += looseItem[0].length;
      continue;
    }

    // LaTeX line break \\ or \newline
    if (src.startsWith('\\\\', i)) {
      flushText();
      nodes.push(<br key={`${keyPrefix}-br-${nodeIdx++}`} />);
      i += 2;
      continue;
    }
    const newlineCmd = src.slice(i).match(/^\\newline(?![a-zA-Z])\s*/);
    if (newlineCmd) {
      flushText();
      nodes.push(<br key={`${keyPrefix}-br-${nodeIdx++}`} />);
      i += newlineCmd[0].length;
      continue;
    }

    // Common LaTeX text-mode escapes
    const escMatch = src.slice(i).match(/^\\([%&#_{}$])/);
    if (escMatch) {
      textBuf += escMatch[1];
      i += escMatch[0].length;
      continue;
    }

    textBuf += src[i];
    i++;
  }

  flushText();
  return nodes;
}

export function MathText({ children, text, className = '', block = false }: MathTextProps) {
  const contentString = (typeof children === 'string' ? children : (text != null ? String(text) : '')) || '';
  if (!contentString.trim()) return null;

  const parts = splitLatex(contentString);
  const hasDisplay = parts.some(p => p.type === 'display');
  const hasMarkdownTable = /(?:^|\n)\s*\|?.+\|.+\r?\n\s*\|?\s*:?-{1,}:?\s*\|/.test(contentString);
  const hasTextLatex = hasMarkdownTable || parts.some(
    p => p.type === 'text' && /\\(?:begin\{(?:enumerate|itemize)\}|(?:textit|emph|textbf|underline|texttt|textrm|textsf|text|textsc|textsuperscript|textsubscript)\s*\{|item(?![a-zA-Z])|newline(?![a-zA-Z])|[%&#_{}$])|\\\\/.test(p.content)
  );
  const hasBlockList = hasMarkdownTable || /\\begin\{(?:enumerate|itemize)\}/.test(contentString);
  const Tag = block || hasDisplay || hasBlockList ? 'div' : 'span';

  if (!hasTextLatex) {
    return (
      <Tag className={className}>
        {parts.map((part, i) => {
          if (part.type === 'text') {
            return (
              <span key={i} style={{ whiteSpace: 'pre-wrap' }}>
                {part.content}
              </span>
            );
          }
          return renderPartNode(part, String(i));
        })}
      </Tag>
    );
  }

  // Replace non-text tokens with placeholders so prose-LaTeX containers (\begin{enumerate}, \textit{...})
  // can cleanly wrap inline math and diagrams without touching math-mode LaTeX.
  const nonTextTokens: Part[] = [];
  const proseBuffer = parts
    .map((p) => {
      if (p.type === 'text') return p.content;
      const idx = nonTextTokens.push(p) - 1;
      return `\x00P${idx}\x00`;
    })
    .join('');

  return (
    <Tag className={className}>
      {renderProseNodes(proseBuffer, nonTextTokens, 'mt')}
    </Tag>
  );
}
