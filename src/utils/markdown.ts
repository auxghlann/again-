import { escapeHtml } from '../components/icons';

/**
 * Parses inline markdown: bold, italic, and inline code.
 */
function parseInline(text: string): string {
  // Escape raw HTML first so nested formatting (e.g. **`stg_customers`**) never double-escapes tags
  const codeTokens: string[] = [];
  let out = escapeHtml(text).replace(/`([^`]+)`/g, (_m, code: string) => {
    const idx = codeTokens.push(code) - 1;
    return `@@CODE_TOKEN_${idx}@@`;
  });

  // Bold: **text**
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong class="font-semibold text-brand-text">$1</strong>');

  // Italic: *text* (when not preceded or followed by another asterisk)
  out = out.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, '<em class="italic text-brand-text">$1</em>');

  // Restore inline code spans
  out = out.replace(/@@CODE_TOKEN_(\d+)@@/g, (_m, idxStr: string) => {
    const code = codeTokens[Number(idxStr)] ?? '';
    return `<code class="px-1 py-0.5 rounded bg-brand-surface2 font-mono text-[12px] text-brand-text">${code}</code>`;
  });

  return out;
}

/**
 * Checks if a block represents a markdown or ASCII table and renders it as an HTML table.
 */
function tryParseTable(block: string): string | null {
  const lines = block.trim().split('\n').map((l) => l.trim());
  if (lines.length < 2) return null;

  // Find contiguous lines that look like table rows
  const tableLineIndices: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith('|') && l.endsWith('|') && l.length > 2) {
      tableLineIndices.push(i);
    } else if (l.startsWith('+') && l.includes('-') && l.endsWith('+')) {
      tableLineIndices.push(i);
    }
  }

  if (tableLineIndices.length < 2) return null;

  // Preceding and trailing non-table lines in the same block
  const firstTableIdx = tableLineIndices[0];
  const lastTableIdx = tableLineIndices[tableLineIndices.length - 1];
  const preText = lines.slice(0, firstTableIdx).join('\n');
  const tableLines = lines.slice(firstTableIdx, lastTableIdx + 1);
  const postText = lines.slice(lastTableIdx + 1).join('\n');

  // Filter out pure separator lines like +---+---+ or |---|---|
  const dataLines = tableLines.filter((l) => {
    return !/^(\+[-+]+\+|\|[-:| ]+\|)$/.test(l);
  });

  if (dataLines.length === 0) return null;

  // Extract cell values from each row
  const rows = dataLines.map((l) => {
    const content = l.replace(/^\|/, '').replace(/\|$/, '');
    return content.split('|').map((c) => c.trim());
  });

  if (rows.length === 0 || rows[0].length === 0) return null;

  const headerRow = rows[0];
  const bodyRows = rows.slice(1);

  const theadHtml = `
    <thead class="bg-brand-surface2 border-b border-brand-line text-brand-muted font-semibold">
      <tr>
        ${headerRow.map((h) => `<th class="px-3 py-2">${escapeHtml(h)}</th>`).join('')}
      </tr>
    </thead>
  `;

  const tbodyHtml = `
    <tbody class="divide-y divide-brand-line text-brand-text">
      ${bodyRows
        .map(
          (row) => `
        <tr class="hover:bg-brand-surface2/40 transition-colors">
          ${row.map((cell) => `<td class="px-3 py-1.5 whitespace-nowrap">${parseInline(cell)}</td>`).join('')}
        </tr>`
        )
        .join('')}
    </tbody>
  `;

  const tableHtml = `
    <div class="my-3.5 overflow-x-auto rounded-md border border-brand-line bg-brand-surface">
      <table class="w-full text-left text-xs font-mono">
        ${theadHtml}
        ${tbodyHtml}
      </table>
    </div>
  `;

  let result = '';
  if (preText) {
    result += `<p class="my-2 leading-relaxed text-brand-text text-sm">${parseInline(preText).replace(/\n/g, '<br>')}</p>`;
  }
  result += tableHtml;
  if (postText) {
    result += `<p class="my-2 leading-relaxed text-brand-text text-sm">${parseInline(postText).replace(/\n/g, '<br>')}</p>`;
  }
  return result;
}

interface ParsedListItem {
  indent: number;
  type: 'ul' | 'ol';
  content: string;
}

function parseListLine(line: string): ParsedListItem | null {
  const ulMatch = /^(\s*)[-*]\s+(.*)$/.exec(line);
  if (ulMatch) {
    return {
      indent: ulMatch[1].replace(/\t/g, '  ').length,
      type: 'ul',
      content: ulMatch[2].trim(),
    };
  }
  const olMatch = /^(\s*)\d+\.\s+(.*)$/.exec(line);
  if (olMatch) {
    return {
      indent: olMatch[1].replace(/\t/g, '  ').length,
      type: 'ol',
      content: olMatch[2].trim(),
    };
  }
  return null;
}

function renderListAt(
  items: ParsedListItem[],
  startIdx: number,
  baseIndent: number,
  depth: number
): [string, number] {
  const listType = items[startIdx].type;
  const tag = listType === 'ol' ? 'ol' : 'ul';
  const markerClass =
    listType === 'ol'
      ? 'list-decimal'
      : depth === 0
      ? 'list-disc'
      : depth === 1
      ? 'list-[circle]'
      : 'list-[square]';
  const spacingClass = depth === 0 ? 'my-2 space-y-1' : 'mt-1 space-y-1';
  const listClass = `${markerClass} list-outside pl-5 ${spacingClass} text-brand-text text-sm`;

  const liParts: string[] = [];
  let i = startIdx;

  while (i < items.length) {
    const item = items[i];
    if (item.indent < baseIndent) break;
    if (item.indent === baseIndent && item.type !== listType) break;

    if (item.indent > baseIndent) {
      const [nestedHtml, nextIdx] = renderListAt(items, i, item.indent, depth + 1);
      if (liParts.length > 0) {
        const lastIdx = liParts.length - 1;
        liParts[lastIdx] = liParts[lastIdx].replace(/<\/li>$/, `${nestedHtml}</li>`);
      } else {
        liParts.push(`<li>${nestedHtml}</li>`);
      }
      i = nextIdx;
      continue;
    }

    let liBody = parseInline(item.content);
    i++;

    while (i < items.length && items[i].indent > baseIndent) {
      const [nestedHtml, nextIdx] = renderListAt(items, i, items[i].indent, depth + 1);
      liBody += nestedHtml;
      i = nextIdx;
    }

    liParts.push(`<li class="leading-relaxed">${liBody}</li>`);
  }

  return [`<${tag} class="${listClass}">${liParts.join('')}</${tag}>`, i];
}

function renderListItems(items: ParsedListItem[]): string {
  const out: string[] = [];
  let idx = 0;
  while (idx < items.length) {
    const [html, nextIdx] = renderListAt(items, idx, items[idx].indent, 0);
    out.push(html);
    idx = nextIdx;
  }
  return out.join('\n');
}

function renderHeading(level: number, text: string): string {
  const headingText = parseInline(text);
  if (level === 1) {
    return `<h1 class="text-xl font-bold tracking-tight text-brand-text mt-4 mb-2">${headingText}</h1>`;
  }
  if (level === 2) {
    return `<h2 class="text-base font-bold tracking-tight text-brand-text mt-4 mb-2">${headingText}</h2>`;
  }
  return `<h3 class="text-xs font-bold uppercase tracking-wider text-brand-muted mt-3 mb-1.5">${headingText}</h3>`;
}

/**
 * Parses and formats markdown text into semantic HTML with Tailwind styling.
 */
export function renderMarkdown(markdown: string): string {
  if (!markdown) return '';

  const text = markdown.replace(/\r\n/g, '\n');
  const parts = text.split(/(```[\s\S]*?```|\n\n+)/);

  const rendered = parts.map((rawBlock) => {
    const trimmed = rawBlock.trim();
    if (!trimmed) return '';

    // Code fence block
    if (trimmed.startsWith('```')) {
      const codeLines = trimmed.split('\n');
      const cleanLines = codeLines.slice(1, -1);
      const codeContent = cleanLines.join('\n');
      return `<pre class="my-2 p-3 bg-brand-surface2 border border-brand-line rounded-lg font-mono text-xs overflow-x-auto text-brand-text leading-relaxed"><code>${escapeHtml(codeContent)}</code></pre>`;
    }

    // Try parsing as table (Markdown or ASCII)
    const tableHtml = tryParseTable(trimmed);
    if (tableHtml) {
      return tableHtml;
    }

    // Preserve per-line leading indentation for nested lists while ignoring blank boundary lines
    const blockLines = rawBlock.replace(/^\n+|\n+$/g, '').split('\n');
    const segments: string[] = [];
    let paraBuf: string[] = [];
    let listBuf: ParsedListItem[] = [];

    const flushPara = () => {
      if (paraBuf.length === 0) return;
      segments.push(
        `<p class="my-2 leading-relaxed text-brand-text text-sm">${parseInline(paraBuf.join('\n')).replace(/\n/g, '<br>')}</p>`
      );
      paraBuf = [];
    };

    const flushList = () => {
      if (listBuf.length === 0) return;
      segments.push(renderListItems(listBuf));
      listBuf = [];
    };

    for (const line of blockLines) {
      const trimmedLine = line.trim();
      if (!trimmedLine) continue;

      const hMatch = /^(#{1,3})\s+(.*)$/.exec(trimmedLine);
      if (hMatch) {
        flushPara();
        flushList();
        segments.push(renderHeading(hMatch[1].length, hMatch[2]));
        continue;
      }

      const listItem = parseListLine(line);
      if (listItem) {
        flushPara();
        listBuf.push(listItem);
        continue;
      }

      flushList();
      paraBuf.push(trimmedLine);
    }

    flushPara();
    flushList();

    return segments.join('\n');
  });

  return rendered.filter(Boolean).join('\n');
}
