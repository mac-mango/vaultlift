import type { HealthIssue, MigrationOptions } from './types';
import {
  getPosixBase,
  getPosixDir,
  isNotionUrl,
  PathMapper,
  splitStemAndExt,
  stripQueryAndHash,
  type MappedTarget,
} from './uuidMapper';

export interface CleanMarkdownStats {
  linksRepaired: number;
  brokenLinksFound: number;
  calloutsConverted: number;
  togglesConverted: number;
  linkedBasePaths: string[];
}

export interface CleanMarkdownResult {
  content: string;
  stats: CleanMarkdownStats;
  issues: HealthIssue[];
}

export interface NoteForDedup {
  id: string;
  outputPath: string;
  title: string;
  body: string;
}

export interface SyncedBlockDedupResult {
  bodies: Map<string, string>;
  touchedNoteIds: Map<string, { anchored: number; deduped: number }>;
  syncedBlocksDeduped: number;
  issues: HealthIssue[];
}

const EXTERNAL_SCHEME_RE = /^(?:https?|mailto|tel|data|blob|javascript|ftp|obsidian):/i;
const GENERIC_IMAGE_ALTS = new Set(['image', 'untitled', 'img', 'screenshot', 'picture']);

const EMOJI_CALLOUT_TYPES: Array<{ icons: string[]; type: string }> = [
  { icons: ['⚠️', '⚠', '🚧'], type: 'warning' },
  { icons: ['🚨', '❌', '🛑', '🔥'], type: 'danger' },
  { icons: ['💡', '✨', '🎯'], type: 'tip' },
  { icons: ['ℹ️', 'ℹ', '📌', '📎'], type: 'info' },
  { icons: ['✅', '🎉'], type: 'success' },
  { icons: ['❓', '🤔'], type: 'question' },
  { icons: ['‼️', '❗'], type: 'important' },
];

export function computeRelativePosixPath(fromFile: string, toFile: string): string {
  const fromDir = getPosixDir(fromFile);
  const fromParts = fromDir ? fromDir.split('/').filter(Boolean) : [];
  const toParts = toFile.split('/').filter(Boolean);

  let common = 0;
  while (
    common < fromParts.length &&
    common < toParts.length &&
    fromParts[common] === toParts[common]
  ) {
    common += 1;
  }

  const upMoves = new Array(fromParts.length - common).fill('..');
  const downMoves = toParts.slice(common);
  const combined = [...upMoves, ...downMoves].join('/');
  return combined || getPosixBase(toFile);
}

function encodeMarkdownLinkPath(relPath: string): string {
  return relPath
    .replace(/ /g, '%20')
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29');
}

