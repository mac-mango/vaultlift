import { CORE_SCHEMA, dump, load } from 'js-yaml';

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const NOTION_PROP_LINE_RE = /^([^:\n]+?)\s*:\s*(.*)$/;

/**
 * Strips Notion's duplicate `Key: Value` property block emitted directly after
 * the leading `# Title` heading when those keys match known CSV headers.
 */
export function stripNotionTopProperties(
  markdown: string,
  knownHeaders: string[]
): { body: string; strippedCount: number } {
  if (knownHeaders.length === 0 || markdown.length === 0) {
    return { body: markdown, strippedCount: 0 };
  }

  const normalizedHeaders = new Set<string>();
  for (const header of knownHeaders) {
    const norm = normalizeHeaderKey(header);
    if (norm.length > 0) {
      normalizedHeaders.add(norm);
    }
  }
  if (normalizedHeaders.size === 0) {
    return { body: markdown, strippedCount: 0 };
  }

  const normalized = markdown.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  let prefix = '';
  let remainder = normalized;
  const fmMatch = FRONTMATTER_RE.exec(normalized);
  if (fmMatch) {
    prefix = fmMatch[0];
    remainder = normalized.slice(prefix.length);
  }

  const lines = remainder.split('\n');
  let titleIdx = 0;
  while (titleIdx < lines.length && lines[titleIdx].trim() === '') {
    titleIdx += 1;
  }

  if (titleIdx >= lines.length || !/^#\s+\S/.test(lines[titleIdx])) {
    return { body: markdown, strippedCount: 0 };
  }

  let blockStart = titleIdx + 1;
  while (blockStart < lines.length && lines[blockStart].trim() === '') {
    blockStart += 1;
  }

  if (blockStart >= lines.length) {
    return { body: markdown, strippedCount: 0 };
  }

  const keptPropLines: string[] = [];
  let strippedCount = 0;
  let cursor = blockStart;

  while (cursor < lines.length) {
    const line = lines[cursor];
    if (line.trim() === '') {
      break;
    }

    // Never strip headings, fences, blockquotes, list items, or horizontal rules.
    if (/^(?:#{1,6}\s|```|~~~|>\s?|[-*+]\s|\d+\.\s|---+$)/.test(line.trim())) {
      break;
    }

    const match = NOTION_PROP_LINE_RE.exec(line);
    if (!match) {
      break;
    }

    const candidateKey = normalizeHeaderKey(match[1]);
    if (normalizedHeaders.has(candidateKey)) {
      strippedCount += 1;
    } else {
      keptPropLines.push(line);
    }
    cursor += 1;
  }

  if (strippedCount === 0) {
    return { body: markdown, strippedCount: 0 };
  }

  // Skip blank lines immediately following the stripped block so we leave one clean separator.
  let afterBlock = cursor;
  while (afterBlock < lines.length && lines[afterBlock].trim() === '') {
    afterBlock += 1;
  }

  const headLines = lines.slice(0, titleIdx + 1);
  const restLines = lines.slice(afterBlock);
  const outParts: string[] = [headLines.join('\n')];

  if (keptPropLines.length > 0 && restLines.length > 0) {
    outParts.push(keptPropLines.join('\n'));
    outParts.push(restLines.join('\n'));
  } else if (keptPropLines.length > 0) {
    outParts.push(keptPropLines.join('\n'));
  } else if (restLines.length > 0) {
    outParts.push(restLines.join('\n'));
  }

  const reconstructed = outParts.join('\n\n');
  const trailingNewline = normalized.endsWith('\n') && !reconstructed.endsWith('\n') ? '\n' : '';
  return {
    body: `${prefix}${reconstructed}${trailingNewline}`,
    strippedCount,
  };
}

/**
 * Merges property values into YAML frontmatter at the top of a Markdown document.
 * Null and undefined values are omitted; ISO date strings stay `YYYY-MM-DD`.
 */
export function injectFrontmatter(
  markdown: string,
  props: Record<string, string | number | boolean | string[] | null>
): string {
  const normalized = markdown.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const { existing, body } = extractExistingFrontmatter(normalized);

  const merged: Record<string, unknown> = { ...existing };
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined) {
      continue;
    }
    if (value === null) {
      delete merged[key];
      continue;
    }
    merged[key] = value;
  }

  if (Object.keys(merged).length === 0) {
    return body;
  }

  // CORE_SCHEMA keeps ISO `YYYY-MM-DD` dates as plain strings instead of Date timestamps.
  const serialized = dump(merged, {
    schema: CORE_SCHEMA,
    lineWidth: -1,
    noRefs: true,
    quoteStyle: 'double',
    forceQuotes: false,
  }).trimEnd();

  const cleanBody = body.replace(/^\n+/, '');
  if (cleanBody.length === 0) {
    return `---\n${serialized}\n---\n`;
  }
  return `---\n${serialized}\n---\n\n${cleanBody}`;
}

function normalizeHeaderKey(raw: string): string {
  return raw
    .trim()
    .replace(/^\*{1,2}(.*?)\*{1,2}$/, '$1')
    .replace(/[:\s]+$/g, '')
    .toLowerCase();
}

function extractExistingFrontmatter(markdown: string): {
  existing: Record<string, unknown>;
  body: string;
} {
  const match = FRONTMATTER_RE.exec(markdown);
  if (!match) {
    return { existing: {}, body: markdown };
  }

  try {
    const parsed = load(match[1], { schema: CORE_SCHEMA });
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return {
        existing: parsed as Record<string, unknown>,
        body: markdown.slice(match[0].length),
      };
    }
  } catch {
    // Leave malformed frontmatter-like content untouched in the body.
  }

  return { existing: {}, body: markdown };
}
