import type { ColumnSchema, ColumnType } from './types';

export interface RelationResolver {
  resolve(rawRef: string): { title: string; outputPath?: string } | null;
}

const CHECKBOX_TRUE = new Set(['yes', 'true', '☑', '[x]']);
const CHECKBOX_FALSE = new Set(['no', 'false', '☐', '[ ]']);

const SELECT_HEADER_RE =
  /\b(status|stage|state|phase|priority|category|type|group|bucket|column|board|tier|severity|quarter|role|department|region|source|channel|effort|size|complexity)\b/i;
const KANBAN_HEADER_RE = /\b(status|stage|state|phase|priority|column|board)\b/i;
const PRIORITY_HEADER_RE = /\b(priority|severity|urgency)\b/i;
const MULTI_SELECT_HEADER_RE =
  /\b(tags?|labels?|topics?|areas?|skills?|tools?|channels?|platforms?|teams?|owners?|assignees?|stakeholders?|disciplines?|components?|modules?|keywords?|categories)\b/i;

const PERCENT_RE = /^[+-]?(?:\d{1,3}(?:,\d{3})*|\d+)(?:\.\d+)?\s*%$/;
const PLAIN_NUMBER_RE = /^[+-]?(?:0|[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d*)(?:\.\d+)?$/;
const LEADING_ZERO_DECIMAL_RE = /^[+-]?0\.\d+$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const HTTP_URL_RE = /^https?:\/\/\S+$/i;

const LEADING_CURRENCY_RE =
  /^([+-]?)\s*(US\$|CA\$|AU\$|C\$|A\$|S\$|R\$|CHF|[$€£¥₹₩₽₺])\s*([+-]?)\s*(\d[\d.,]*)$/;
const PAREN_CURRENCY_RE =
  /^\(\s*(US\$|CA\$|AU\$|C\$|A\$|S\$|R\$|CHF|[$€£¥₹₩₽₺])\s*(\d[\d.,]*)\s*\)$/;
const TRAILING_CURRENCY_RE = /^([+-]?)\s*(\d[\d.,]*)\s*(CHF|kr|[$€£¥₹₩₽₺])$/i;

const RELATION_REF_RE =
  /^(?:https?:\/\/[^\s)]*notion\.so[^\s)]*|[^\r\n]+\.(?:md|csv)|[^\r\n]*[0-9a-fA-F]{32}[^\r\n]*)$/i;

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const WORKFLOW_ORDER: Array<{ rank: number; terms: string[] }> = [
  { rank: 10, terms: ['backlog', 'icebox', 'someday', 'idea', 'ideas', 'inbox', 'triage'] },
  {
    rank: 20,
    terms: [
      'to do',
      'todo',
      'not started',
      'planned',
      'queued',
      'scheduled',
      'ready',
      'next',
      'up next',
      'open',
      'new',
      'draft',
      'proposed',
    ],
  },
  {
    rank: 30,
    terms: [
      'in progress',
      'in-progress',
      'doing',
      'active',
      'working',
      'started',
      'wip',
      'building',
      'development',
      'in dev',
      'designing',
      'research',
    ],
  },
  {
    rank: 40,
    terms: [
      'in review',
      'review',
      'code review',
      'pr review',
      'qa',
      'testing',
      'test',
      'staging',
      'awaiting feedback',
      'waiting',
      'pending',
      'on hold',
      'blocked',
      'needs info',
    ],
  },
  { rank: 50, terms: ['approved', 'ready to ship', 'ready for launch'] },
  {
    rank: 60,
    terms: [
      'done',
      'complete',
      'completed',
      'shipped',
      'launched',
      'published',
      'resolved',
      'closed',
      'finished',
      'merged',
    ],
  },
  {
    rank: 70,
    terms: [
      'archived',
      'cancelled',
      'canceled',
      'dropped',
      "won't do",
      'wont do',
      'deprecated',
      'rejected',
    ],
  },
];