function splitTargetAndOptionalTitle(rawInsideParens: string): { target: string; titleSuffix: string } {
  const trimmed = rawInsideParens.trim();
  if (trimmed.startsWith('<')) {
    const close = trimmed.indexOf('>');
    if (close > 0) {
      return {
        target: trimmed.slice(1, close).trim(),
        titleSuffix: trimmed.slice(close + 1),
      };
    }
  }
  const titleMatch = /^(\S+)(\s+["'][\s\S]*["'])$/.exec(trimmed);
  if (titleMatch) {
    return { target: titleMatch[1], titleSuffix: titleMatch[2] };
  }
  return { target: trimmed, titleSuffix: '' };
}

function formatWikilinkTarget(resolved: MappedTarget, mapper: PathMapper): string {
  if (resolved.kind === 'base') {
    return resolved.outputPath.includes('/') && mapper.hasDuplicateTitle(resolved.title)
      ? resolved.outputPath
      : getPosixBase(resolved.outputPath);
  }
  if (resolved.kind === 'asset' || resolved.kind === 'other' || resolved.kind === 'manifest') {
    return getPosixBase(resolved.outputPath);
  }
  if (mapper.hasDuplicateTitle(resolved.title)) {
    return resolved.outputPath.replace(/\.md$/i, '');
  }
  return resolved.title;
}

function isMeaningfulAlt(alt: string, filename: string): boolean {
  const trimmed = alt.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (GENERIC_IMAGE_ALTS.has(lower)) return false;
  const { stem } = splitStemAndExt(filename);
  if (lower === filename.toLowerCase() || lower === stem.toLowerCase()) return false;
  return true;
}

function detectCalloutType(rawInner: string): { type: string; body: string } {
  const trimmed = rawInner.replace(/^\r?\n+/, '').replace(/\r?\n+$/, '');
  const leadingTrimmed = trimmed.trimStart();

  for (const entry of EMOJI_CALLOUT_TYPES) {
    for (const icon of entry.icons) {
      if (leadingTrimmed.startsWith(icon)) {
        let rest = leadingTrimmed.slice(icon.length);
        // Strip optional variation selector / whitespace right after icon.
        rest = rest.replace(/^[\uFE0F\uFE0E\u200D\s]+/, '');
        return { type: entry.type, body: rest };
      }
    }
  }

  return { type: 'note', body: leadingTrimmed };
}

function toBlockquoteLines(text: string): string[] {
  if (!text.trim()) return [];
  return text.split(/\r?\n/).map((line) => (line.trim() === '' ? '>' : `> ${line}`));
}

/**
 * Rewrites Markdown links and image embeds on a single line outside inline code spans.
 */
function rewriteLinksInLine(
  line: string,
  lineNumber: number,
  fromOriginalPath: string,
  fromOutputPath: string,
  mapper: PathMapper,
  options: MigrationOptions,
  stats: CleanMarkdownStats,
  issues: HealthIssue[],
  issuePrefix: string,
  linkedBases: Set<string>,
): string {
  let out = '';
  let i = 0;

  while (i < line.length) {
    // Skip inline code spans faithfully.
    if (line[i] === '`') {
      let tickEnd = i;
      while (tickEnd < line.length && line[tickEnd] === '`') tickEnd += 1;
      const tickCount = tickEnd - i;
      const closing = line.indexOf('`'.repeat(tickCount), tickEnd);
      if (closing >= 0) {
        out += line.slice(i, closing + tickCount);
        i = closing + tickCount;
        continue;
      }
    }

    const isImage = line[i] === '!' && line[i + 1] === '[';
    const isLink = line[i] === '[';
    if (!isImage && !isLink) {
      out += line[i];
      i += 1;
      continue;
    }

    const bracketStart = isImage ? i + 1 : i;
    // Find matching closing ']' accounting for escaped brackets and nested image brackets.
    let bracketDepth = 0;
    let labelEnd = -1;
    for (let j = bracketStart; j < line.length; j++) {
      if (line[j] === '\\' && j + 1 < line.length) {
        j += 1;
        continue;
      }
      if (line[j] === '[') bracketDepth += 1;
      else if (line[j] === ']') {
        bracketDepth -= 1;
        if (bracketDepth === 0) {
          labelEnd = j;
          break;
        }
      }
    }

    if (labelEnd < 0 || line[labelEnd + 1] !== '(') {
      out += line[i];
      i += 1;
      continue;
    }

    // Find matching closing ')' accounting for balanced nested parentheses.
    let parenDepth = 0;
    let targetEnd = -1;
    for (let j = labelEnd + 1; j < line.length; j++) {
      if (line[j] === '\\' && j + 1 < line.length) {
        j += 1;
        continue;
      }
      if (line[j] === '(') parenDepth += 1;
      else if (line[j] === ')') {
        parenDepth -= 1;
        if (parenDepth === 0) {
          targetEnd = j;
          break;
        }
      }
    }

    if (targetEnd < 0) {
      out += line[i];
      i += 1;
      continue;
    }

    const fullOriginal = line.slice(i, targetEnd + 1);
    const label = line.slice(bracketStart + 1, labelEnd);
    const rawInside = line.slice(labelEnd + 2, targetEnd);
    const { target: rawTarget, titleSuffix } = splitTargetAndOptionalTitle(rawInside);

    if (!rawTarget || rawTarget.startsWith('#')) {
      out += fullOriginal;
      i = targetEnd + 1;
      continue;
    }

    const isNotion = isNotionUrl(rawTarget);
    const isExternal = !isNotion && EXTERNAL_SCHEME_RE.test(rawTarget);

    if (isExternal) {
      out += fullOriginal;
      i = targetEnd + 1;
      continue;
    }

    if (isImage) {
      const asset = mapper.resolveAsset(rawTarget, fromOriginalPath);
      if (asset) {
        let replacement: string;
        if (options.linkStyle === 'wikilink') {
          const wikiName = asset.filename;
          replacement = isMeaningfulAlt(label, wikiName)
            ? `![[${wikiName}|${label.trim()}]]`
            : `![[${wikiName}]]`;
        } else {
          const rel = encodeMarkdownLinkPath(computeRelativePosixPath(fromOutputPath, asset.outputPath));
          replacement = `![${label}](${rel}${titleSuffix})`;
        }
        if (replacement !== fullOriginal) {
          stats.linksRepaired += 1;
        }
        out += replacement;
      } else {
        stats.brokenLinksFound += 1;
        issues.push({
          id: `${issuePrefix}-img-${issues.length + 1}`,
          severity: 'warning',
          category: 'broken_link',
          filePath: fromOutputPath,
          line: lineNumber,
          message: `Broken image or attachment link: "${rawTarget}"`,
          detail: rawTarget,
        });
        out += fullOriginal;
      }
      i = targetEnd + 1;
      continue;
    }

    // Internal link or Notion URL.
    const { fragment } = stripQueryAndHash(rawTarget);
    const resolved = mapper.resolveTarget(rawTarget, fromOriginalPath);
    if (resolved) {
      if (resolved.kind === 'base') {
        linkedBases.add(resolved.outputPath);
      }

      let replacement: string;
      if (options.linkStyle === 'wikilink') {
        const wikiTarget = formatWikilinkTarget(resolved, mapper);
        const trimmedLabel = label.trim();
        const needsAlias =
          trimmedLabel !== '' &&
          trimmedLabel.toLowerCase() !== resolved.title.toLowerCase() &&
          trimmedLabel.toLowerCase() !== wikiTarget.toLowerCase();
        replacement = needsAlias ? `[[${wikiTarget}|${trimmedLabel}]]` : `[[${wikiTarget}]]`;
      } else {
        const rel = encodeMarkdownLinkPath(computeRelativePosixPath(fromOutputPath, resolved.outputPath));
        const safeFragment = isNotion ? '' : fragment;
        replacement = `[${label}](${rel}${safeFragment}${titleSuffix})`;
      }
      if (replacement !== fullOriginal) {
        stats.linksRepaired += 1;
      }
      out += replacement;
    } else {
      stats.brokenLinksFound += 1;
      issues.push({
        id: `${issuePrefix}-lnk-${issues.length + 1}`,
        severity: 'warning',
        category: 'broken_link',
        filePath: fromOutputPath,
        line: lineNumber,
        message: isNotion
          ? `Unresolved Notion URL (target page not found in export)`
          : `Broken internal link to "${rawTarget}"`,
        detail: rawTarget,
      });
      out += fullOriginal;
    }

    i = targetEnd + 1;
  }

  return out;
}

function isFenceMarker(line: string): { char: '`' | '~'; len: number } | null {
  const match = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
  if (!match) return null;
  const seq = match[1];
  return { char: seq[0] as '`' | '~', len: seq.length };
}

function rewriteLinksRespectingCodeFences(
  markdown: string,
  fromOriginalPath: string,
  fromOutputPath: string,
  mapper: PathMapper,
  options: MigrationOptions,
  stats: CleanMarkdownStats,
  issues: HealthIssue[],
  issuePrefix: string,
  linkedBases: Set<string>,
): string {
  const lines = markdown.split('\n');
  let activeFence: { char: '`' | '~'; len: number } | null = null;

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const fence = isFenceMarker(line);
    if (fence) {
      if (!activeFence) {
        activeFence = fence;
      } else if (fence.char === activeFence.char && fence.len >= activeFence.len) {
        activeFence = null;
      }
      continue;
    }
    if (activeFence) continue;

    lines[idx] = rewriteLinksInLine(
      line,
      idx + 1,
      fromOriginalPath,
      fromOutputPath,
      mapper,
      options,
      stats,
      issues,
      issuePrefix,
      linkedBases,
    );
  }

  return lines.join('\n');
}

function convertCalloutsOutsideFences(markdown: string, stats: CleanMarkdownStats): string {
  const segments = splitByCodeFences(markdown);
  return segments
    .map((seg) => {
      if (seg.isCode) return seg.text;
      return seg.text.replace(/<aside(?:\s[^>]*)?>([\s\S]*?)<\/aside>/gi, (_match, inner: string) => {
        stats.calloutsConverted += 1;
        const { type, body } = detectCalloutType(inner);
        const bodyLines = toBlockquoteLines(body);
        if (bodyLines.length === 0) {
          return `> [!${type}]`;
        }
        return `> [!${type}]\n${bodyLines.join('\n')}`;
      });
    })
    .join('');
}

function convertTogglesOutsideFences(markdown: string, stats: CleanMarkdownStats): string {
  const segments = splitByCodeFences(markdown);
  return segments
    .map((seg) => {
      if (seg.isCode) return seg.text;
      return seg.text.replace(
        /<details(?:\s[^>]*)?>\s*<summary(?:\s[^>]*)?>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/gi,
        (_match, rawSummary: string, rawBody: string) => {
          stats.togglesConverted += 1;
          const summary = rawSummary.replace(/\r?\n/g, ' ').trim();
          const cleanedBody = rawBody.replace(/^\r?\n+/, '').replace(/\r?\n+$/, '');
          const bodyLines = toBlockquoteLines(cleanedBody);
          const header = summary ? `> [!abstract]- ${summary}` : '> [!abstract]-';
          if (bodyLines.length === 0) return header;
          return `${header}\n${bodyLines.join('\n')}`;
        },
      );
    })
    .join('');
}

interface FenceSegment {
  isCode: boolean;
  text: string;
}

function splitByCodeFences(markdown: string): FenceSegment[] {
  const lines = markdown.split('\n');
  const segments: FenceSegment[] = [];
  let buffer: string[] = [];
  let activeFence: { char: '`' | '~'; len: number } | null = null;

  const flush = (isCode: boolean) => {
    if (buffer.length > 0) {
      segments.push({ isCode, text: buffer.join('\n') });
      buffer = [];
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineWithBreak = i < lines.length - 1 ? `${line}\n` : line;
    const fence = isFenceMarker(line);
    if (fence && !activeFence) {
      flush(false);
      activeFence = fence;
      buffer.push(lineWithBreak.replace(/\n$/, ''));
    } else if (fence && activeFence && fence.char === activeFence.char && fence.len >= activeFence.len) {
      buffer.push(lineWithBreak.replace(/\n$/, ''));
      flush(true);
      activeFence = null;
    } else {
      buffer.push(lineWithBreak.replace(/\n$/, ''));
    }
  }
  flush(Boolean(activeFence));

  // Re-attach separating newlines between segments precisely.
  return segments.map((seg, idx) => ({
    isCode: seg.isCode,
    text: idx < segments.length - 1 ? `${seg.text}\n` : seg.text,
  }));
}

export function cleanMarkdownContent(
  markdown: string,
  fromOriginalPath: string,
  fromOutputPath: string,
  mapper: PathMapper,
  options: MigrationOptions,
  issuePrefix = 'clean',
): CleanMarkdownResult {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const stats: CleanMarkdownStats = {
    linksRepaired: 0,
    brokenLinksFound: 0,
    calloutsConverted: 0,
    togglesConverted: 0,
    linkedBasePaths: [],
  };
  const issues: HealthIssue[] = [];
  const linkedBases = new Set<string>();

  // Rewrite links BEFORE expanding <aside>/<details> so broken-link line numbers match source
  // and links nested inside callouts/toggles are cleanly rewritten too.
  let content = rewriteLinksRespectingCodeFences(
    normalized,
    fromOriginalPath,
    fromOutputPath,
    mapper,
    options,
    stats,
    issues,
    issuePrefix,
    linkedBases,
  );

  if (options.convertCallouts) {
    content = convertCalloutsOutsideFences(content, stats);
  }

  if (options.convertToggles) {
    content = convertTogglesOutsideFences(content, stats);
  }

  stats.linkedBasePaths = [...linkedBases];
  return { content, stats, issues };
}

function hash6(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0').slice(0, 6);
}

interface ParsedBlock {
  text: string;
  separatorAfter: string;
  line: number;
  inCodeFence: boolean;
}

function splitIntoBlocks(body: string): ParsedBlock[] {
  const lines = body.split('\n');
  const blocks: ParsedBlock[] = [];
  let curLines: string[] = [];
  let curStartLine = 1;
  let curInCode = false;
  let activeFence: { char: '`' | '~'; len: number } | null = null;
  let blankBuffer: string[] = [];

  const flushBlock = (separatorAfter: string) => {
    if (curLines.length > 0) {
      blocks.push({
        text: curLines.join('\n'),
        separatorAfter,
        line: curStartLine,
        inCodeFence: curInCode,
      });
      curLines = [];
      curInCode = false;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;
    const fence = isFenceMarker(line);

    if (activeFence) {
      curLines.push(line);
      if (fence && fence.char === activeFence.char && fence.len >= activeFence.len) {
        activeFence = null;
      }
      continue;
    }

    if (line.trim() === '') {
      blankBuffer.push(line);
      continue;
    }

    if (blankBuffer.length > 0) {
      flushBlock(`\n${blankBuffer.join('\n')}\n`);
      blankBuffer = [];
    }

    if (curLines.length === 0) {
      curStartLine = lineNum;
      curInCode = Boolean(fence);
    }
    if (fence) {
      activeFence = fence;
      curInCode = true;
    }
    curLines.push(line);
  }

  flushBlock(blankBuffer.length > 0 ? `\n${blankBuffer.join('\n')}` : '');
  return blocks;
}

function isEligibleSyncedBlock(block: ParsedBlock): boolean {
  if (block.inCodeFence) return false;
  const trimmed = block.text.trim();
  if (!trimmed) return false;

  const normalized = trimmed.replace(/\s+/g, ' ');
  if (normalized.length < 80) return false;

  const lines = trimmed.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return false;

  // Exclude headings-only blocks.
  if (lines.every((l) => /^#{1,6}\s/.test(l))) return false;
  // Exclude fenced code blocks.
  if (/^(`{3,}|~{3,})/.test(lines[0])) return false;
  // Exclude markdown tables.
  if (lines.every((l) => l.startsWith('|') && l.endsWith('|'))) return false;
  // Exclude list-only blocks.
  if (lines.every((l) => /^(?:[-*+]|\d+\.)\s+/.test(l))) return false;
  // Exclude bare callout header lines (or blocks that already carry a block anchor).
  if (lines.length === 1 && /^>\s*\[![a-z-]+\]-?/i.test(lines[0])) return false;
  if (/\^sync-[0-9a-f]{6,}$/i.test(trimmed)) return false;

  return true;
}

export function dedupeSyncedBlocks(
  notes: NoteForDedup[],
  mapper: PathMapper,
  options: MigrationOptions,
): SyncedBlockDedupResult {
  const sortedNotes = [...notes].sort((a, b) => a.outputPath.localeCompare(b.outputPath));
  const blocksByNote = new Map<string, ParsedBlock[]>();
  const occurrences = new Map<
    string,
    Array<{ note: NoteForDedup; blockIdx: number; line: number }>
  >();

  for (const note of sortedNotes) {
    const blocks = splitIntoBlocks(note.body);
    blocksByNote.set(note.id, blocks);

    for (let blockIdx = 0; blockIdx < blocks.length; blockIdx++) {
      const block = blocks[blockIdx];
      if (!isEligibleSyncedBlock(block)) continue;
      const key = block.text.trim().replace(/\s+/g, ' ');
      const list = occurrences.get(key) ?? [];
      list.push({ note, blockIdx, line: block.line });
      occurrences.set(key, list);
    }
  }

  const touchedNoteIds = new Map<string, { anchored: number; deduped: number }>();
  const issues: HealthIssue[] = [];
  let syncedBlocksDeduped = 0;
  let syncIssueSeq = 0;

  const markTouched = (noteId: string, kind: 'anchored' | 'deduped') => {
    const entry = touchedNoteIds.get(noteId) ?? { anchored: 0, deduped: 0 };
    entry[kind] += 1;
    touchedNoteIds.set(noteId, entry);
  };

  for (const [normalizedKey, list] of occurrences) {
    const distinctFiles = new Set(list.map((item) => item.note.id));
    if (distinctFiles.size < 2) continue;

    const canonical = list[0];
    const blockId = `sync-${hash6(normalizedKey)}`;
    const canonicalBlocks = blocksByNote.get(canonical.note.id)!;

    // Anchor canonical occurrence in Obsidian wikilink mode.
    if (options.preset === 'obsidian' && options.linkStyle === 'wikilink') {
      const origText = canonicalBlocks[canonical.blockIdx].text;
      if (!origText.trimEnd().endsWith(`^${blockId}`)) {
        canonicalBlocks[canonical.blockIdx].text = `${origText.trimEnd()} ^${blockId}`;
        markTouched(canonical.note.id, 'anchored');
      }
    }

    const canonicalWikiTarget = mapper.hasDuplicateTitle(canonical.note.title)
      ? canonical.note.outputPath.replace(/\.md$/i, '')
      : canonical.note.title;

    for (let k = 1; k < list.length; k++) {
      const dup = list[k];
      const dupBlocks = blocksByNote.get(dup.note.id)!;

      if (options.preset === 'obsidian' && options.linkStyle === 'wikilink') {
        dupBlocks[dup.blockIdx].text = `![[${canonicalWikiTarget}#^${blockId}]]`;
      } else {
        const rel = encodeMarkdownLinkPath(
          computeRelativePosixPath(dup.note.outputPath, canonical.note.outputPath),
        );
        dupBlocks[dup.blockIdx].text = `> *(Synced from [${canonical.note.title}](${rel}))*`;
      }

      syncedBlocksDeduped += 1;
      markTouched(dup.note.id, 'deduped');
      syncIssueSeq += 1;
      issues.push({
        id: `sync-issue-${syncIssueSeq}`,
        severity: 'info',
        category: 'synced_block',
        filePath: dup.note.outputPath,
        line: dup.line,
        message: `Deduplicated synced block referencing "${canonical.note.title}"`,
        detail: canonical.note.outputPath,
      });
    }
  }

  const bodies = new Map<string, string>();
  for (const note of sortedNotes) {
    const blocks = blocksByNote.get(note.id)!;
    const rebuilt = blocks.map((b) => `${b.text}${b.separatorAfter}`).join('');
    bodies.set(note.id, rebuilt);
  }

  return { bodies, touchedNoteIds, syncedBlocksDeduped, issues };
}
