import React, { type ReactNode } from 'react';
import type { Citation } from '@/types';

const LATEX_SYMBOLS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\\left\s*([([{|])/g, '$1'],
  [/\\right\s*([\])}|])/g, '$1'],
  [/\\(?:geq|ge)\b/g, '≥'],
  [/\\(?:leq|le)\b/g, '≤'],
  [/\\(?:neq|ne)\b/g, '≠'],
  [/\\approx\b/g, '≈'],
  [/\\times\b/g, '×'],
  [/\\cdot\b/g, '·'],
  [/\\div\b/g, '÷'],
  [/\\pm\b/g, '±'],
  [/\\rightarrow\b|\\to\b/g, '→'],
  [/\\%/g, '%'],
  [/\\[,;:! ]/g, ' '],
];

function cleanLatexExpr(raw: string): string {
  let text = raw.trim();
  // Unwrap \text{...} / \mathrm{...} iteratively
  for (let i = 0; i < 4; i++) {
    const next = text.replace(/\\(?:text|mathrm|mathbf|mathit)\{([^{}]*)\}/g, '$1');
    if (next === text) break;
    text = next;
  }
  // Convert \frac{num}{den} -> (num) / (den) inside-out
  for (let i = 0; i < 4; i++) {
    const next = text.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '($1) / ($2)');
    if (next === text) break;
    text = next;
  }
  for (const [pattern, replacement] of LATEX_SYMBOLS) {
    text = text.replace(pattern, replacement);
  }
  return text.replace(/\s+/g, ' ').trim();
}