const PRIORITY_ORDER: Array<{ rank: number; terms: string[] }> = [
  { rank: 10, terms: ['p0', 'critical', 'urgent', 'blocker', 'highest', 'sev0', 'sev-0'] },
  { rank: 20, terms: ['p1', 'high', 'major', 'sev1', 'sev-1'] },
  { rank: 30, terms: ['p2', 'medium', 'normal', 'moderate', 'standard', 'sev2', 'sev-2'] },
  { rank: 40, terms: ['p3', 'low', 'minor', 'sev3', 'sev-3'] },
  { rank: 50, terms: ['p4', 'lowest', 'trivial', 'none', 'sev4', 'sev-4'] },
];

/**
 * Converts a Notion column header into a safe lowercase snake_case YAML key.
 */
export function toPropertyKey(rawName: string): string {
  const normalized = rawName
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

  if (normalized.length === 0) {
    return 'property';
  }

  return /^[0-9]/.test(normalized) ? `prop_${normalized}` : normalized;
}

/**
 * Infers Obsidian-compatible column schemas from parsed Notion CSV data.
 */
export function inferDatabaseSchema(
  headers: string[],
  rows: Record<string, string>[]
): ColumnSchema[] {
  const usedKeys = new Set<string>();
  const hasExplicitTagsColumn = headers.some(
    (header, idx) => idx > 0 && toPropertyKey(header) === 'tags'
  );

  return headers.map((rawName, index) => {
    const rawValues = rows.map((row) => (row[rawName] ?? '').trim());
    const nonEmpty = rawValues.filter((v) => v.length > 0);
    const sampleValues = Array.from(new Set(nonEmpty)).slice(0, 5);

    let key = toPropertyKey(rawName);
    if (index === 0) {
      key = uniqueKey(key, usedKeys);
      return {
        rawName,
        key,
        type: 'title',
        sampleValues,
      };
    }

    const inferred = inferColumnType(rawName, nonEmpty);

    // Map singular "Tag" multi-select column to Obsidian's native `tags` key when uncontested.
    if (
      inferred.type === 'multi_select' &&
      key === 'tag' &&
      !hasExplicitTagsColumn &&
      !usedKeys.has('tags')
    ) {
      key = 'tags';
    }

    key = uniqueKey(key, usedKeys);

    const schema: ColumnSchema = {
      rawName,
      key,
      type: inferred.type,
      sampleValues,
    };

    if (inferred.currencySymbol) {
      schema.currencySymbol = inferred.currencySymbol;
    }

    if (inferred.options) {
      schema.options = inferred.options;
    }

    if (inferred.type === 'select' && KANBAN_HEADER_RE.test(rawName)) {
      schema.isKanbanCandidate = true;
    }

    return schema;
  });
}

/**
 * Coerces a CSV row's non-title columns into typed YAML-ready property values.
 */
export function coerceRowProperties(
  row: Record<string, string>,
  schema: ColumnSchema[],
  resolver: RelationResolver,
  linkStyle: 'wikilink' | 'markdown',
  fromOutputPath: string
): Record<string, string | number | boolean | string[] | null> {
  const properties: Record<string, string | number | boolean | string[] | null> = {};

  for (const col of schema) {
    if (col.type === 'title') {
      continue;
    }

    const raw = (row[col.rawName] ?? '').trim();
    if (raw.length === 0) {
      properties[col.key] = null;
      continue;
    }

    switch (col.type) {
      case 'checkbox': {
        const parsed = parseCheckbox(raw);
        properties[col.key] = parsed;
        break;
      }
      case 'number': {
        properties[col.key] = parsePlainNumber(raw);
        break;
      }
      case 'currency': {
        const parsed = parseCurrency(raw);
        properties[col.key] = parsed ? parsed.value : null;
        break;
      }
      case 'percent': {
        properties[col.key] = parsePercent(raw);
        break;
      }
      case 'date': {
        properties[col.key] = parseNotionDate(raw) ?? raw;
        break;
      }
      case 'multi_select': {
        const items = splitMultiSelect(raw);
        properties[col.key] = items.length > 0 ? items : null;
        break;
      }
      case 'relation': {
        const links = coerceRelationCell(raw, resolver, linkStyle, fromOutputPath);
        properties[col.key] = links.length > 0 ? links : null;
        break;
      }
      case 'select':
      case 'url':
      case 'email':
      case 'text': {
        properties[col.key] = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
        break;
      }
    }
  }

  return properties;
}

