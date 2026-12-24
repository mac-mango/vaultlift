import { dump } from 'js-yaml';
import type { ColumnSchema, ResurrectedDatabase } from './types';

/**
 * Generates an Obsidian 1.9–1.15+ `.base` YAML definition with Table, optional
 * Kanban board, and Gallery Card views.
 */
export function generateObsidianBaseYaml(db: {
  name: string;
  folderPath: string;
  columns: ColumnSchema[];
  kanbanColumn?: string;
}): { yaml: string; viewsGenerated: Array<'table' | 'kanban' | 'cards'> } {
  const cleanFolder = db.folderPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const escapedFolder = cleanFolder.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

  const filters =
    cleanFolder.length > 0
      ? { and: [`file.inFolder("${escapedFolder}")`, 'file.ext == "md"'] }
      : 'file.ext == "md"';

  const nonTitleColumns = db.columns.filter((col) => col.type !== 'title');
  const properties: Record<string, { displayName: string }> = {};
  const summaries: Record<string, string> = {};

  for (const col of nonTitleColumns) {
    properties[col.key] = { displayName: col.rawName };
    if (col.type === 'currency' || col.type === 'number' || col.type === 'percent') {
      summaries[col.key] = 'Sum';
    } else if (col.type === 'checkbox') {
      summaries[col.key] = 'Checked';
    }
  }

  const nonTitleKeys = nonTitleColumns.map((col) => col.key);
  const viewsGenerated: Array<'table' | 'kanban' | 'cards'> = [];
  const views: Array<Record<string, unknown>> = [];

  const tableView: Record<string, unknown> = {
    type: 'table',
    name: `All ${db.name}`,
    order: ['file.name', ...nonTitleKeys],
  };
  if (Object.keys(summaries).length > 0) {
    tableView.summaries = summaries;
  }
  views.push(tableView);
  viewsGenerated.push('table');

  if (db.kanbanColumn) {
    const kanbanCol = db.columns.find(
      (col) => col.key === db.kanbanColumn || col.rawName === db.kanbanColumn
    );
    if (kanbanCol) {
      const otherKeys = nonTitleKeys.filter((key) => key !== kanbanCol.key);
      const kanbanView: Record<string, unknown> = {
        type: 'kanban',
        name: `Board by ${kanbanCol.rawName}`,
        groupBy: {
          property: `note.${kanbanCol.key}`,
          direction: 'ASC',
        },
      };
      if (kanbanCol.options && kanbanCol.options.length > 0) {
        kanbanView.groupOrder = [...kanbanCol.options];
      }
      kanbanView.order = ['file.name', ...otherKeys];
      views.push(kanbanView);
      viewsGenerated.push('kanban');
    }
  }

  views.push({
    type: 'cards',
    name: 'Gallery',
    order: ['file.name', ...nonTitleKeys.slice(0, 4)],
  });
  viewsGenerated.push('cards');

  const baseDoc: Record<string, unknown> = { filters };
  if (Object.keys(properties).length > 0) {
    baseDoc.properties = properties;
  }
  baseDoc.views = views;

  const yaml = dump(baseDoc, {
    lineWidth: -1,
    noRefs: true,
    quoteStyle: 'double',
    forceQuotes: false,
  });

  return { yaml, viewsGenerated };
}

/**
 * Generates a GitHub-flavored Markdown database index table with escaped pipes
 * and clean wikilink or relative markdown row links.
 */
