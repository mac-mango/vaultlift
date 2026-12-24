import JSZip from 'jszip';
import type { RawZipEntry } from './types';

export interface LoadedZip {
  entries: RawZipEntry[];
  nestedZipsUnpacked: number;
}

const MAX_NESTED_DEPTH = 5;

const TEXT_EXTENSIONS = new Set([
  '.md',
  '.markdown',
  '.txt',
  '.csv',
  '.tsv',
  '.json',
  '.yaml',
  '.yml',
  '.html',
  '.htm',
  '.svg',
  '.xml',
]);

const NOISE_FILENAMES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini']);
const EXPORT_WRAPPER_RE = /^Export(?:Block)?-/i;

const utf8Decoder = new TextDecoder('utf-8');

export function normalizeZipPath(rawPath: string): string {
  let normalized = rawPath.replace(/\\/g, '/').replace(/\/+/g, '/');
  while (normalized.startsWith('./')) {
    normalized = normalized.slice(2);
  }
  while (normalized.startsWith('/')) {
    normalized = normalized.slice(1);
  }
  if (normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1);
  }
  return normalized;
}

function getExtension(path: string): string {
  const slash = path.lastIndexOf('/');
  const base = slash >= 0 ? path.slice(slash + 1) : path;
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return '';
  return base.slice(dot).toLowerCase();
}

function getParentDir(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash >= 0 ? path.slice(0, slash) : '';
}

function isNoisePath(normalizedPath: string): boolean {
  if (!normalizedPath || normalizedPath === '.') return true;
  const segments = normalizedPath.split('/');
  for (const segment of segments) {
    const lower = segment.toLowerCase();
    if (lower === '__macosx') return true;
    if (NOISE_FILENAMES.has(lower)) return true;
    if (segment.startsWith('._')) return true;
  }
  return false;
}

function isTextExtension(path: string): boolean {
  return TEXT_EXTENSIONS.has(getExtension(path));
}

function joinPosix(dir: string, rel: string): string {
  if (!dir) return normalizeZipPath(rel);
  if (!rel) return normalizeZipPath(dir);
  return normalizeZipPath(`${dir}/${rel}`);
}

/**
 * Strips a redundant single top-level wrapper folder when it looks like a
 * Notion export container (e.g. `Export-7f8e9d0c-.../`).
 * Avoids stripping real Notion database folders like `Projects <uuid>/`.
 */
function detectRedundantWrapper(paths: string[]): string | null {
  if (paths.length === 0) return null;
  const firstSlash = paths[0].indexOf('/');
  if (firstSlash <= 0) return null;
  const candidate = paths[0].slice(0, firstSlash);
  if (!EXPORT_WRAPPER_RE.test(candidate)) return null;
  const prefix = `${candidate}/`;
  for (const path of paths) {
    if (!path.startsWith(prefix)) return null;
  }
  return prefix;
}

function stripWrapper(paths: Array<{ relPath: string; entry: JSZip.JSZipObject }>): void {
  const wrapper = detectRedundantWrapper(paths.map((item) => item.relPath));
  if (!wrapper) return;
  for (const item of paths) {
    item.relPath = item.relPath.slice(wrapper.length);
  }
}

async function unpackArchive(
  bytes: Uint8Array,
  baseDir: string,
  depth: number,
  outEntries: RawZipEntry[],
  counter: { nestedZipsUnpacked: number },
): Promise<boolean> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    return false;
  }

  const rawItems: Array<{ relPath: string; entry: JSZip.JSZipObject }> = [];
  zip.forEach((rawPath, entry) => {
    if (entry.dir) return;
    const normalized = normalizeZipPath(rawPath);
    if (isNoisePath(normalized)) return;
    rawItems.push({ relPath: normalized, entry });
  });

  stripWrapper(rawItems);

  // Process deterministically by path.
  rawItems.sort((a, b) => a.relPath.localeCompare(b.relPath));

  for (const item of rawItems) {
    if (!item.relPath) continue;
    const combinedPath = joinPosix(baseDir, item.relPath);
    if (isNoisePath(combinedPath)) continue;

    const ext = getExtension(combinedPath);
    if (ext === '.zip' && depth < MAX_NESTED_DEPTH) {
      const nestedBytes = await item.entry.async('uint8array');
      const nestedBaseDir = getParentDir(combinedPath);
      const nestedCountBefore = counter.nestedZipsUnpacked;
      const unpacked = await unpackArchive(
        nestedBytes,
        nestedBaseDir,
        depth + 1,
        outEntries,
        counter,
      );
      if (unpacked) {
        counter.nestedZipsUnpacked = Math.max(counter.nestedZipsUnpacked, nestedCountBefore) + 1;
        continue;
      }
      // Fall through if the nested .zip is corrupted/unreadable.
      outEntries.push({
        path: combinedPath,
        isDir: false,
        isBinary: true,
        bytes: nestedBytes,
        size: nestedBytes.byteLength,
      });
      continue;
    }

    const rawBytes = await item.entry.async('uint8array');
    if (isTextExtension(combinedPath)) {
      const text = utf8Decoder.decode(rawBytes);
      outEntries.push({
        path: combinedPath,
        isDir: false,
        isBinary: false,
        text,
        // Retain bytes for SVGs so asset packaging has direct binary access too.
        bytes: ext === '.svg' ? rawBytes : undefined,
        size: rawBytes.byteLength,
      });
    } else {
      outEntries.push({
        path: combinedPath,
        isDir: false,
        isBinary: true,
        bytes: rawBytes,
        size: rawBytes.byteLength,
      });
    }
  }

  return true;
}

export async function loadNotionZip(zipBytes: Uint8Array): Promise<LoadedZip> {
  const entries: RawZipEntry[] = [];
  const counter = { nestedZipsUnpacked: 0 };

  const ok = await unpackArchive(zipBytes, '', 0, entries, counter);
  if (!ok) {
    throw new Error('Could not read ZIP archive. Make sure the file is a valid Notion export .zip.');
  }

  entries.sort((a, b) => a.path.localeCompare(b.path));
  return {
    entries,
    nestedZipsUnpacked: counter.nestedZipsUnpacked,
  };
}