function uniqueKey(base: string, used: Set<string>): string {
  if (!used.has(base)) {
    used.add(base);
    return base;
  }

  let i = 2;
  while (used.has(`${base}_${i}`)) {
    i += 1;
  }
  const key = `${base}_${i}`;
  used.add(key);
  return key;
}

interface InferredDetails {
  type: ColumnType;
  currencySymbol?: string;
  options?: string[];
}

function inferColumnType(header: string, nonEmpty: string[]): InferredDetails {
  if (nonEmpty.length === 0) {
    return { type: 'text' };
  }

  if (nonEmpty.every((v) => parseCheckbox(v) !== null)) {
    return { type: 'checkbox' };
  }

  if (nonEmpty.every((v) => parseRelationEntries(v) !== null)) {
    return { type: 'relation' };
  }

  if (nonEmpty.every((v) => parseNotionDate(v) !== null)) {
    return { type: 'date' };
  }

  if (nonEmpty.every((v) => parsePercent(v) !== null)) {
    return { type: 'percent' };
  }

  const currencyParsed = nonEmpty.map((v) => parseCurrency(v));
  if (currencyParsed.every((item) => item !== null)) {
    const symbolCounts = new Map<string, number>();
    for (const item of currencyParsed) {
      if (item) {
        symbolCounts.set(item.symbol, (symbolCounts.get(item.symbol) ?? 0) + 1);
      }
    }
    let currencySymbol = '$';
    let bestCount = -1;
    for (const [symbol, count] of symbolCounts.entries()) {
      if (count > bestCount) {
        currencySymbol = symbol;
        bestCount = count;
      }
    }
    return { type: 'currency', currencySymbol };
  }

  if (nonEmpty.every((v) => parsePlainNumber(v) !== null)) {
    return { type: 'number' };
  }

  if (nonEmpty.every((v) => isValidHttpUrl(v))) {
    return { type: 'url' };
  }

  if (nonEmpty.every((v) => EMAIL_RE.test(v))) {
    return { type: 'email' };
  }

  if (isMultiSelectColumn(header, nonEmpty)) {
    const options = Array.from(new Set(nonEmpty.flatMap((v) => splitMultiSelect(v))));
    return { type: 'multi_select', options };
  }

  if (isSelectColumn(header, nonEmpty)) {
    const distinct = Array.from(new Set(nonEmpty));
    const options = KANBAN_HEADER_RE.test(header)
      ? sortKanbanOptions(header, distinct)
      : distinct;
    return { type: 'select', options };
  }

  return { type: 'text' };
}

function parseCheckbox(value: string): boolean | null {
  const lower = value.trim().toLowerCase();
  if (CHECKBOX_TRUE.has(lower)) {
    return true;
  }
  if (CHECKBOX_FALSE.has(lower)) {
    return false;
  }
  return null;
}

function parsePercent(value: string): number | null {
  const trimmed = value.trim();
  if (!PERCENT_RE.test(trimmed)) {
    return null;
  }
  const num = Number(trimmed.replace(/%/g, '').replace(/,/g, '').trim());
  return Number.isFinite(num) ? num : null;
}

function parsePlainNumber(value: string): number | null {
  const trimmed = value.trim();
  if (!PLAIN_NUMBER_RE.test(trimmed) && !LEADING_ZERO_DECIMAL_RE.test(trimmed)) {
    return null;
  }
  const num = Number(trimmed.replace(/,/g, ''));
  return Number.isFinite(num) ? num : null;
}

