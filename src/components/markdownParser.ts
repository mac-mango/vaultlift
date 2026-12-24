export interface FrontmatterEntry {
  key: string;
  value: string | number | boolean | string[];
}

export type BlockNode =
  | { type: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'callout'; kind: string; title: string; collapsible: boolean; defaultOpen: boolean; body: string[] }
  | { type: 'details'; summary: string; body: string }
  | { type: 'blockquote'; lines: string[] }
  | { type: 'code'; lang: string; code: string }
  | { type: 'list'; ordered: boolean; items: Array<{ text: string; checked?: boolean }> }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'embed'; target: string; alt?: string }
  | { type: 'hr' };

export interface ParsedMarkdown {
  frontmatter: FrontmatterEntry[];
  blocks: BlockNode[];
}

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    const inner = trimmed.slice(1, -1);
    return trimmed.startsWith('"')
      ? inner.replace(/\\"/g, '"').replace(/\\n/g, '\n').replace(/\\\\/g, '\\')
      : inner.replace(/''/g, "'");
  }
  return trimmed;
}

function parseYamlValue(raw: string): string | number | boolean | string[] {
  const trimmed = raw.trim();
  if (trimmed === 'true' || trimmed === 'True') return true;
  if (trimmed === 'false' || trimmed === 'False') return false;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) return [];
    const items: string[] = [];
    let current = '';
    let quote: '"' | "'" | null = null;
    for (let i = 0; i < inner.length; i += 1) {
      const ch = inner[i];
      if ((ch === '"' || ch === "'") && inner[i - 1] !== '\\') {
        quote = quote === ch ? null : quote ?? ch;
        current += ch;
      } else if (ch === ',' && !quote) {
        items.push(unquoteYamlScalar(current));
        current = '';
      } else {
        current += ch;
      }
    }
    if (current.trim()) items.push(unquoteYamlScalar(current));
    return items;
  }
  return unquoteYamlScalar(trimmed);
}

