import type { HealthIssue, MigrationOptions, RawZipEntry } from './types';

export interface MappedTarget {
  originalPath?: string;
  outputPath: string;
  title: string;
  uuid?: string;
  kind: 'markdown' | 'base' | 'manifest' | 'asset' | 'other';
}

export interface MappedAsset {
  originalPath: string;
  outputPath: string;
  filename: string;
  uuid?: string;
  renamed: boolean;
  wasUuidStripped: boolean;
}

const COMPACT_UUID_TAIL_RE =
  /^(.*?)(?:[\s\-_]+)?([0-9a-fA-F]{32})(_all)?$/;
const HYPHENATED_UUID_TAIL_RE =
  /^(.*?)(?:[\s\-_]+)?([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})(_all)?$/;
const ANY_UUID_RE =
  /([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}|[0-9a-fA-F]{32})/;
const NOTION_URL_RE = /^https?:\/\/(?:[^/]+\.)?notion\.(?:so|site)\//i;
const WINDOWS_RESERVED_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
// eslint-disable-next-line no-control-regex
const ILLEGAL_FILENAME_CHARS_RE = /[<>:"/\\|?*\x00-\x1f]/g;

const ASSET_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.avif',
  '.bmp',
  '.ico',
  '.svg',
  '.tif',
  '.tiff',
  '.pdf',
  '.mp3',
  '.wav',
  '.ogg',
  '.m4a',
  '.flac',
  '.mp4',
  '.mov',
  '.webm',
  '.mkv',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.zip',
]);

export function safeDecodeUriComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    // Decode path segments individually if only one segment is malformed.
    return value
      .split('/')
      .map((seg) => {
        try {
          return decodeURIComponent(seg);
        } catch {
          return seg;
        }
      })
      .join('/');
  }
}

export function getPosixDir(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash >= 0 ? path.slice(0, slash) : '';
}

export function getPosixBase(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash >= 0 ? path.slice(slash + 1) : path;
}

export function splitStemAndExt(filename: string): { stem: string; ext: string } {
  const dot = filename.lastIndexOf('.');
  if (dot <= 0) {
    return { stem: filename, ext: '' };
  }
  return { stem: filename.slice(0, dot), ext: filename.slice(dot) };
}

export function joinPosix(dir: string, name: string): string {
  if (!dir) return name;
  if (!name) return dir;
  return `${dir.replace(/\/+$/, '')}/${name.replace(/^\/+/, '')}`;
}

export function resolvePosixPath(baseDir: string, relativeTarget: string): string {
  const raw = relativeTarget.startsWith('/')
    ? relativeTarget.split('/')
    : [...(baseDir ? baseDir.split('/') : []), ...relativeTarget.split('/')];
  const resolved: string[] = [];
  for (const part of raw) {
    if (!part || part === '.') continue;
    if (part === '..') {
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return resolved.join('/');
}

export function shortHash4(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0').slice(0, 4);
}

export function sanitizeSegment(name: string, fallback = 'Untitled'): string {
  let cleaned = name
    .replace(ILLEGAL_FILENAME_CHARS_RE, '-')
    .replace(/\s+/g, ' ')
    .replace(/\.+$/g, '')
    .trim();

  if (!cleaned) cleaned = fallback;
  if (WINDOWS_RESERVED_RE.test(cleaned)) {
    cleaned = `${cleaned}_`;
  }
  return cleaned;
}

export function slugify(text: string, maxLen = 32): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!slug) return 'item';
  return slug.slice(0, maxLen).replace(/-+$/g, '') || 'item';
}

export function isNotionUrl(url: string): boolean {
  return NOTION_URL_RE.test(url.trim());
}