function parseCurrency(value: string): { symbol: string; value: number } | null {
  const trimmed = value.trim();

  const parenMatch = PAREN_CURRENCY_RE.exec(trimmed);
  if (parenMatch) {
    const amount = parseLocalizedNumeric(parenMatch[2]);
    if (amount === null) {
      return null;
    }
    return { symbol: parenMatch[1], value: -Math.abs(amount) };
  }

  const leadingMatch = LEADING_CURRENCY_RE.exec(trimmed);
  if (leadingMatch) {
    const sign = leadingMatch[1] === '-' || leadingMatch[3] === '-' ? -1 : 1;
    const amount = parseLocalizedNumeric(leadingMatch[4]);
    if (amount === null) {
      return null;
    }
    return { symbol: leadingMatch[2], value: sign * amount };
  }

  const trailingMatch = TRAILING_CURRENCY_RE.exec(trimmed);
  if (trailingMatch) {
    const sign = trailingMatch[1] === '-' ? -1 : 1;
    const amount = parseLocalizedNumeric(trailingMatch[2]);
    if (amount === null) {
      return null;
    }
    return { symbol: trailingMatch[3], value: sign * amount };
  }

  return null;
}

function parseLocalizedNumeric(raw: string): number | null {
  let normalized = raw.trim();
  if (/^\d{1,3}(?:\.\d{3})+,\d{1,2}$/.test(normalized)) {
    normalized = normalized.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(?:,\d{3})*(?:\.\d+)?$/.test(normalized)) {
    normalized = normalized.replace(/,/g, '');
  } else if (/^\d+(?:\.\d+)?$/.test(normalized)) {
    // Plain number with optional decimal point.
  } else if (/^\d+,\d{1,2}$/.test(normalized)) {
    normalized = normalized.replace(',', '.');
  } else {
    return null;
  }

  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

function isValidHttpUrl(value: string): boolean {
  if (!HTTP_URL_RE.test(value)) {
    return false;
  }
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function parseNotionDate(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }

  const rangeParts = trimmed.split(/\s*(?:→|->)\s*/);
  if (rangeParts.length === 2) {
    const endParsed = parseSingleDate(rangeParts[1]);
    if (!endParsed) {
      return null;
    }
    const endYear = Number(endParsed.slice(0, 4));
    return parseSingleDate(rangeParts[0], endYear);
  }

  if (rangeParts.length > 2) {
    return null;
  }

  return parseSingleDate(trimmed);
}

function parseSingleDate(raw: string, fallbackYear?: number): string | null {
  // Strip optional trailing timezone label like "(UTC)" or "(GMT+5:30)".
  const cleaned = raw.trim().replace(/\s*\([^)]+\)\s*$/, '');

  // ISO or slash/dot YYYY-MM-DD with optional time component.
  const isoMatch = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s]+\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\s*(?:AM|PM))?(?:\s*(?:Z|[+-]\d{2}:?\d{2}))?)?$/i.exec(
    cleaned
  );
  if (isoMatch) {
    return formatValidDate(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
  }

  // Notion long/short format: "December 24, 2026" or "Dec 24, 2026 9:00 AM".
  const monthFirstMatch = /^([A-Za-z]+)\s+(\d{1,2})(?:,?\s+(\d{4}))?(?:\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:AM|PM))?)?$/i.exec(
    cleaned
  );
  if (monthFirstMatch) {
    const month = MONTH_MAP[monthFirstMatch[1].toLowerCase()];
    const year = monthFirstMatch[3] ? Number(monthFirstMatch[3]) : fallbackYear;
    if (month && year) {
      return formatValidDate(year, month, Number(monthFirstMatch[2]));
    }
  }

  // Day-first format: "24 December 2026" or "24 Dec 2026".
  const dayFirstMatch = /^(\d{1,2})\s+([A-Za-z]+)(?:,?\s+(\d{4}))?(?:\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:AM|PM))?)?$/i.exec(
    cleaned
  );
  if (dayFirstMatch) {
    const month = MONTH_MAP[dayFirstMatch[2].toLowerCase()];
    const year = dayFirstMatch[3] ? Number(dayFirstMatch[3]) : fallbackYear;
    if (month && year) {
      return formatValidDate(year, month, Number(dayFirstMatch[1]));
    }
  }

  return null;
}