export function generateMarkdownDbTable(
  db: ResurrectedDatabase,
  linkStyle: 'wikilink' | 'markdown'
): string {
  const columns: ColumnSchema[] =
    db.columns.length > 0
      ? db.columns
      : [{ rawName: 'Name', key: 'name', type: 'title', sampleValues: [] }];

  const parentDir = getParentDir(db.folderPath);
  const headerCells = columns.map((col) => escapeTableCell(col.rawName));
  const dividerCells = columns.map((col) =>
    col.type === 'number' || col.type === 'currency' || col.type === 'percent' ? '---:' : '---'
  );

  const lines: string[] = [
    `# ${db.name}`,
    '',
    `| ${headerCells.join(' | ')} |`,
    `| ${dividerCells.join(' | ')} |`,
  ];

  for (const row of db.rows) {
    const rowDir = getParentDir(
      row.matchedFilePath ?? (db.folderPath.trim().length > 0 ? `${db.folderPath}/row.md` : '')
    );
    const cells = columns.map((col) => {
      if (col.type === 'title') {
        return escapeTableCell(formatRowLink(row.title, row.matchedFilePath, linkStyle, parentDir));
      }
      return escapeTableCell(
        formatCellValue(col, row.properties[col.key], linkStyle, rowDir, parentDir)
      );
    });
    lines.push(`| ${cells.join(' | ')} |`);
  }

  return `${lines.join('\n')}\n`;
}

/**
 * Generates a structured JSON manifest describing all resurrected databases for
 * LLM/RAG ingestion.
 */
export function generateLlmDbManifest(databases: ResurrectedDatabase[]): string {
  const manifest = {
    schemaVersion: 1,
    databaseCount: databases.length,
    databases: databases.map((db) => ({
      name: db.name,
      folderPath: db.folderPath,
      sourceCsvPath: db.sourceCsvPath,
      rowCount: db.rows.length,
      kanbanColumn: db.kanbanColumn ?? null,
      columns: db.columns.map((col) => ({
        key: col.key,
        rawName: col.rawName,
        type: col.type,
        ...(col.options ? { options: col.options } : {}),
        ...(col.currencySymbol ? { currencySymbol: col.currencySymbol } : {}),
      })),
      rows: db.rows.map((row) => ({
        title: row.title,
        matchedFilePath: row.matchedFilePath ?? null,
        wasStubCreated: row.wasStubCreated,
        properties: row.properties,
      })),
    })),
  };

  return `${JSON.stringify(manifest, null, 2)}\n`;
}

function formatRowLink(
  title: string,
  matchedFilePath: string | undefined,
  linkStyle: 'wikilink' | 'markdown',
  baseDir: string
): string {
  const cleanTitle = title.trim();
  if (linkStyle === 'wikilink') {
    if (matchedFilePath) {
      const targetNoExt = matchedFilePath.replace(/\.md$/i, '');
      const stem = matchedFilePath.split('/').pop()?.replace(/\.md$/i, '') ?? cleanTitle;
      return stem.toLowerCase() === cleanTitle.toLowerCase()
        ? `[[${cleanTitle}]]`
        : `[[${targetNoExt}|${cleanTitle}]]`;
    }
    return `[[${cleanTitle}]]`;
  }

  if (matchedFilePath) {
    const rel = relativeFromDir(baseDir, matchedFilePath);
    const encoded = rel
      .split('/')
      .map((seg) => (seg === '.' || seg === '..' ? seg : seg.replace(/ /g, '%20')))
      .join('/');
    return `[${cleanTitle.replace(/\]/g, '\\]')}](${encoded})`;
  }

  return cleanTitle;
}

function formatCellValue(
  col: ColumnSchema,
  value: string | number | boolean | string[] | null | undefined,
  linkStyle: 'wikilink' | 'markdown',
  rowDir: string,
  tableDir: string
): string {
  if (value === null || value === undefined) {
    return col.type === 'checkbox' ? '—' : '';
  }

  const shouldRebaseRelation = linkStyle === 'markdown' && col.type === 'relation';

  if (Array.isArray(value)) {
    const items = shouldRebaseRelation
      ? value.map((item) => rebaseMarkdownRelationLink(item, rowDir, tableDir))
      : value;
    return items.join(', ');
  }

  if (shouldRebaseRelation && typeof value === 'string') {
    return rebaseMarkdownRelationLink(value, rowDir, tableDir);
  }

  if (col.type === 'checkbox') {
    return value ? '✓' : '—';
  }

  if (col.type === 'currency' && typeof value === 'number' && Number.isFinite(value)) {
    const symbol = col.currencySymbol ?? '$';
    const sign = value < 0 ? '-' : '';
    const formatted = Math.abs(value).toLocaleString('en-US', {
      maximumFractionDigits: 2,
    });
    return `${sign}${symbol}${formatted}`;
  }

  if (col.type === 'percent' && typeof value === 'number' && Number.isFinite(value)) {
    return `${value}%`;
  }

  if (col.type === 'number' && typeof value === 'number' && Number.isFinite(value)) {
    return value.toLocaleString('en-US', { maximumFractionDigits: 6 });
  }

  return String(value);
}