export function extractFrontmatter(markdown: string): {
  frontmatter: FrontmatterEntry[];
  body: string;
} {
  const normalized = markdown.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!normalized.startsWith('---\n')) {
    return { frontmatter: [], body: normalized };
  }
  const endIdx = normalized.indexOf('\n---', 4);
  if (endIdx === -1) {
    return { frontmatter: [], body: normalized };
  }
  const afterMarker = normalized.slice(endIdx + 4);
  if (afterMarker.length > 0 && !afterMarker.startsWith('\n')) {
    return { frontmatter: [], body: normalized };
  }

  const rawYaml = normalized.slice(4, endIdx);
  const body = afterMarker.replace(/^\n+/, '');
  const lines = rawYaml.split('\n');
  const entries: FrontmatterEntry[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith('#')) {
      i += 1;
      continue;
    }
    const kvMatch = line.match(/^([A-Za-z0-9_-]+|"(?:[^"\\]|\\.)+"|'(?:[^'\\]|'')+'):\s*(.*)$/);
    if (!kvMatch) {
      i += 1;
      continue;
    }
    const key = unquoteYamlScalar(kvMatch[1]);
    const rest = kvMatch[2];
    if (!rest.trim()) {
      // Check for indented YAML list items.
      const listItems: string[] = [];
      let j = i + 1;
      while (j < lines.length) {
        const listMatch = lines[j].match(/^\s*-\s+(.*)$/);
        if (listMatch) {
          listItems.push(unquoteYamlScalar(listMatch[1]));
          j += 1;
        } else if (!lines[j].trim()) {
          j += 1;
        } else {
          break;
        }
      }
      if (listItems.length > 0) {
        entries.push({ key, value: listItems });
        i = j;
        continue;
      }
      entries.push({ key, value: '' });
      i += 1;
    } else {
      entries.push({ key, value: parseYamlValue(rest) });
      i += 1;
    }
  }

  return { frontmatter: entries, body };
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') {
      cur += '|';
      i += 1;
    } else if (trimmed[i] === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += trimmed[i];
    }
  }
  cells.push(cur.trim());
  return cells;
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('-')) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function startsBlock(line: string, nextLine?: string): boolean {
  if (!line.trim()) return true;
  if (/^#{1,6}\s+/.test(line)) return true;
  if (/^```/.test(line)) return true;
  if (/^>/.test(line)) return true;
  if (/^([-*_])\1{2,}\s*$/.test(line.trim())) return true;
  if (/^\s*[-*+]\s+/.test(line)) return true;
  if (/^\s*\d+[.)]\s+/.test(line)) return true;
  if (/^<details(?:\s|>)/i.test(line.trim())) return true;
  if (/^!\[\[[^\]]+\]\]\s*$/.test(line.trim())) return true;
  if (line.includes('|') && nextLine !== undefined && isTableSeparator(nextLine)) return true;
  return false;
}

export function parseMarkdown(markdown: string): ParsedMarkdown {
  const { frontmatter, body } = extractFrontmatter(markdown);
  const lines = body.split('\n');
  const blocks: BlockNode[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = line.match(/^```([A-Za-z0-9_+-]*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1] ?? '';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: 'code', lang, code: codeLines.join('\n') });
      continue;
    }

    // HTML <details><summary>...</summary>...</details>
    if (/^<details(?:\s|>)/i.test(trimmed)) {
      const detailLines: string[] = [];
      while (i < lines.length) {
        detailLines.push(lines[i]);
        if (/<\/details>/i.test(lines[i])) {
          i += 1;
          break;
        }
        i += 1;
      }
      const joined = detailLines.join('\n');
      const match = joined.match(/<details[^>]*>\s*(?:<summary[^>]*>([\s\S]*?)<\/summary>)?([\s\S]*?)<\/details>/i);
      if (match) {
        blocks.push({
          type: 'details',
          summary: (match[1] ?? 'Details').trim(),
          body: (match[2] ?? '').trim(),
        });
      } else {
        blocks.push({ type: 'paragraph', text: joined });
      }
      continue;
    }

    // Heading
    const headingMatch = line.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      const level = headingMatch[1].length as 1 | 2 | 3 | 4 | 5 | 6;
      blocks.push({ type: 'heading', level, text: headingMatch[2].replace(/\s+#+\s*$/, '').trim() });
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^([-*_])\1{2,}\s*$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // Standalone Obsidian embed ![[target]]
    const standaloneEmbed = trimmed.match(/^!\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/);
    if (standaloneEmbed) {
      blocks.push({
        type: 'embed',
        target: standaloneEmbed[1].trim(),
        alt: standaloneEmbed[2]?.trim(),
      });
      i += 1;
      continue;
    }

    // Obsidian callout or blockquote
    if (/^>/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^>\s?/, ''));
        i += 1;
      }
      const calloutMatch = quoteLines[0]?.match(/^\[!([A-Za-z0-9_-]+)\]([+-])?\s*(.*)$/);
      if (calloutMatch) {
        const kind = calloutMatch[1].toLowerCase();
        const fold = calloutMatch[2];
        const title = calloutMatch[3]?.trim() || kind.charAt(0).toUpperCase() + kind.slice(1);
        blocks.push({
          type: 'callout',
          kind,
          title,
          collapsible: fold === '-' || fold === '+',
          defaultOpen: fold !== '-',
          body: quoteLines.slice(1),
        });
      } else {
        blocks.push({ type: 'blockquote', lines: quoteLines });
      }
      continue;
    }

    // GFM table
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    // Unordered / task list
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: Array<{ text: string; checked?: boolean }> = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const content = lines[i].replace(/^\s*[-*+]\s+/, '');
        const taskMatch = content.match(/^\[([ xX])\]\s+(.*)$/);
        if (taskMatch) {
          items.push({ checked: taskMatch[1].toLowerCase() === 'x', text: taskMatch[2] });
        } else {
          items.push({ text: content });
        }
        i += 1;
      }
      blocks.push({ type: 'list', ordered: false, items });
      continue;
    }

    // Ordered list
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: Array<{ text: string; checked?: boolean }> = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push({ text: lines[i].replace(/^\s*\d+[.)]\s+/, '') });
        i += 1;
      }
      blocks.push({ type: 'list', ordered: true, items });
      continue;
    }

    // Paragraph (collect consecutive non-block lines)
    const paraLines: string[] = [line];
    i += 1;
    while (i < lines.length && !startsBlock(lines[i], lines[i + 1])) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push({ type: 'paragraph', text: paraLines.join(' ') });
  }

  return { frontmatter, blocks };
}