function formatValidDate(year: number, month: number, day: number): string | null {
  if (year < 1000 || year > 9999 || month < 1 || month > 12 || day < 1) {
    return null;
  }
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > maxDay) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

interface ParsedRelationEntry {
  title: string;
  ref: string;
}

/**
 * Scans a Notion relation cell without splitting commas inside titles or refs.
 */
function parseRelationEntries(raw: string): ParsedRelationEntry[] | null {
  const text = raw.trim();
  if (!text.includes('(') || !text.includes(')')) {
    return null;
  }

  const entries: ParsedRelationEntry[] = [];
  let segmentStart = 0;
  let i = 0;

  while (i < text.length) {
    if (text[i] === '(') {
      const closeIdx = findMatchingParen(text, i);
      if (closeIdx === -1) {
        return null;
      }

      const inner = text.slice(i + 1, closeIdx).trim();
      if (RELATION_REF_RE.test(inner)) {
        const title = text.slice(segmentStart, i).replace(/^[\s,]+/, '').trim();
        if (title.length === 0) {
          return null;
        }

        const after = text.slice(closeIdx + 1);
        const trimmedAfter = after.trimStart();
        if (trimmedAfter.length > 0 && !trimmedAfter.startsWith(',')) {
          return null;
        }

        entries.push({ title, ref: inner });
        const commaOffset = after.indexOf(',');
        if (commaOffset === -1) {
          segmentStart = text.length;
          i = text.length;
          break;
        }
        segmentStart = closeIdx + 1 + commaOffset + 1;
        i = segmentStart;
        continue;
      }

      // Skip non-relation parentheses (e.g., "API Spec (v2) (ref.md)").
      i = closeIdx + 1;
      continue;
    }
    i += 1;
  }

  if (entries.length === 0) {
    return null;
  }

  if (text.slice(segmentStart).trim().length > 0) {
    return null;
  }

  return entries;
}

function findMatchingParen(text: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < text.length; i += 1) {
    if (text[i] === '(') {
      depth += 1;
    } else if (text[i] === ')') {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }
  return -1;
}

function coerceRelationCell(
  raw: string,
  resolver: RelationResolver,
  linkStyle: 'wikilink' | 'markdown',
  fromOutputPath: string
): string[] {
  const entries = parseRelationEntries(raw);
  const items = entries ?? [{ title: stripOuterBrackets(raw), ref: raw }];
  const formatted: string[] = [];
  const seen = new Set<string>();

  for (const entry of items) {
    const resolved = resolver.resolve(entry.ref) ?? resolver.resolve(entry.title);
    const cleanTitle = stripOuterBrackets(resolved?.title ?? entry.title);
    if (cleanTitle.length === 0) {
      continue;
    }

    let output: string;
    if (linkStyle === 'wikilink') {
      if (resolved?.outputPath) {
        const targetNoExt = resolved.outputPath.replace(/\.md$/i, '');
        const stem = basenameWithoutExt(resolved.outputPath);
        output =
          stem.toLowerCase() === cleanTitle.toLowerCase()
            ? `[[${cleanTitle}]]`
            : `[[${targetNoExt}|${cleanTitle}]]`;
      } else {
        output = `[[${cleanTitle}]]`;
      }
    } else if (resolved?.outputPath) {
      const rel = computeRelativePosixPath(fromOutputPath, resolved.outputPath);
      const encodedRel = rel.split('/').map(encodePathSegment).join('/');
      const escapedLabel = cleanTitle.replace(/\]/g, '\\]');
      output = `[${escapedLabel}](${encodedRel})`;
    } else {
      output = cleanTitle;
    }

    if (!seen.has(output)) {
      seen.add(output);
      formatted.push(output);
    }
  }

  return formatted;
}

function stripOuterBrackets(value: string): string {
  let text = value.trim();
  while (text.startsWith('[[') && text.endsWith(']]')) {
    text = text.slice(2, -2).trim();
  }
  return text;
}

function basenameWithoutExt(posixPath: string): string {
  const parts = posixPath.split('/');
  const last = parts[parts.length - 1] ?? posixPath;
  return last.replace(/\.md$/i, '');
}