export function extractUuid(value: string): string | undefined {
  const decoded = safeDecodeUriComponent(value);
  // Prefer UUID near the end of URL/filename (Notion page IDs are trailing).
  const stripped = decoded.split(/[?#]/)[0];
  const base = getPosixBase(stripped.replace(/\/+$/, ''));
  const { stem } = splitStemAndExt(base);

  const hyphenMatch = HYPHENATED_UUID_TAIL_RE.exec(stem);
  if (hyphenMatch) return hyphenMatch[2].replace(/-/g, '').toLowerCase();

  const compactMatch = COMPACT_UUID_TAIL_RE.exec(stem);
  if (compactMatch) return compactMatch[2].toLowerCase();

  // Fallback for Notion URLs containing UUID anywhere in last segment.
  const allMatches = stripped.match(
    /(?:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}|[0-9a-fA-F]{32})/g,
  );
  if (allMatches && allMatches.length > 0) {
    return allMatches[allMatches.length - 1].replace(/-/g, '').toLowerCase();
  }
  return undefined;
}

export interface StrippedSegment {
  cleanName: string;
  uuid?: string;
  isAllCsvSuffix: boolean;
  wasUuidStripped: boolean;
}

export function stripNotionUuidFromSegment(
  rawSegment: string,
  isFile: boolean,
): StrippedSegment {
  const decoded = safeDecodeUriComponent(rawSegment);
  const { stem, ext } = isFile ? splitStemAndExt(decoded) : { stem: decoded, ext: '' };

  let workingStem = stem;
  let uuid: string | undefined;
  let isAllCsvSuffix = false;
  let wasUuidStripped = false;

  const hyphenMatch = HYPHENATED_UUID_TAIL_RE.exec(workingStem);
  if (hyphenMatch) {
    uuid = hyphenMatch[2].replace(/-/g, '').toLowerCase();
    isAllCsvSuffix = Boolean(hyphenMatch[3]);
    workingStem = hyphenMatch[1].trim();
    wasUuidStripped = true;
  } else {
    const compactMatch = COMPACT_UUID_TAIL_RE.exec(workingStem);
    if (compactMatch) {
      uuid = compactMatch[2].toLowerCase();
      isAllCsvSuffix = Boolean(compactMatch[3]);
      workingStem = compactMatch[1].trim();
      wasUuidStripped = true;
    } else if (workingStem.endsWith('_all') && ext.toLowerCase() === '.csv') {
      isAllCsvSuffix = true;
      workingStem = workingStem.slice(0, -4).trim();
    }
  }

  // Also avoid leaving trailing hyphens/underscores after stripping UUID.
  if (wasUuidStripped) {
    workingStem = workingStem.replace(/[\s\-_]+$/g, '').trim();
  }

  const safeStem = sanitizeSegment(workingStem, 'Untitled');
  const safeExt = isFile && ext ? ext.replace(ILLEGAL_FILENAME_CHARS_RE, '') : '';

  return {
    cleanName: `${safeStem}${safeExt}`,
    uuid,
    isAllCsvSuffix,
    wasUuidStripped,
  };
}

export function stripUuidsFromPath(path: string, isFile: boolean): string {
  const parts = safeDecodeUriComponent(path).split('/').filter(Boolean);
  return parts
    .map((part, idx) => stripNotionUuidFromSegment(part, isFile && idx === parts.length - 1).cleanName)
    .join('/');
}

export function isMarkdownPath(path: string): boolean {
  const ext = splitStemAndExt(getPosixBase(path)).ext.toLowerCase();
  return ext === '.md' || ext === '.markdown';
}

export function isCsvPath(path: string): boolean {
  return splitStemAndExt(getPosixBase(path)).ext.toLowerCase() === '.csv';
}

export function isAssetEntry(entry: RawZipEntry): boolean {
  if (entry.isDir) return false;
  if (entry.isBinary) return true;
  const ext = splitStemAndExt(getPosixBase(entry.path)).ext.toLowerCase();
  return ASSET_EXTENSIONS.has(ext);
}

export function stripQueryAndHash(rawTarget: string): { path: string; fragment: string } {
  const hashIdx = rawTarget.indexOf('#');
  const beforeHash = hashIdx >= 0 ? rawTarget.slice(0, hashIdx) : rawTarget;
  const fragment = hashIdx >= 0 ? rawTarget.slice(hashIdx) : '';
  const queryIdx = beforeHash.indexOf('?');
  const path = queryIdx >= 0 ? beforeHash.slice(0, queryIdx) : beforeHash;
  return { path, fragment };
}

export function normalizeLookupKey(path: string): string {
  return safeDecodeUriComponent(path).replace(/\\/g, '/').replace(/\/+/g, '/').toLowerCase();
}

export function hasAnyUuid(value: string): boolean {
  return ANY_UUID_RE.test(value);
}

export class PathMapper {
  public uuidsStripped = 0;
  public collisionsResolved = 0;
  public longPathsShortened = 0;
  public readonly issues: HealthIssue[] = [];

  private readonly maxPathLength: number;
  private readonly options: MigrationOptions;
  private readonly strippedSegmentPaths = new Set<string>();
  private readonly usedOutputPaths = new Set<string>(); // lowercased
  private readonly dirMap = new Map<string, string>(); // originalDir -> cleanDir (before maxPathLength trimming)
  private readonly usedDirsByParent = new Map<string, Set<string>>(); // lower(parentOut) -> Set(lower(name))
  private readonly mdByOriginal = new Map<string, MappedTarget>();
  private readonly mdByLowerOriginal = new Map<string, MappedTarget>();
  private readonly mdByNormalizedStripped = new Map<string, MappedTarget[]>();
  private readonly assetByOriginal = new Map<string, MappedAsset>();
  private readonly assetByLowerOriginal = new Map<string, MappedAsset>();
  private readonly assetByStrippedPath = new Map<string, MappedAsset[]>();
  private readonly otherByOriginal = new Map<string, MappedTarget>();
  private readonly byUuid = new Map<string, MappedTarget>();
  private readonly csvToBase = new Map<string, MappedTarget>();
  private readonly titleCounts = new Map<string, number>(); // lower(title) -> count
  private readonly uniqueByTitle = new Map<string, MappedTarget>(); // lower(title) -> target (only if unique)
  private readonly ambiguousTitles = new Set<string>();
  private readonly shortenedPathsSeen = new Set<string>();
  private issueSeq = 0;

  constructor(entries: RawZipEntry[], options: MigrationOptions) {
    this.options = options;
    this.maxPathLength = Math.max(40, options.maxPathLength || 180);

    const fileEntries = [...entries]
      .filter((e) => !e.isDir)
      .sort((a, b) => a.path.localeCompare(b.path));

    // Pre-register every directory in sorted order so UUID stripping & sibling folder collisions are deterministic.
    const dirs = new Set<string>();
    for (const entry of fileEntries) {
      const parts = entry.path.split('/');
      for (let i = 1; i < parts.length; i++) {
        dirs.add(parts.slice(0, i).join('/'));
      }
    }
    const sortedDirs = [...dirs].sort((a, b) => a.localeCompare(b));
    for (const origDir of sortedDirs) {
      this.mapDirectory(origDir);
    }

    // Separate assets, markdown, and other non-CSV files.
    const mdEntries: RawZipEntry[] = [];
    const assetEntries: RawZipEntry[] = [];
    const otherEntries: RawZipEntry[] = [];
    const csvEntries: RawZipEntry[] = [];

    for (const entry of fileEntries) {
      if (isMarkdownPath(entry.path)) {
        mdEntries.push(entry);
      } else if (isCsvPath(entry.path)) {
        csvEntries.push(entry);
      } else if (isAssetEntry(entry)) {
        assetEntries.push(entry);
      } else {
        otherEntries.push(entry);
      }
    }

    // Record UUID strips on CSV filenames too so counts are accurate.
    for (const csv of csvEntries) {
      const base = getPosixBase(csv.path);
      const stripped = stripNotionUuidFromSegment(base, true);
      if (stripped.wasUuidStripped) {
        this.recordUuidStrip(csv.path);
      }
    }

    // Map markdown files.
    for (const entry of mdEntries) {
      this.mapMarkdownEntry(entry);
    }

    // Map assets (consolidating into assetsFolder if enabled).
    this.mapAssets(assetEntries);

    // Map other non-CSV text files.
    for (const entry of otherEntries) {
      this.mapOtherEntry(entry);
    }
  }

  private nextIssueId(): string {
    this.issueSeq += 1;
    return `issue-${this.issueSeq}`;
  }

  private recordUuidStrip(segmentFullPath: string): void {
    if (!this.strippedSegmentPaths.has(segmentFullPath)) {
      this.strippedSegmentPaths.add(segmentFullPath);
      this.uuidsStripped += 1;
    }
  }

  private mapDirectory(origDir: string): string {
    const existing = this.dirMap.get(origDir);
    if (existing !== undefined) return existing;

    const parentOrig = getPosixDir(origDir);
    const parentClean = parentOrig ? this.mapDirectory(parentOrig) : '';
    const baseOrig = getPosixBase(origDir);
    const stripped = stripNotionUuidFromSegment(baseOrig, false);
    if (stripped.wasUuidStripped) {
      this.recordUuidStrip(origDir);
    }

    let cleanName = stripped.cleanName;
    const parentKey = parentClean.toLowerCase();
    let siblings = this.usedDirsByParent.get(parentKey);
    if (!siblings) {
      siblings = new Set<string>();
      this.usedDirsByParent.set(parentKey, siblings);
    }

    if (siblings.has(cleanName.toLowerCase())) {
      let counter = 2;
      while (siblings.has(`${cleanName} (${counter})`.toLowerCase())) {
        counter += 1;
      }
      cleanName = `${cleanName} (${counter})`;
      this.collisionsResolved += 1;
      this.issues.push({
        id: this.nextIssueId(),
        severity: 'warning',
        category: 'collision',
        filePath: joinPosix(parentClean, cleanName),
        message: `Resolved duplicate folder name to "${cleanName}"`,
        detail: origDir,
      });
    }

    siblings.add(cleanName.toLowerCase());
    const cleanFull = joinPosix(parentClean, cleanName);
    this.dirMap.set(origDir, cleanFull);
    return cleanFull;
  }

  public getDatabaseFolder(origDir: string): string {
    if (!origDir) return '';
    return this.dirMap.get(origDir) ?? this.shortenDirectoryPath(stripUuidsFromPath(origDir, false));
  }

  public reserveOutputPath(
    desiredDir: string,
    desiredFilename: string,
    originalPathForHash: string,
    collisionDetail?: string,
    emitCollisionIssue = true,
  ): { outputPath: string; collided: boolean; shortened: boolean } {
    const { stem, ext } = splitStemAndExt(desiredFilename);
    const safeStem = sanitizeSegment(stem, 'Untitled');
    const safeExt = ext.replace(ILLEGAL_FILENAME_CHARS_RE, '');

    let candidateDir = desiredDir;
    let candidateName = `${safeStem}${safeExt}`;
    let fullPath = joinPosix(candidateDir, candidateName);
    let shortened = false;

    if (fullPath.length > this.maxPathLength) {
      const shortenedRes = this.shortenPath(candidateDir, safeStem, safeExt, originalPathForHash);
      candidateDir = shortenedRes.dir;
      candidateName = shortenedRes.filename;
      fullPath = joinPosix(candidateDir, candidateName);
      shortened = true;
    }

    let collided = false;
    if (this.usedOutputPaths.has(fullPath.toLowerCase())) {
      collided = true;
      let counter = 2;
      while (true) {
        const suffix = ` (${counter})`;
        const curStem = splitStemAndExt(candidateName).stem;
        const maxStemLen = Math.max(
          4,
          this.maxPathLength - (candidateDir ? candidateDir.length + 1 : 0) - safeExt.length - suffix.length,
        );
        const trimmedStem =
          curStem.length > maxStemLen ? curStem.slice(0, maxStemLen).replace(/[\s\-_.]+$/g, '') : curStem;
        const tryName = `${trimmedStem}${suffix}${safeExt}`;
        const tryPath = joinPosix(candidateDir, tryName);
        if (!this.usedOutputPaths.has(tryPath.toLowerCase())) {
          fullPath = tryPath;
          candidateName = tryName;
          break;
        }
        counter += 1;
      }

      if (emitCollisionIssue) {
        this.collisionsResolved += 1;
        this.issues.push({
          id: this.nextIssueId(),
          severity: 'warning',
          category: 'collision',
          filePath: fullPath,
          message: `Resolved duplicate filename to "${candidateName}"`,
          detail: collisionDetail ?? originalPathForHash,
        });
      }
    }

    if (shortened && !this.shortenedPathsSeen.has(fullPath)) {
      this.shortenedPathsSeen.add(fullPath);
      this.longPathsShortened += 1;
      this.issues.push({
        id: this.nextIssueId(),
        severity: 'warning',
        category: 'long_path',
        filePath: fullPath,
        message: `Shortened path from ${joinPosix(desiredDir, desiredFilename).length} to ${fullPath.length} chars (limit ${this.maxPathLength})`,
        detail: originalPathForHash,
      });
    }

    this.usedOutputPaths.add(fullPath.toLowerCase());
    return { outputPath: fullPath, collided, shortened };
  }

  private shortenDirectoryPath(dir: string): string {
    if (!dir) return '';
    const maxDirBudget = Math.max(24, this.maxPathLength - 40);
    if (dir.length <= maxDirBudget) return dir;

    const parts = dir.split('/');
    // Shorten segments longer than 20 chars deterministically, preserving hierarchy.
    const shortenedParts = parts.map((seg, idx) => {
      if (seg.length <= 20) return seg;
      const hash = shortHash4(`${dir}::seg${idx}::${seg}`);
      return `${seg.slice(0, 14).replace(/[\s\-_.]+$/g, '')}-${hash}`;
    });
    let joined = shortenedParts.join('/');
    if (joined.length <= maxDirBudget) return joined;

    // Further trim longest segments down to 8 + hash.
    const tightParts = shortenedParts.map((seg, idx) => {
      if (seg.length <= 12) return seg;
      const hash = shortHash4(`${dir}::tight${idx}::${seg}`);
      return `${seg.slice(0, 7).replace(/[\s\-_.]+$/g, '')}-${hash}`;
    });
    joined = tightParts.join('/');
    if (joined.length <= maxDirBudget) return joined;

    // Final safety: keep trailing hash folder under budget.
    const hash = shortHash4(dir);
    return joined.slice(0, Math.max(8, maxDirBudget - 5)).replace(/[/\s\-_.]+$/g, '') + `-${hash}`;
  }

  private shortenPath(
    dir: string,
    stem: string,
    ext: string,
    originalPathForHash: string,
  ): { dir: string; filename: string } {
    const hash = shortHash4(originalPathForHash);
    let targetDir = dir;

    if (joinPosix(targetDir, `${stem}${ext}`).length > this.maxPathLength) {
      targetDir = this.shortenDirectoryPath(targetDir);
    }

    const dirPrefixLen = targetDir ? targetDir.length + 1 : 0;
    const available = this.maxPathLength - dirPrefixLen;
    const suffix = `-${hash}${ext}`;

    if (`${stem}${ext}`.length <= available) {
      return { dir: targetDir, filename: `${stem}${ext}` };
    }

    const stemBudget = Math.max(4, available - suffix.length);
    const trimmedStem = stem.slice(0, stemBudget).replace(/[\s\-_.]+$/g, '') || 'file';
    let filename = `${trimmedStem}${suffix}`;

    // If directory alone consumed almost the entire budget, shrink dir more aggressively.
    if (joinPosix(targetDir, filename).length > this.maxPathLength) {
      const hardDirBudget = Math.max(0, this.maxPathLength - filename.length - 1);
      if (hardDirBudget < 6) {
        targetDir = '';
      } else {
        targetDir = `${shortHash4(dir)}`;
      }
      const retryBudget = Math.max(4, this.maxPathLength - (targetDir ? targetDir.length + 1 : 0) - suffix.length);
      const retryStem = stem.slice(0, retryBudget).replace(/[\s\-_.]+$/g, '') || 'file';
      filename = `${retryStem}${suffix}`;
    }

    return { dir: targetDir, filename };
  }

  private indexTitle(target: MappedTarget): void {
    const key = target.title.toLowerCase();
    const prev = this.titleCounts.get(key) ?? 0;
    this.titleCounts.set(key, prev + 1);
    if (prev === 0) {
      this.uniqueByTitle.set(key, target);
    } else {
      this.uniqueByTitle.delete(key);
      this.ambiguousTitles.add(key);
    }
  }

  private mapMarkdownEntry(entry: RawZipEntry): void {
    const origDir = getPosixDir(entry.path);
    const origBase = getPosixBase(entry.path);
    const cleanDir = origDir ? this.mapDirectory(origDir) : '';
    const stripped = stripNotionUuidFromSegment(origBase, true);
    if (stripped.wasUuidStripped) {
      this.recordUuidStrip(entry.path);
    }

    // Ensure consistent .md extension.
    const { stem } = splitStemAndExt(stripped.cleanName);
    const desiredName = `${stem}.md`;
    const reserved = this.reserveOutputPath(cleanDir, desiredName, entry.path);
    const finalTitle = splitStemAndExt(getPosixBase(reserved.outputPath)).stem;

    const target: MappedTarget = {
      originalPath: entry.path,
      outputPath: reserved.outputPath,
      title: finalTitle,
      uuid: stripped.uuid,
      kind: 'markdown',
    };

    this.mdByOriginal.set(entry.path, target);
    this.mdByLowerOriginal.set(normalizeLookupKey(entry.path), target);

    const strippedLookup = normalizeLookupKey(stripUuidsFromPath(entry.path, true));
    const bucket = this.mdByNormalizedStripped.get(strippedLookup) ?? [];
    bucket.push(target);
    this.mdByNormalizedStripped.set(strippedLookup, bucket);

    if (stripped.uuid && !this.byUuid.has(stripped.uuid)) {
      this.byUuid.set(stripped.uuid, target);
    }
    this.indexTitle(target);
  }

  private mapAssets(assetEntries: RawZipEntry[]): void {
    const assetsFolder = this.options.assetsFolder.replace(/^\/+|\/+$/g, '') || 'assets';

    // Precompute clean base filenames so we know which basenames collide across distinct assets.
    const prepared = assetEntries.map((entry) => {
      const origDir = getPosixDir(entry.path);
      const origBase = getPosixBase(entry.path);
      const stripped = stripNotionUuidFromSegment(origBase, true);
      if (stripped.wasUuidStripped) {
        this.recordUuidStrip(entry.path);
      }
      const { stem, ext } = splitStemAndExt(stripped.cleanName);
      const parentClean = origDir ? this.mapDirectory(origDir) : '';
      const parentBase = getPosixBase(parentClean);
      return {
        entry,
        parentClean,
        parentBase,
        cleanName: `${stem}${ext}`,
        stem,
        ext,
        uuid: stripped.uuid,
        wasUuidStripped: stripped.wasUuidStripped,
      };
    });

    const nameCounts = new Map<string, number>();
    if (this.options.consolidateAssets) {
      for (const item of prepared) {
        const key = item.cleanName.toLowerCase();
        nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
      }
    }

    for (const item of prepared) {
      let desiredDir = this.options.consolidateAssets ? assetsFolder : item.parentClean;
      let desiredFilename = item.cleanName;
      let renamed = false;

      if (this.options.consolidateAssets && (nameCounts.get(item.cleanName.toLowerCase()) ?? 0) > 1) {
        const parentSlug = item.parentBase ? slugify(item.parentBase, 30) : 'root';
        const stemSlug = slugify(item.stem, 32);
        desiredFilename = `${parentSlug}-${stemSlug}${item.ext.toLowerCase()}`;
        renamed = true;
      }

      const reserved = this.reserveOutputPath(
        desiredDir,
        desiredFilename,
        item.entry.path,
        item.entry.path,
        !renamed,
      );
      if (reserved.collided && renamed) {
        // Rare case where parent folder slugs also matched; note collision too.
        this.collisionsResolved += 1;
        this.issues.push({
          id: this.nextIssueId(),
          severity: 'warning',
          category: 'collision',
          filePath: reserved.outputPath,
          message: `Disambiguated asset to "${getPosixBase(reserved.outputPath)}"`,
          detail: item.entry.path,
        });
      }

      if (renamed) {
        this.issues.push({
          id: this.nextIssueId(),
          severity: 'info',
          category: 'asset_renamed',
          filePath: reserved.outputPath,
          message: `Renamed colliding asset "${item.cleanName}" to "${getPosixBase(reserved.outputPath)}"`,
          detail: item.entry.path,
        });
      }

      const mapped: MappedAsset = {
        originalPath: item.entry.path,
        outputPath: reserved.outputPath,
        filename: getPosixBase(reserved.outputPath),
        uuid: item.uuid,
        renamed,
        wasUuidStripped: item.wasUuidStripped,
      };

      this.assetByOriginal.set(item.entry.path, mapped);
      this.assetByLowerOriginal.set(normalizeLookupKey(item.entry.path), mapped);

      const strippedKey = normalizeLookupKey(stripUuidsFromPath(item.entry.path, true));
      const bucket = this.assetByStrippedPath.get(strippedKey) ?? [];
      bucket.push(mapped);
      this.assetByStrippedPath.set(strippedKey, bucket);

      if (item.uuid && !this.byUuid.has(item.uuid)) {
        this.byUuid.set(item.uuid, {
          originalPath: item.entry.path,
          outputPath: mapped.outputPath,
          title: mapped.filename,
          uuid: item.uuid,
          kind: 'asset',
        });
      }
    }
  }

  private mapOtherEntry(entry: RawZipEntry): void {
    const origDir = getPosixDir(entry.path);
    const origBase = getPosixBase(entry.path);
    const cleanDir = origDir ? this.mapDirectory(origDir) : '';
    const stripped = stripNotionUuidFromSegment(origBase, true);
    if (stripped.wasUuidStripped) {
      this.recordUuidStrip(entry.path);
    }

    const reserved = this.reserveOutputPath(cleanDir, stripped.cleanName, entry.path);
    const mapped: MappedTarget = {
      originalPath: entry.path,
      outputPath: reserved.outputPath,
      title: getPosixBase(reserved.outputPath),
      uuid: stripped.uuid,
      kind: 'other',
    };
    this.otherByOriginal.set(entry.path, mapped);
    if (stripped.uuid && !this.byUuid.has(stripped.uuid)) {
      this.byUuid.set(stripped.uuid, mapped);
    }
  }

  public registerGeneratedFile(
    outputPath: string,
    title: string,
    kind: MappedTarget['kind'],
    uuid?: string,
  ): MappedTarget {
    const target: MappedTarget = {
      outputPath,
      title,
      uuid,
      kind,
    };
    if (uuid && !this.byUuid.has(uuid)) {
      this.byUuid.set(uuid, target);
    }
    this.indexTitle(target);
    return target;
  }

  public registerDatabaseBase(
    csvOriginalPath: string,
    baseOutputPath: string,
    dbName: string,
    dbUuid?: string,
    kind: MappedTarget['kind'] = 'base',
  ): MappedTarget {
    const target: MappedTarget = {
      originalPath: csvOriginalPath,
      outputPath: baseOutputPath,
      title: dbName,
      uuid: dbUuid,
      kind,
    };
    this.csvToBase.set(normalizeLookupKey(csvOriginalPath), target);
    if (dbUuid && !this.byUuid.has(dbUuid)) {
      this.byUuid.set(dbUuid, target);
    }
    return target;
  }

  public getMarkdownEntry(originalPath: string): MappedTarget | null {
    return this.mdByOriginal.get(originalPath) ?? null;
  }

  public getAllMarkdownEntries(): MappedTarget[] {
    return [...this.mdByOriginal.values()];
  }

  public getAssetEntry(originalPath: string): MappedAsset | null {
    return this.assetByOriginal.get(originalPath) ?? null;
  }

  public getOtherEntry(originalPath: string): MappedTarget | null {
    return this.otherByOriginal.get(originalPath) ?? null;
  }

  public hasDuplicateTitle(title: string): boolean {
    return this.ambiguousTitles.has(title.toLowerCase());
  }

  public findUniqueByTitle(rawTitle: string): MappedTarget | null {
    return this.uniqueByTitle.get(rawTitle.trim().toLowerCase()) ?? null;
  }

  public resolveTarget(rawTarget: string, fromOriginalPath: string): MappedTarget | null {
    const trimmed = rawTarget.trim();
    if (!trimmed) return null;

    if (isNotionUrl(trimmed)) {
      const uuid = extractUuid(trimmed);
      if (uuid) {
        const hit = this.byUuid.get(uuid);
        if (hit) return hit;
      }
      return null;
    }

    const { path: rawPath } = stripQueryAndHash(trimmed);
    const decoded = safeDecodeUriComponent(rawPath).replace(/\\/g, '/');
    if (!decoded) return null;

    const fromDir = getPosixDir(fromOriginalPath);
    const candidateRel = resolvePosixPath(fromDir, decoded);
    const candidateKey = normalizeLookupKey(candidateRel);
    const directKey = normalizeLookupKey(decoded);

    // 1. Direct or relative match against Markdown files.
    const mdHit =
      this.mdByLowerOriginal.get(candidateKey) ??
      this.mdByLowerOriginal.get(directKey);
    if (mdHit) return mdHit;

    // 2. Match against resurrected CSV databases (.base / table / manifest).
    const csvHit =
      this.csvToBase.get(candidateKey) ??
      this.csvToBase.get(directKey);
    if (csvHit) return csvHit;

    // 3. Match by extracted UUID in filename/path.
    const uuid = extractUuid(decoded);
    if (uuid) {
      const uuidHit = this.byUuid.get(uuid);
      if (uuidHit) return uuidHit;
    }

    // 4. Match against assets (e.g. [Spec](Spec.pdf)).
    const assetHit = this.resolveAsset(rawTarget, fromOriginalPath);
    if (assetHit) {
      return {
        originalPath: assetHit.originalPath,
        outputPath: assetHit.outputPath,
        title: assetHit.filename,
        uuid: assetHit.uuid,
        kind: 'asset',
      };
    }

    // 5. Match by UUID-stripped relative path (when unique).
    const strippedCandidate = normalizeLookupKey(stripUuidsFromPath(candidateRel, true));
    const strippedBucket = this.mdByNormalizedStripped.get(strippedCandidate);
    if (strippedBucket && strippedBucket.length === 1) {
      return strippedBucket[0];
    }

    // 6. Match if link points directly to a clean basename or unique title without extension.
    const ext = splitStemAndExt(getPosixBase(decoded)).ext.toLowerCase();
    if (!ext || ext === '.md' || ext === '.markdown') {
      const stem = ext ? splitStemAndExt(getPosixBase(decoded)).stem : getPosixBase(decoded);
      const strippedStem = stripNotionUuidFromSegment(stem, false).cleanName;
      const byTitle = this.uniqueByTitle.get(strippedStem.toLowerCase());
      if (byTitle && byTitle.kind === 'markdown') {
        // Avoid accidental matches if the link contains a different explicit UUID.
        if (!uuid || uuid === byTitle.uuid) {
          return byTitle;
        }
      }
    }

    // 7. Normalized suffix match against original markdown paths (only if unambiguous).
    const suffixMatches: MappedTarget[] = [];
    for (const [key, target] of this.mdByLowerOriginal) {
      if (key.endsWith(`/${directKey}`) || key === directKey) {
        suffixMatches.push(target);
      }
    }
    if (suffixMatches.length === 1) {
      return suffixMatches[0];
    }

    return null;
  }

  public resolveAsset(rawTarget: string, fromOriginalPath: string): MappedAsset | null {
    const trimmed = rawTarget.trim();
    if (!trimmed) return null;

    const { path: rawPath } = stripQueryAndHash(trimmed);
    const decoded = safeDecodeUriComponent(rawPath).replace(/\\/g, '/');
    if (!decoded) return null;

    const fromDir = getPosixDir(fromOriginalPath);
    const candidateRel = resolvePosixPath(fromDir, decoded);
    const candidateKey = normalizeLookupKey(candidateRel);
    const directKey = normalizeLookupKey(decoded);

    const exact =
      this.assetByLowerOriginal.get(candidateKey) ??
      this.assetByLowerOriginal.get(directKey);
    if (exact) return exact;

    const strippedCandidate = normalizeLookupKey(stripUuidsFromPath(candidateRel, true));
    const strippedBucket = this.assetByStrippedPath.get(strippedCandidate);
    if (strippedBucket && strippedBucket.length === 1) {
      return strippedBucket[0];
    }

    // Suffix match if unambiguous.
    const suffixMatches: MappedAsset[] = [];
    for (const [key, asset] of this.assetByLowerOriginal) {
      if (key.endsWith(`/${directKey}`) || key === directKey) {
        suffixMatches.push(asset);
      }
    }
    if (suffixMatches.length === 1) {
      return suffixMatches[0];
    }

    // Last fallback: match UUID if present.
    const uuid = extractUuid(decoded);
    if (uuid) {
      const hit = this.byUuid.get(uuid);
      if (hit && hit.kind === 'asset' && hit.originalPath) {
        return this.assetByOriginal.get(hit.originalPath) ?? null;
      }
    }

    return null;
  }

  public resolveBaseForCsvLink(rawTarget: string, fromOriginalPath: string): MappedTarget | null {
    const { path: rawPath } = stripQueryAndHash(rawTarget.trim());
    const decoded = safeDecodeUriComponent(rawPath).replace(/\\/g, '/');
    if (!decoded) return null;
    const fromDir = getPosixDir(fromOriginalPath);
    const candidateKey = normalizeLookupKey(resolvePosixPath(fromDir, decoded));
    const directKey = normalizeLookupKey(decoded);
    return this.csvToBase.get(candidateKey) ?? this.csvToBase.get(directKey) ?? null;
  }
}
