import type { MigrationPreset, ProcessedFile, ResurrectedDatabase, ColumnSchema } from '../engine/types';

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx += 1;
  }
  return unitIdx === 0 ? `${Math.round(value)} B` : `${value.toFixed(value >= 10 ? 1 : 2)} ${units[unitIdx]}`;
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '0 ms';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function getBaseName(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/').replace(/\/+$/, '');
  const idx = normalized.lastIndexOf('/');
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

export function getStem(filePath: string): string {
  const base = getBaseName(filePath);
  const dotIdx = base.lastIndexOf('.');
  return dotIdx > 0 ? base.slice(0, dotIdx) : base;
}

export function getParentPath(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/').replace(/\/+$/, '');
  const idx = normalized.lastIndexOf('/');
  return idx >= 0 ? normalized.slice(0, idx) : '';
}

export function getExtension(filePath: string): string {
  const base = getBaseName(filePath);
  const dotIdx = base.lastIndexOf('.');
  return dotIdx >= 0 ? base.slice(dotIdx).toLowerCase() : '';
}

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.bmp', '.avif']);

export function isImageFile(file: ProcessedFile): boolean {
  return IMAGE_EXTENSIONS.has(getExtension(file.outputPath));
}

export function getMimeType(filePath: string): string {
  switch (getExtension(filePath)) {
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    case '.svg':
      return 'image/svg+xml';
    case '.bmp':
      return 'image/bmp';
    case '.avif':
      return 'image/avif';
    case '.pdf':
      return 'application/pdf';
    default:
      return 'application/octet-stream';
  }
}

export function sanitizeDownloadName(sourceName: string): string {
  const withoutExt = sourceName.replace(/\.zip$/i, '').trim();
  const cleaned = withoutExt
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'notion-export';
}

export const PRESET_META: Record<
  MigrationPreset,
  { shortLabel: string; title: string; badge: string; description: string }
> = {
  obsidian: {
    shortLabel: 'Obsidian',
    title: 'Obsidian Vault + Bases',
    badge: 'Recommended',
    description:
      'Strips UUIDs, injects YAML Properties, repairs [[wikilinks]], converts callouts & toggles, consolidates assets, and resurrects CSVs into native .base Table, Kanban, and Gallery views.',
  },
  markdown: {
    shortLabel: 'Markdown',
    title: 'Clean Git Markdown',
    badge: 'Portable',
    description:
      'Uses standard relative Markdown links, keeps clean <details> toggles, consolidates assets into a single folder, and emits GFM table summaries ready for GitHub, MkDocs, or static sites.',
  },
  llm: {
    shortLabel: 'LLM Folder',
    title: 'AI / LLM Knowledge Folder',
    badge: 'RAG Ready',
    description:
      'Produces crisp, deduplicated Markdown with relative links, YAML metadata, a structured databases.json manifest, and an _index.md map optimized for Claude Projects, NotebookLM, or RAG.',
  },
};

export function resolveNoteByTarget(
  rawTarget: string,
  fromPath: string,
  files: ProcessedFile[]
): ProcessedFile | null {
  const cleaned = rawTarget
    .split('#')[0]
    .split('|')[0]
    .trim();
  if (!cleaned) return null;

  let decoded = cleaned;
  try {
    decoded = decodeURIComponent(cleaned);
  } catch {
    decoded = cleaned;
  }

  const normalized = decoded.replace(/\\/g, '/').replace(/^\.\//, '');
  const lower = normalized.toLowerCase();
  const lowerWithMd = lower.endsWith('.md') || lower.endsWith('.base') ? lower : `${lower}.md`;

  // Resolve relative path from the current file's folder.
  const baseDir = getParentPath(fromPath);
  const resolvedRel = baseDir ? normalizePosixPath(`${baseDir}/${normalized}`) : normalizePosixPath(normalized);
  const resolvedRelLower = resolvedRel.toLowerCase();

  // 1. Exact path matches
  for (const file of files) {
    const outLower = file.outputPath.toLowerCase();
    if (outLower === lower || outLower === lowerWithMd || outLower === resolvedRelLower) {
      return file;
    }
    if (!outLower.endsWith('.md') && `${resolvedRelLower}.md` === outLower) {
      return file;
    }
  }

  // 2. Suffix path match
  for (const file of files) {
    const outLower = file.outputPath.toLowerCase();
    if (outLower.endsWith(`/${lower}`) || outLower.endsWith(`/${lowerWithMd}`)) {
      return file;
    }
  }

  // 3. Stem / basename match (prefer markdown/base over assets unless extension matches)
  const targetBase = getBaseName(lower);
  const targetStem = getStem(lower);
  const exactBase = files.find((file) => getBaseName(file.outputPath).toLowerCase() === targetBase);
  if (exactBase) return exactBase;

  const exactStem = files.find(
    (file) =>
      (file.kind === 'markdown' || file.kind === 'base') &&
      getStem(file.outputPath).toLowerCase() === targetStem
  );
  return exactStem ?? null;
}

export function normalizePosixPath(path: string): string {
  const parts = path.replace(/\\/g, '/').split('/');
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (stack.length > 0) stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.join('/');
}

export function formatCellValue(
  value: string | number | boolean | string[] | null | undefined,
  column: ColumnSchema
): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return value.join(', ');
  if (typeof value === 'number') {
    if (column.type === 'currency') {
      const symbol = column.currencySymbol ?? '$';
      const formatted = value.toLocaleString('en-US', {
        maximumFractionDigits: Number.isInteger(value) ? 0 : 2,
      });
      return `${symbol}${formatted}`;
    }
    if (column.type === 'percent') {
      return `${value}%`;
    }
    return value.toLocaleString('en-US');
  }
  return String(value);
}

export function stripWikiMarkup(raw: string): string {
  const wikiMatch = raw.match(/^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/);
  if (wikiMatch) {
    return (wikiMatch[2] ?? getBaseName(wikiMatch[1].split('#')[0])).trim();
  }
  const mdMatch = raw.match(/^\[([^\]]+)\]\([^)]+\)$/);
  if (mdMatch) {
    return mdMatch[1].trim();
  }
  return raw;
}

export function summarizeDatabaseTotals(db: ResurrectedDatabase): string[] {
  const parts: string[] = [];
  for (const col of db.columns) {
    if (col.type === 'currency') {
      let sum = 0;
      let count = 0;
      for (const row of db.rows) {
        const val = row.properties[col.key];
        if (typeof val === 'number') {
          sum += val;
          count += 1;
        }
      }
      if (count > 0) {
        const symbol = col.currencySymbol ?? '$';
        parts.push(`${col.rawName}: ${symbol}${sum.toLocaleString('en-US')}`);
      }
    } else if (col.type === 'checkbox') {
      let checked = 0;
      for (const row of db.rows) {
        if (row.properties[col.key] === true) checked += 1;
      }
      parts.push(`${col.rawName}: ${checked}/${db.rows.length}`);
    }
  }
  return parts;
}