function encodePathSegment(segment: string): string {
  if (segment === '.' || segment === '..') {
    return segment;
  }
  return segment.replace(/ /g, '%20');
}

function computeRelativePosixPath(fromFilePath: string, toFilePath: string): string {
  const fromNorm = normalizePosixPath(fromFilePath);
  const toNorm = normalizePosixPath(toFilePath);
  const fromParts = fromNorm.split('/').filter(Boolean);
  fromParts.pop(); // Remove filename to get containing directory.
  const toParts = toNorm.split('/').filter(Boolean);

  let common = 0;
  while (
    common < fromParts.length &&
    common < toParts.length &&
    fromParts[common] === toParts[common]
  ) {
    common += 1;
  }

  const up = new Array(fromParts.length - common).fill('..');
  const down = toParts.slice(common);
  const combined = [...up, ...down];
  if (combined.length === 0) {
    return `./${toParts[toParts.length - 1] ?? ''}`;
  }
  return combined[0] === '..' ? combined.join('/') : `./${combined.join('/')}`;
}

function normalizePosixPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\/+/, '');
}

function splitMultiSelect(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    result.push(trimmed);
  }

  return result;
}

function isMultiSelectColumn(header: string, nonEmpty: string[]): boolean {
  const hasComma = nonEmpty.some((v) => v.includes(','));
  if (!hasComma) {
    return false;
  }

  if (nonEmpty.some((v) => v.includes('\n') || hasSentencePunctuation(v))) {
    return false;
  }

  const allTokens: string[] = [];
  for (const val of nonEmpty) {
    const tokens = splitMultiSelect(val);
    if (tokens.length === 0) {
      return false;
    }
    for (const token of tokens) {
      if (token.length > 40 || token.split(/\s+/).length > 4) {
        return false;
      }
      allTokens.push(token);
    }
  }

  if (MULTI_SELECT_HEADER_RE.test(header)) {
    return true;
  }

  const distinct = new Set(allTokens.map((t) => t.toLowerCase()));
  return allTokens.length > distinct.size;
}

function isSelectColumn(header: string, nonEmpty: string[]): boolean {
  const distinct = new Set(nonEmpty);
  if (distinct.size === 0 || distinct.size > 10) {
    return false;
  }

  if (
    nonEmpty.some(
      (v) => v.length > 40 || v.includes('\n') || v.includes(',') || hasSentencePunctuation(v)
    )
  ) {
    return false;
  }

  if (SELECT_HEADER_RE.test(header)) {
    return true;
  }

  return nonEmpty.length >= 2 && distinct.size < nonEmpty.length;
}

function hasSentencePunctuation(value: string): boolean {
  return /[!?]|\.\s|\b\w{4,}\.$/.test(value);
}

function sortKanbanOptions(header: string, options: string[]): string[] {
  const isPriority =
    PRIORITY_HEADER_RE.test(header) ||
    options.filter((opt) => matchRank(opt, PRIORITY_ORDER) !== null).length >=
      Math.ceil(options.length / 2);

  const table = isPriority ? PRIORITY_ORDER : WORKFLOW_ORDER;
  const fallbackRank = isPriority ? 100 : 45;

  return options
    .map((option, originalIndex) => ({
      option,
      originalIndex,
      rank: matchRank(option, table) ?? fallbackRank,
    }))
    .sort((a, b) => a.rank - b.rank || a.originalIndex - b.originalIndex)
    .map((entry) => entry.option);
}

function matchRank(
  option: string,
  table: Array<{ rank: number; terms: string[] }>
): number | null {
  const cleaned = option
    .toLowerCase()
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .replace(/\s+/g, ' ')
    .trim();

  for (const bucket of table) {
    if (bucket.terms.includes(cleaned)) {
      return bucket.rank;
    }
  }

  for (const bucket of table) {
    if (bucket.terms.some((term) => term.length >= 4 && cleaned.includes(term))) {
      return bucket.rank;
    }
  }

  return null;
}