function rebaseMarkdownRelationLink(entry: string, rowDir: string, tableDir: string): string {
  const trimmed = entry.trim();
  if (!trimmed.startsWith('[')) {
    return entry;
  }

  // Find the unescaped `](` delimiter closing the markdown link label.
  let labelEnd = -1;
  for (let i = 1; i < trimmed.length - 1; i += 1) {
    if (trimmed[i] === '\\') {
      i += 1;
      continue;
    }
    if (trimmed[i] === ']' && trimmed[i + 1] === '(') {
      labelEnd = i;
      break;
    }
  }
  if (labelEnd === -1) {
    return entry;
  }

  // Walk balanced parentheses so filenames like `Spec%20(v2).md` stay intact.
  const hrefStart = labelEnd + 2;
  let depth = 1;
  let hrefEnd = -1;
  for (let i = hrefStart; i < trimmed.length; i += 1) {
    if (trimmed[i] === '(') {
      depth += 1;
    } else if (trimmed[i] === ')') {
      depth -= 1;
      if (depth === 0) {
        hrefEnd = i;
        break;
      }
    }
  }
  if (hrefEnd !== trimmed.length - 1) {
    return entry;
  }

  const label = trimmed.slice(1, labelEnd);
  const href = trimmed.slice(hrefStart, hrefEnd).trim();
  if (
    href.length === 0 ||
    href.startsWith('#') ||
    href.startsWith('/') ||
    /^(?:https?:|mailto:|data:)/i.test(href)
  ) {
    return entry;
  }

  const suffixIdx = href.search(/[?#]/);
  const pathPart = suffixIdx === -1 ? href : href.slice(0, suffixIdx);
  const suffix = suffixIdx === -1 ? '' : href.slice(suffixIdx);
  if (pathPart.length === 0) {
    return entry;
  }

  const resolved = resolveRelativePosixPath(rowDir, pathPart);
  const rebased = relativeFromDir(tableDir, resolved);
  return `[${label}](${rebased}${suffix})`;
}

function resolveRelativePosixPath(baseDir: string, relativePath: string): string {
  const stack = baseDir.replace(/\\/g, '/').split('/').filter(Boolean);
  for (const segment of relativePath.replace(/\\/g, '/').split('/')) {
    if (segment === '' || segment === '.') {
      continue;
    }
    if (segment === '..') {
      if (stack.length > 0) {
        stack.pop();
      }
      continue;
    }
    stack.push(segment);
  }
  return stack.join('/');
}

function escapeTableCell(value: string): string {
  return value.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n/g, '<br>').replace(/\|/g, '\\|');
}

function getParentDir(folderPath: string): string {
  const clean = folderPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (clean.length === 0) {
    return '';
  }
  const idx = clean.lastIndexOf('/');
  return idx === -1 ? '' : clean.slice(0, idx);
}

function relativeFromDir(baseDir: string, targetPath: string): string {
  const fromParts = baseDir.replace(/\\/g, '/').split('/').filter(Boolean);
  const toParts = targetPath.replace(/\\/g, '/').split('/').filter(Boolean);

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
    return './';
  }
  return combined[0] === '..' ? combined.join('/') : `./${combined.join('/')}`;
}
