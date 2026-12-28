import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface Props {
  content: string;
}

type TableAlign = 'left' | 'center' | 'right';

/**
 * Recursively parses inline markdown tokens (bold-italic, bold, italic,
 * strikethrough, inline code, and safe http/https/relative links).
 * Recursive parsing prevents nested syntax such as **Total: `12.5`** from
 * leaving raw backticks or asterisks in rendered chat output.
 */
function renderInline(text: string, keyPrefix = 'in'): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const pattern =
    /(`[^`]+`|\[[^\]]+\]\((?:https?:\/\/|\/)[^)\s]+\)|\*\*\*[^*\n]+?\*\*\*|\*\*[^*\n]+?\*\*|~~[^~\n]+?~~|\*[^*\s][^*\n]*?\*)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let tokenIdx = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    const key = `${keyPrefix}-${tokenIdx++}`;

    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key}
          className="px-1.5 py-[1px] mx-0.5 rounded-md bg-[#E8EDF3] dark:bg-[#1F1F24] text-[#0F172A] dark:text-[#FAFAFA] font-mono text-[11.5px] border border-[#CFD6E0] dark:border-[#27272A]"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (linkMatch) {
        const [, label, href] = linkMatch;
        const isExternal = /^https?:\/\//.test(href);
        nodes.push(
          <a
            key={key}
            href={href}
            target={isExternal ? '_blank' : undefined}
            rel={isExternal ? 'noopener noreferrer' : undefined}
            className="font-medium text-[#1D4ED8] dark:text-[#60A5FA] underline underline-offset-2 decoration-[#1D4ED8]/40 dark:decoration-[#60A5FA]/40 hover:decoration-current transition-colors"
          >
            {renderInline(label, `${key}-a`)}
          </a>
        );
      } else {
        nodes.push(token);
      }
    } else if (token.startsWith('***') && token.endsWith('***')) {
      nodes.push(
        <strong key={key} className="font-semibold italic text-[#0F172A] dark:text-[#FAFAFA]">
          {renderInline(token.slice(3, -3), `${key}-bi`)}
        </strong>
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={key} className="font-semibold text-[#0F172A] dark:text-[#FAFAFA]">
          {renderInline(token.slice(2, -2), `${key}-b`)}
        </strong>
      );
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      nodes.push(
        <del key={key} className="line-through text-[#64748B] dark:text-[#71717A]">
          {renderInline(token.slice(2, -2), `${key}-s`)}
        </del>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={key} className="italic text-[#334155] dark:text-[#D4D4D8]">
          {renderInline(token.slice(1, -1), `${key}-i`)}
        </em>
      );
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

function isHorizontalRule(trimmed: string): boolean {
  return /^(?:---+|___+|\*\*\*+)$/.test(trimmed);
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  return /^\|?(\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?$/.test(trimmed);
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function parseTableAlignments(separatorLine: string, colCount: number): TableAlign[] {
  const cells = splitTableRow(separatorLine);
  return Array.from({ length: colCount }, (_, idx) => {
    const c = cells[idx] ?? '';
    const left = c.startsWith(':');
    const right = c.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    return 'left';
  });
}

// Heuristic right-alignment for numeric / currency / hour cells when the model omits ---: markers
function looksNumericCell(raw: string): boolean {
  const cleaned = raw.replace(/\*\*/g, '').replace(/`/g, '').trim();
  if (!cleaned) return false;
  return /^(?:LKR|Rs\.?|USD|\$)?\s*-?\d[\d,]*(?:\.\d+)?\s*(?:%|hrs?|h|days?|km|mth|L|ltrs?)?$/i.test(
    cleaned
  );
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  return (
    <div className="my-3 rounded-xl overflow-hidden border border-[#27272A] bg-[#09090B] shadow-xs">
      <div className="flex items-center justify-between px-3 py-1.5 bg-[#18181B] border-b border-[#27272A] text-[10.5px] font-medium text-[#A1A1AA]">
        <span className="uppercase tracking-wider font-mono">{language || 'text'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-[#27272A] text-[#A1A1AA] hover:text-[#FAFAFA] transition-colors cursor-pointer"
        >
          {copied ? (
            <>
              <Check size={11} className="text-[#4ADE80]" />
              <span className="text-[#4ADE80]">Copied</span>
            </>
          ) : (
            <>
              <Copy size={11} />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-3 text-[12px] leading-relaxed font-mono text-[#E4E4E7] overflow-x-auto">
        <code>{code}</code>
      </pre>
    </div>
  );
}

interface ParsedListItem {
  indent: number;
  text: string;
  children: ParsedListItem[];
}

function getIndentWidth(line: string): number {
  const match = line.match(/^(\s*)/);
  if (!match) return 0;
  return match[1].replace(/\t/g, '  ').length;
}

/**
 * Parses contiguous list lines (keeping one or more nested indent levels intact)
 * so sub-bullets from Gemini stay nested instead of collapsing into plain text.
 */
function parseListBlock(
  lines: string[],
  startIndex: number,
  ordered: boolean
): { items: ParsedListItem[]; nextIndex: number } {
  const markerRe = ordered ? /^\d+\.\s+(.*)$/ : /^[-*•]\s+(.*)$/;
  const baseIndent = getIndentWidth(lines[startIndex]);
  const root: ParsedListItem[] = [];
  const stack: ParsedListItem[] = [];

  let i = startIndex;
  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed) break;

    const indent = getIndentWidth(raw);
    const anyListMatch = trimmed.match(/^(?:[-*•]|\d+\.)\s+(.*)$/);
    if (!anyListMatch) break;

    // Stop if a sibling list at root indent switched between ordered and unordered
    if (indent <= baseIndent && !markerRe.test(trimmed)) break;

    const item: ParsedListItem = { indent, text: anyListMatch[1], children: [] };

    while (stack.length > 0 && stack[stack.length - 1].indent >= indent) {
      stack.pop();
    }

    if (stack.length === 0) {
      root.push(item);
    } else {
      stack[stack.length - 1].children.push(item);
    }
    stack.push(item);
    i += 1;
  }

  return { items: root, nextIndex: i };
}

function renderListItems(
  items: ParsedListItem[],
  ordered: boolean,
  keyPrefix: string
): React.ReactNode {
  const ListTag = ordered ? 'ol' : 'ul';
  const listClass = ordered
    ? 'list-decimal pl-5 space-y-1.5 marker:text-[#64748B] dark:marker:text-[#71717A] marker:font-medium'
    : 'list-disc pl-5 space-y-1.5 marker:text-[#1D4ED8]/70 dark:marker:text-[#60A5FA]/80';

  return (
    <ListTag className={listClass}>
      {items.map((item, idx) => (
        <li key={`${keyPrefix}-${idx}`} className="leading-[1.6] text-[#1E293B] dark:text-[#E4E4E7] pl-0.5">
          <span>{renderInline(item.text, `${keyPrefix}-${idx}`)}</span>
          {item.children.length > 0 && (
            <div className="mt-1.5">
              {renderListItems(item.children, false, `${keyPrefix}-${idx}-sub`)}
            </div>
          )}
        </li>
      ))}
    </ListTag>
  );
}

export default function MarkdownMessage({ content }: Props) {
  const lines = content.split(/\r?\n/);
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const language = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push(
        <CodeBlock key={`code-${i}`} language={language} code={codeLines.join('\n')} />
      );
      continue;
    }

    // Horizontal rule
    if (isHorizontalRule(trimmed)) {
      blocks.push(
        <hr
          key={`hr-${i}`}
          className="my-3.5 border-0 border-t border-[#CFD6E0] dark:border-[#27272A]"
        />
      );
      i += 1;
      continue;
    }

    // Blockquote / callout
    if (/^>\s?/.test(trimmed)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push(
        <blockquote
          key={`bq-${i}`}
          className="my-2.5 px-3.5 py-2 rounded-r-xl border-l-[3px] border-[#1D4ED8] dark:border-[#3B82F6] bg-[#E8EDF3]/80 dark:bg-[#18181B] text-[#334155] dark:text-[#D4D4D8] text-[12.5px] leading-relaxed"
        >
          {quoteLines.map((ql, qi) => (
            <p key={qi} className={qi > 0 ? 'mt-1' : ''}>
              {renderInline(ql, `bq-${i}-${qi}`)}
            </p>
          ))}
        </blockquote>
      );
      continue;
    }

    // Markdown table with smart alignment and numeric tabular formatting
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      const headers = splitTableRow(line);
      const alignments = parseTableAlignments(lines[i + 1], headers.length);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }

      const resolvedAligns: TableAlign[] = headers.map((_, ci) => {
        if (alignments[ci] !== 'left') return alignments[ci];
        if (rows.length === 0) return 'left';
        const nonEmpty = rows.map((r) => r[ci] ?? '').filter((v) => v.trim() !== '');
        if (nonEmpty.length > 0 && nonEmpty.every(looksNumericCell)) return 'right';
        return 'left';
      });

      const alignClass = (align: TableAlign) =>
        align === 'right' ? 'text-right tabular-nums' : align === 'center' ? 'text-center' : 'text-left';

      blocks.push(
        <div
          key={`table-${i}`}
          className="my-3 overflow-x-auto rounded-xl border border-[#CFD6E0] dark:border-[#27272A] bg-white dark:bg-[#0D0D10] shadow-2xs"
        >
          <table className="min-w-full text-[12.5px] border-collapse">
            <thead className="bg-[#E8EDF3] dark:bg-[#18181B] border-b border-[#CFD6E0] dark:border-[#27272A]">
              <tr>
                {headers.map((h, hi) => (
                  <th
                    key={hi}
                    className={`px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-[#475569] dark:text-[#A1A1AA] whitespace-nowrap ${alignClass(
                      resolvedAligns[hi]
                    )}`}
                  >
                    {renderInline(h, `th-${i}-${hi}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#27272A]/80">
              {rows.map((row, ri) => (
                <tr
                  key={ri}
                  className={
                    ri % 2 === 1
                      ? 'bg-[#F8FAFC]/80 dark:bg-[#121215]/70 hover:bg-[#EFF6FF]/60 dark:hover:bg-[#1F1F24] transition-colors'
                      : 'hover:bg-[#EFF6FF]/60 dark:hover:bg-[#1F1F24] transition-colors'
                  }
                >
                  {headers.map((_, ci) => {
                    const cellText = row[ci] ?? '';
                    const isNum = resolvedAligns[ci] === 'right';
                    return (
                      <td
                        key={ci}
                        className={`px-3 py-2 text-[#1E293B] dark:text-[#E4E4E7] align-top ${alignClass(
                          resolvedAligns[ci]
                        )} ${isNum ? 'whitespace-nowrap font-medium' : 'min-w-[110px] leading-snug'}`}
                      >
                        {renderInline(cellText, `td-${i}-${ri}-${ci}`)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Headings (h1 - h4)
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const cls =
        level === 1
          ? 'text-[15.5px] font-bold tracking-tight text-[#0F172A] dark:text-[#FAFAFA] mt-3.5 mb-2 pb-1.5 border-b border-[#CFD6E0] dark:border-[#27272A] first:mt-0'
          : level === 2
          ? 'text-[14.5px] font-semibold tracking-tight text-[#0F172A] dark:text-[#FAFAFA] mt-3.5 mb-1.5 pb-1 border-b border-[#CFD6E0]/70 dark:border-[#27272A]/80 first:mt-0'
          : level === 3
          ? 'text-[13.5px] font-semibold text-[#0F172A] dark:text-[#FAFAFA] mt-3 mb-1 first:mt-0'
          : 'text-[12.5px] font-semibold uppercase tracking-wide text-[#475569] dark:text-[#A1A1AA] mt-2.5 mb-1 first:mt-0';
      blocks.push(
        <p key={`h-${i}`} className={cls}>
          {renderInline(headingMatch[2], `h-${i}`)}
        </p>
      );
      i += 1;
      continue;
    }

    // Unordered list (with nested indent support)
    if (/^[-*•]\s+/.test(trimmed)) {
      const { items, nextIndex } = parseListBlock(lines, i, false);
      blocks.push(
        <div key={`ul-${i}`} className="my-2">
          {renderListItems(items, false, `ul-${i}`)}
        </div>
      );
      i = nextIndex;
      continue;
    }

    // Ordered list (with nested indent support)
    if (/^\d+\.\s+/.test(trimmed)) {
      const { items, nextIndex } = parseListBlock(lines, i, true);
      blocks.push(
        <div key={`ol-${i}`} className="my-2">
          {renderListItems(items, true, `ol-${i}`)}
        </div>
      );
      i = nextIndex;
      continue;
    }

    // Paragraph (preserve intentional single line breaks for key-value summaries)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].trim().startsWith('```') &&
      !isHorizontalRule(lines[i].trim()) &&
      !/^>\s?/.test(lines[i].trim()) &&
      !/^(#{1,4})\s+/.test(lines[i].trim()) &&
      !/^[-*•]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim()) &&
      !(lines[i].trim().includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push(
      <p key={`p-${i}`} className="leading-[1.65] text-[#1E293B] dark:text-[#E4E4E7] my-1.5 first:mt-0 last:mb-0">
        {paraLines.map((pl, pi) => (
          <React.Fragment key={pi}>
            {pi > 0 && <br />}
            {renderInline(pl, `p-${i}-${pi}`)}
          </React.Fragment>
        ))}
      </p>
    );
  }

  return <div className="text-[13.5px] break-words">{blocks}</div>;
}