function renderInlineTokens(
  text: string,
  citations: Citation[],
  onHighlightSource: (sourceId: string) => void,
  keyPrefix: string,
): ReactNode[] {
  // Match inline code, bold **...** (allowing inner single *italic*), italic *...*, LaTeX $...$ (excluding currency like $100 = $200), or [n] / [n, m]
  const tokenRegex =
    /(`[^`\n]+`|\*\*(?:[^*\n]|\*(?!\*))+?\*\*|\*(?!\s)[^*\n]+?(?<!\s)\*|\$(?!\s*\d[\d,.]*(?:\s|$))(?=[^$\n]*[\\^_=])[^$\n]+?\$(?!\d)|\[\d+(?:\s*,\s*\d+)*\])/g;

  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let partIdx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    const key = `${keyPrefix}-${partIdx++}`;

    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key}
          className="rounded bg-muted px-1 py-0.5 font-mono text-[0.88em] text-foreground"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={key} className="font-semibold text-foreground">
          {renderInlineTokens(token.slice(2, -2), citations, onHighlightSource, `${key}b`)}
        </strong>,
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={key} className="italic">
          {renderInlineTokens(token.slice(1, -1), citations, onHighlightSource, `${key}i`)}
        </em>,
      );
    } else if (token.startsWith('$') && token.endsWith('$')) {
      nodes.push(
        <code
          key={key}
          className="rounded bg-muted px-1.5 py-0.5 font-mono text-[0.88em] text-foreground"
        >
          {cleanLatexExpr(token.slice(1, -1))}
        </code>,
      );
    } else if (token.startsWith('[') && token.endsWith(']')) {
      const nums = token
        .slice(1, -1)
        .split(',')
        .map((s) => Number(s.trim()));
      const hasValid = nums.some((n) => n >= 1 && n <= citations.length);

      if (!hasValid) {
        // Out-of-range bracketed numbers (e.g. [2024], [99]) remain plain text
        nodes.push(token);
      } else {
        nums.forEach((n, idx) => {
          if (idx > 0) nodes.push(', ');
          const citation = n >= 1 && n <= citations.length ? citations[n - 1] : undefined;
          if (!citation) {
            nodes.push(`[${n}]`);
          } else {
            nodes.push(
              <button
                key={`${key}-${idx}`}
                type="button"
                onClick={() => onHighlightSource(citation.sourceId)}
                title={`Lihat sumber: ${citation.sourceTitle}`}
                className="pressable mx-0.5 inline-flex min-h-6 items-center rounded bg-primary/10 px-1.5 py-0.5 font-mono text-xs font-semibold text-primary hover:bg-primary/20"
              >
                {`[${n}]`}
              </button>,
            );
          }
        });
      }
    } else {
      nodes.push(token);
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

/**
 * Safely converts CommonMark-lite Markdown, TeX math blocks, and verified `[n]`
 * citation markers into semantic React elements without HTML injection.
 */
export function renderFormattedAiAnswer(
  content: string,
  citations: Citation[],
  onHighlightSource: (sourceId: string) => void,
): ReactNode {
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block ```
    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(
        <pre
          key={`b-${blockKey++}`}
          className="my-2 overflow-x-auto rounded-xl border border-border bg-muted/60 p-3 font-mono text-xs leading-relaxed text-foreground"
        >
          <code>{codeLines.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    // Display LaTeX block $$...$$ (single or multi-line)
    if (trimmed.startsWith('$$')) {
      let expr = trimmed.slice(2);
      if (expr.endsWith('$$') && expr.length >= 2) {
        expr = expr.slice(0, -2);
        i += 1;
      } else {
        const mathLines = expr ? [expr] : [];
        i += 1;
        while (i < lines.length) {
          const cur = lines[i].trim();
          i += 1;
          if (cur.endsWith('$$')) {
            const tail = cur.slice(0, -2).trim();
            if (tail) mathLines.push(tail);
            break;
          }
          mathLines.push(cur);
        }
        expr = mathLines.join(' ');
      }
      blocks.push(
        <div
          key={`b-${blockKey++}`}
          className="my-2 overflow-x-auto rounded-xl border border-border bg-muted/50 px-3.5 py-2 font-mono text-xs text-foreground"
        >
          {cleanLatexExpr(expr)}
        </div>,
      );
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push(<hr key={`b-${blockKey++}`} className="my-2.5 border-border" />);
      i += 1;
      continue;
    }

    // Markdown headings (# .. ######) capped at h3/h4 so page h1 stays unique
    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const body = renderInlineTokens(
        headingMatch[2],
        citations,
        onHighlightSource,
        `h-${blockKey}`,
      );
      if (level <= 3) {
        blocks.push(
          <h3 key={`b-${blockKey++}`} className="mt-3 mb-1 text-sm font-bold text-foreground">
            {body}
          </h3>,
        );
      } else {
        blocks.push(
          <h4 key={`b-${blockKey++}`} className="mt-2.5 mb-1 text-xs font-bold text-foreground">
            {body}
          </h4>,
        );
      }
      i += 1;
      continue;
    }

    // Unordered list (*, -, •) with optional indentation for nested bullets
    if (/^\s*(?:[-*•])\s+/.test(line)) {
      const items: Array<{ indent: number; text: string }> = [];
      while (i < lines.length && /^\s*(?:[-*•])\s+/.test(lines[i])) {
        const m = /^(\s*)(?:[-*•])\s+(.*)$/.exec(lines[i]);
        if (m) {
          items.push({ indent: m[1].length, text: m[2] });
        }
        i += 1;
      }
      blocks.push(
        <ul key={`b-${blockKey++}`} className="my-1.5 list-disc space-y-1 pl-5 text-sm">
          {items.map((item, idx) => (
            <li
              key={`ul-${blockKey}-${idx}`}
              style={item.indent >= 2 ? { marginLeft: '1rem' } : undefined}
            >
              {renderInlineTokens(item.text, citations, onHighlightSource, `ul-${blockKey}-${idx}`)}
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list (1. 2. ...) with optional indented unordered sub-bullets
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: Array<{ num: number; text: string; subItems: string[] }> = [];
      while (i < lines.length) {
        const ord = /^\s*(\d+)\.\s+(.*)$/.exec(lines[i]);
        if (ord) {
          items.push({ num: Number(ord[1]), text: ord[2], subItems: [] });
          i += 1;
          continue;
        }
        const sub = /^(?:\s{2,}|\t)(?:[-*•])\s+(.*)$/.exec(lines[i]);
        if (sub && items.length > 0) {
          items[items.length - 1].subItems.push(sub[1]);
          i += 1;
          continue;
        }
        break;
      }
      const startNum = items[0]?.num ?? 1;
      blocks.push(
        <ol
          key={`b-${blockKey++}`}
          start={startNum > 1 ? startNum : undefined}
          className="my-1.5 list-decimal space-y-1 pl-5 text-sm"
        >
          {items.map((item, idx) => (
            <li key={`ol-${blockKey}-${idx}`}>
              {renderInlineTokens(item.text, citations, onHighlightSource, `ol-${blockKey}-${idx}`)}
              {item.subItems.length > 0 && (
                <ul className="mt-1 list-disc space-y-1 pl-5">
                  {item.subItems.map((subText, sIdx) => (
                    <li key={`ol-${blockKey}-${idx}-s-${sIdx}`}>
                      {renderInlineTokens(
                        subText,
                        citations,
                        onHighlightSource,
                        `ol-${blockKey}-${idx}-s-${sIdx}`,
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    // Regular paragraph (group contiguous plain lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].trim().startsWith('```') &&
      !lines[i].trim().startsWith('$$') &&
      !/^(-{3,}|\*{3,}|_{3,})$/.test(lines[i].trim()) &&
      !/^#{1,6}\s+/.test(lines[i].trim()) &&
      !/^\s*(?:[-*•])\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push(
      <p key={`b-${blockKey++}`} className="leading-relaxed">
        {paraLines.map((pLine, pIdx) => (
          <span key={`p-${blockKey}-${pIdx}`}>
            {pIdx > 0 && <br />}
            {renderInlineTokens(pLine, citations, onHighlightSource, `p-${blockKey}-${pIdx}`)}
          </span>
        ))}
      </p>,
    );
  }

  return blocks.length > 0 ? <div className="space-y-2">{blocks}</div> : content;
}
