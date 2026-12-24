import { Fragment, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  ChevronRight,
  Copy,
  FilePlus2,
  Info,
  Lightbulb,
  Link2,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type { HealthIssue, ProcessedFile } from '../engine/types';
import { computeLineDiff } from './diff';
import { formatBytes, getMimeType, isImageFile, resolveNoteByTarget } from './helpers';
import { parseMarkdown } from './markdownParser';
import type { BlockNode, FrontmatterEntry } from './markdownParser';
import './DiffViewer.css';

export type ViewerMode = 'diff' | 'clean' | 'preview';

export interface DiffViewerProps {
  file: ProcessedFile | null;
  allFiles: ProcessedFile[];
  fileIssues: HealthIssue[];
  mode: ViewerMode;
  onModeChange: (mode: ViewerMode) => void;
  onSelectFile: (fileId: string) => void;
}

function useObjectUrl(bytes: Uint8Array | undefined, mimeType: string): string | null {
  const [entry, setEntry] = useState<{ bytes: Uint8Array; url: string } | null>(null);

  useEffect(() => {
    if (!bytes) return;
    let cancelled = false;
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy.buffer], { type: mimeType });
    const nextUrl = URL.createObjectURL(blob);
    queueMicrotask(() => {
      if (!cancelled) setEntry({ bytes, url: nextUrl });
    });
    return () => {
      cancelled = true;
      URL.revokeObjectURL(nextUrl);
    };
  }, [bytes, mimeType]);

  return bytes && entry?.bytes === bytes ? entry.url : null;
}

function AssetImagePreview({ file, alt }: { file: ProcessedFile; alt?: string }) {
  const mime = getMimeType(file.outputPath);
  const svgBytes = useMemo(() => {
    if (!file.bytes && file.outputContent && mime === 'image/svg+xml') {
      return new TextEncoder().encode(file.outputContent);
    }
    return file.bytes;
  }, [file.bytes, file.outputContent, mime]);

  const url = useObjectUrl(svgBytes, mime);
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);

  if (!url) {
    return <div className="vl-asset-fallback">Binary preview unavailable for {file.outputPath}</div>;
  }

  return (
    <figure className="vl-image-frame">
      <div className="vl-image-mat">
        <img
          src={url}
          alt={alt || file.outputPath}
          className="vl-preview-img"
          onLoad={(event) => {
            const img = event.currentTarget;
            setDims({ w: img.naturalWidth, h: img.naturalHeight });
          }}
        />
      </div>
      <figcaption className="vl-image-caption">
        <span className="vl-image-name">{file.outputPath}</span>
        <span className="vl-image-meta tabular-nums">
          {dims ? `${dims.w} × ${dims.h} px · ` : ''}
          {formatBytes(file.size)} · {mime}
        </span>
      </figcaption>
    </figure>
  );
}

function isSafeExternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}

function renderInline(
  text: string,
  currentPath: string,
  allFiles: ProcessedFile[],
  onSelectFile: (fileId: string) => void,
  keyPrefix: string
): ReactNode[] {
  const nodes: ReactNode[] = [];
  // Matches: ![[embed]], [[wiki|label]], ![alt](url), [label](url), `code`, **bold**, *italic*, ~~strike~~
  const tokenRegex =
    /(!\[\[[^\]]+\]\]|\[\[[^\]]+\]\]|!\[[^\]]*\]\([^)]+\)|\[[^\]]+\]\([^)]+\)|`[^`]+`|\*\*[^*]+\*\*|\*[^*\n]+\*|~~[^~]+~~)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let tokenIdx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(<Fragment key={`${keyPrefix}-t-${tokenIdx++}`}>{text.slice(lastIndex, match.index)}</Fragment>);
    }

    const token = match[0];
    const key = `${keyPrefix}-k-${tokenIdx++}`;

    if (token.startsWith('![[')) {
      const inner = token.slice(3, -2);
      const [rawTarget, alt] = inner.split('|');
      const target = resolveNoteByTarget(rawTarget, currentPath, allFiles);
      if (target && isImageFile(target)) {
        nodes.push(
          <span key={key} className="vl-inline-embed">
            <AssetImagePreview file={target} alt={alt} />
          </span>
        );
      } else if (target) {
        nodes.push(
          <button
            key={key}
            type="button"
            className="vl-wikilink"
            onClick={() => onSelectFile(target.id)}
          >
            <Link2 size={12} aria-hidden="true" />
            <span>{alt?.trim() || rawTarget.trim()}</span>
          </button>
        );
      } else {
        nodes.push(
          <span key={key} className="vl-wikilink is-unresolved" title="Embedded target not found in vault">
            {alt?.trim() || rawTarget.trim()}
          </span>
        );
      }
    } else if (token.startsWith('[[')) {
      const inner = token.slice(2, -2);
      const [rawTarget, alias] = inner.split('|');
      const target = resolveNoteByTarget(rawTarget, currentPath, allFiles);
      const display = (alias ?? rawTarget.split('#')[0]).trim() || rawTarget.trim();
      if (target) {
        nodes.push(
          <button
            key={key}
            type="button"
            className="vl-wikilink"
            title={`Open ${target.outputPath}`}
            onClick={() => onSelectFile(target.id)}
          >
            {display}
          </button>
        );
      } else {
        nodes.push(
          <span key={key} className="vl-wikilink is-unresolved" title={`Unresolved link: ${rawTarget}`}>
            {display}
          </span>
        );
      }
    } else if (token.startsWith('![')) {
      const imgMatch = token.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
      if (imgMatch) {
        const [, alt, rawUrl] = imgMatch;
        const target = resolveNoteByTarget(rawUrl, currentPath, allFiles);
        if (target && isImageFile(target)) {
          nodes.push(
            <span key={key} className="vl-inline-embed">
              <AssetImagePreview file={target} alt={alt} />
            </span>
          );
        } else if (isSafeExternalUrl(rawUrl)) {
          nodes.push(<img key={key} src={rawUrl} alt={alt} className="vl-preview-img" />);
        } else {
          nodes.push(
            <span key={key} className="vl-wikilink is-unresolved">
              [Image: {alt || rawUrl}]
            </span>
          );
        }
      }
    } else if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (linkMatch) {
        const [, label, href] = linkMatch;
        if (isSafeExternalUrl(href)) {
          nodes.push(
            <a key={key} href={href} target="_blank" rel="noopener noreferrer" className="vl-md-link">
              {label}
            </a>
          );
        } else {
          const target = resolveNoteByTarget(href, currentPath, allFiles);
          if (target) {
            nodes.push(
              <button
                key={key}
                type="button"
                className="vl-wikilink"
                title={`Open ${target.outputPath}`}
                onClick={() => onSelectFile(target.id)}
              >
                {label}
              </button>
            );
          } else {
            nodes.push(
              <span key={key} className="vl-wikilink is-unresolved" title={`Unresolved link: ${href}`}>
                {label}
              </span>
            );
          }
        }
      }
    } else if (token.startsWith('`')) {
      nodes.push(
        <code key={key} className="vl-md-inline-code">
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('**')) {
      nodes.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('*')) {
      nodes.push(<em key={key}>{token.slice(1, -1)}</em>);
    } else if (token.startsWith('~~')) {
      nodes.push(<del key={key}>{token.slice(2, -2)}</del>);
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(<Fragment key={`${keyPrefix}-end`}>{text.slice(lastIndex)}</Fragment>);
  }

  return nodes;
}

function CalloutIcon({ kind }: { kind: string }) {
  switch (kind) {
    case 'warning':
    case 'caution':
      return <AlertTriangle size={15} strokeWidth={1.9} aria-hidden="true" />;
    case 'danger':
    case 'error':
    case 'important':
      return <ShieldAlert size={15} strokeWidth={1.9} aria-hidden="true" />;
    case 'tip':
      return <Lightbulb size={15} strokeWidth={1.9} aria-hidden="true" />;
    case 'success':
      return <Sparkles size={15} strokeWidth={1.9} aria-hidden="true" />;
    case 'info':
      return <Info size={15} strokeWidth={1.9} aria-hidden="true" />;
    default:
      return <AlertCircle size={15} strokeWidth={1.9} aria-hidden="true" />;
  }
}

function getCalloutTone(kind: string): string {
  if (kind === 'warning' || kind === 'caution') return 'warning';
  if (kind === 'danger' || kind === 'error' || kind === 'important') return 'danger';
  if (kind === 'success' || kind === 'tip') return 'sage';
  return 'note';
}

function renderFrontmatterChipValue(
  entry: FrontmatterEntry,
  currentPath: string,
  allFiles: ProcessedFile[],
  onSelectFile: (fileId: string) => void
): ReactNode {
  if (typeof entry.value === 'boolean') {
    return <span className={`vl-fm-bool ${entry.value ? 'is-true' : 'is-false'}`}>{entry.value ? 'true' : 'false'}</span>;
  }
  if (Array.isArray(entry.value)) {
    return (
      <span className="vl-fm-array">
        {entry.value.map((item, idx) => (
          <span key={`${entry.key}-${idx}`} className="vl-fm-tag">
            {renderInline(String(item), currentPath, allFiles, onSelectFile, `fm-${entry.key}-${idx}`)}
          </span>
        ))}
      </span>
    );
  }
  return (
    <span>
      {renderInline(String(entry.value), currentPath, allFiles, onSelectFile, `fm-${entry.key}`)}
    </span>
  );
}

function renderBlock(
  block: BlockNode,
  idx: number,
  currentPath: string,
  allFiles: ProcessedFile[],
  onSelectFile: (fileId: string) => void
): ReactNode {
  const key = `blk-${idx}`;
  switch (block.type) {
    case 'heading': {
      const Tag = `h${block.level}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
      return (
        <Tag key={key} className={`vl-md-h vl-md-h${block.level}`}>
          {renderInline(block.text, currentPath, allFiles, onSelectFile, key)}
        </Tag>
      );
    }
    case 'paragraph':
      return (
        <p key={key} className="vl-md-p">
          {renderInline(block.text, currentPath, allFiles, onSelectFile, key)}
        </p>
      );
    case 'hr':
      return <hr key={key} className="vl-md-hr" />;
    case 'code':
      return (
        <div key={key} className="vl-md-code-wrap">
          {block.lang ? <div className="vl-md-code-lang">{block.lang}</div> : null}
          <pre className="vl-md-code">
            <code>{block.code}</code>
          </pre>
        </div>
      );
    case 'embed': {
      const target = resolveNoteByTarget(block.target, currentPath, allFiles);
      if (target && isImageFile(target)) {
        return <AssetImagePreview key={key} file={target} alt={block.alt} />;
      }
      if (target) {
        return (
          <button
            key={key}
            type="button"
            className="vl-embed-card"
            onClick={() => onSelectFile(target.id)}
          >
            <Link2 size={15} strokeWidth={1.75} aria-hidden="true" />
            <span>Embedded: {target.outputPath}</span>
          </button>
        );
      }
      return (
        <div key={key} className="vl-embed-card is-missing">
          <span>Unresolved embed: {block.target}</span>
        </div>
      );
    }
    case 'callout': {
      const tone = getCalloutTone(block.kind);
      const inner = (
        <div className="vl-callout-body">
          {block.body.length > 0 ? (
            block.body.map((line, lIdx) =>
              line.trim() ? (
                <p key={`${key}-cl-${lIdx}`}>
                  {renderInline(line, currentPath, allFiles, onSelectFile, `${key}-cl-${lIdx}`)}
                </p>
              ) : (
                <div key={`${key}-sp-${lIdx}`} className="vl-callout-spacer" />
              )
            )
          ) : null}
        </div>
      );

      if (block.collapsible) {
        return (
          <details key={key} className={`vl-callout is-${tone} is-collapsible`} open={block.defaultOpen}>
            <summary className="vl-callout-title">
              <ChevronRight size={14} strokeWidth={2} className="vl-callout-chevron" aria-hidden="true" />
              <CalloutIcon kind={block.kind} />
              <span>{block.title}</span>
            </summary>
            {inner}
          </details>
        );
      }

      return (
        <div key={key} className={`vl-callout is-${tone}`}>
          <div className="vl-callout-title">
            <CalloutIcon kind={block.kind} />
            <span>{block.title}</span>
          </div>
          {inner}
        </div>
      );
    }
    case 'details':
      return (
        <details key={key} className="vl-callout is-note is-collapsible">
          <summary className="vl-callout-title">
            <ChevronRight size={14} strokeWidth={2} className="vl-callout-chevron" aria-hidden="true" />
            <span>{block.summary}</span>
          </summary>
          <div className="vl-callout-body">
            {block.body.split('\n').map((line, lIdx) =>
              line.trim() ? (
                <p key={`${key}-dl-${lIdx}`}>
                  {renderInline(line, currentPath, allFiles, onSelectFile, `${key}-dl-${lIdx}`)}
                </p>
              ) : null
            )}
          </div>
        </details>
      );
    case 'blockquote':
      return (
        <blockquote key={key} className="vl-md-quote">
          {block.lines.map((line, lIdx) => (
            <p key={`${key}-ql-${lIdx}`}>
              {renderInline(line, currentPath, allFiles, onSelectFile, `${key}-ql-${lIdx}`)}
            </p>
          ))}
        </blockquote>
      );
    case 'list': {
      const ListTag = block.ordered ? 'ol' : 'ul';
      return (
        <ListTag key={key} className={`vl-md-list${block.ordered ? ' is-ordered' : ''}`}>
          {block.items.map((item, iIdx) => (
            <li key={`${key}-li-${iIdx}`} className={item.checked !== undefined ? 'is-task' : undefined}>
              {item.checked !== undefined ? (
                <input type="checkbox" checked={item.checked} readOnly aria-label={item.checked ? 'Completed task' : 'Open task'} />
              ) : null}
              <span>{renderInline(item.text, currentPath, allFiles, onSelectFile, `${key}-li-${iIdx}`)}</span>
            </li>
          ))}
        </ListTag>
      );
    }
    case 'table':
      return (
        <div key={key} className="vl-md-table-wrap">
          <table className="vl-md-table">
            <thead>
              <tr>
                {block.headers.map((h, hIdx) => (
                  <th key={`${key}-th-${hIdx}`}>
                    {renderInline(h, currentPath, allFiles, onSelectFile, `${key}-th-${hIdx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rIdx) => (
                <tr key={`${key}-tr-${rIdx}`}>
                  {block.headers.map((_, cIdx) => (
                    <td key={`${key}-td-${rIdx}-${cIdx}`}>
                      {renderInline(row[cIdx] ?? '', currentPath, allFiles, onSelectFile, `${key}-td-${rIdx}-${cIdx}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

export function DiffViewer({
  file,
  allFiles,
  fileIssues,
  mode,
  onModeChange,
  onSelectFile,
}: DiffViewerProps) {
  const [copiedFileId, setCopiedFileId] = useState<string | null>(null);
  const [diffLayout, setDiffLayout] = useState<'split' | 'unified'>('split');

  const diffResult = useMemo(() => {
    if (!file || file.isBinary || file.isGenerated || file.originalContent === undefined) return null;
    return computeLineDiff(file.originalContent, file.outputContent ?? '');
  }, [file]);

  const parsedMd = useMemo(() => {
    if (!file || file.isBinary || file.kind !== 'markdown') return null;
    return parseMarkdown(file.outputContent ?? '');
  }, [file]);

  if (!file) {
    return (
      <section className="vl-viewer-empty">
        <p>Select a file from the vault tree to inspect its diff, clean output, or rendered preview.</p>
      </section>
    );
  }

  const copied = copiedFileId === file.id;
  const outputText = file.outputContent ?? '';
  const hasOriginal = !file.isGenerated && file.originalContent !== undefined;
  const outputLines = outputText ? outputText.replace(/\r\n/g, '\n').split('\n') : [];

  const handleCopy = async () => {
    if (!outputText) return;
    try {
      await navigator.clipboard.writeText(outputText);
      const id = file.id;
      setCopiedFileId(id);
      window.setTimeout(() => {
        setCopiedFileId((prev) => (prev === id ? null : prev));
      }, 1800);
    } catch {
      setCopiedFileId(null);
    }
  };

  return (
    <section className="vl-viewer" aria-label={`File inspector: ${file.outputPath}`}>
      <header className="vl-viewer-header">
        <div className="vl-viewer-path-block">
          <div className="vl-viewer-path-row">
            <span className="vl-viewer-path">{file.outputPath}</span>
            {file.isGenerated ? (
              <span className="vl-gen-badge">
                <FilePlus2 size={12} strokeWidth={2} aria-hidden="true" />
                Generated
              </span>
            ) : null}
          </div>

          <div className="vl-viewer-meta-row">
            {file.originalPath && file.originalPath !== file.outputPath ? (
              <span className="vl-orig-path" title={file.originalPath}>
                from <code>{file.originalPath}</code>
              </span>
            ) : null}
            <span className="vl-meta-size tabular-nums">{formatBytes(file.size)}</span>
            {diffResult && (diffResult.additions > 0 || diffResult.deletions > 0) ? (
              <span className="vl-diff-counts tabular-nums">
                <span className="is-add">+{diffResult.additions}</span>
                <span className="is-del">-{diffResult.deletions}</span>
              </span>
            ) : null}
          </div>

          {file.changes.length > 0 ? (
            <div className="vl-change-tags">
              {file.changes.map((change, idx) => (
                <span key={`${file.id}-chg-${idx}`} className="vl-change-tag">
                  {change}
                </span>
              ))}
            </div>
          ) : null}
        </div>

        <div className="vl-viewer-controls">
          <div className="vl-mode-tabs" role="tablist" aria-label="Inspector view mode">
            <button
              id="view-diff"
              type="button"
              role="tab"
              aria-selected={mode === 'diff'}
              className={`vl-mode-tab${mode === 'diff' ? ' is-active' : ''}`}
              onClick={() => onModeChange('diff')}
            >
              Before / After
            </button>
            <button
              id="view-clean"
              type="button"
              role="tab"
              aria-selected={mode === 'clean'}
              className={`vl-mode-tab${mode === 'clean' ? ' is-active' : ''}`}
              onClick={() => onModeChange('clean')}
            >
              Clean Output
            </button>
            <button
              id="view-preview"
              type="button"
              role="tab"
              aria-selected={mode === 'preview'}
              className={`vl-mode-tab${mode === 'preview' ? ' is-active' : ''}`}
              onClick={() => onModeChange('preview')}
            >
              Preview
            </button>
          </div>

          {!file.isBinary && outputText ? (
            <button
              id="copy-output-btn"
              type="button"
              className="vl-btn vl-btn-ghost"
              onClick={handleCopy}
            >
              {copied ? <Check size={14} strokeWidth={2.2} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.75} aria-hidden="true" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          ) : null}
        </div>
      </header>

      {fileIssues.length > 0 ? (
        <div className="vl-viewer-issues">
          {fileIssues.map((issue) => (
            <div key={issue.id} className={`vl-inline-issue is-${issue.severity}`}>
              {issue.severity === 'error' ? (
                <AlertCircle size={13} strokeWidth={2} aria-hidden="true" />
              ) : issue.severity === 'warning' ? (
                <AlertTriangle size={13} strokeWidth={2} aria-hidden="true" />
              ) : (
                <Info size={13} strokeWidth={2} aria-hidden="true" />
              )}
              <span className="vl-inline-issue-text">
                {issue.line !== undefined ? <strong>Line {issue.line}: </strong> : null}
                {issue.message}
              </span>
            </div>
          ))}
        </div>
      ) : null}

      <div className="vl-viewer-body">
        {file.isBinary ? (
          isImageFile(file) ? (
            <div className="vl-preview-surface">
              <AssetImagePreview file={file} />
            </div>
          ) : (
            <div className="vl-viewer-empty">
              <p>
                Binary asset preserved intact ({formatBytes(file.size)}). Included directly in your downloaded vault ZIP.
              </p>
            </div>
          )
        ) : mode === 'diff' ? (
          !hasOriginal ? (
            <div className="vl-generated-wrap">
              <div className="vl-generated-banner">
                <FilePlus2 size={15} strokeWidth={1.75} aria-hidden="true" />
                <span>
                  Newly generated {file.kind === 'base' ? 'Obsidian .base definition' : 'file'} — no original Notion source file existed.
                </span>
              </div>
              <pre className="vl-code-block">
                {outputLines.map((line, idx) => (
                  <div key={idx} className="vl-code-line is-add">
                    <span className="vl-line-num tabular-nums">{idx + 1}</span>
                    <span className="vl-line-sign">+</span>
                    <span className="vl-line-text">{line || ' '}</span>
                  </div>
                ))}
              </pre>
            </div>
          ) : diffResult ? (
            <div className="vl-diff-wrap">
              <div className="vl-diff-toolbar">
                <span className="vl-diff-note">
                  {diffResult.truncatedFallback
                    ? 'Large file detected — showing trimmed prefix/suffix diff.'
                    : diffResult.additions === 0 && diffResult.deletions === 0
                      ? 'Content unchanged (path or metadata updated).'
                      : 'Line-level archival comparison (original Notion vs cleaned output).'}
                </span>
                <div className="vl-layout-toggle" role="group" aria-label="Diff layout">
                  <button
                    id="diff-layout-split"
                    type="button"
                    className={`vl-layout-btn${diffLayout === 'split' ? ' is-active' : ''}`}
                    aria-pressed={diffLayout === 'split'}
                    onClick={() => setDiffLayout('split')}
                  >
                    Side-by-side
                  </button>
                  <button
                    id="diff-layout-unified"
                    type="button"
                    className={`vl-layout-btn${diffLayout === 'unified' ? ' is-active' : ''}`}
                    aria-pressed={diffLayout === 'unified'}
                    onClick={() => setDiffLayout('unified')}
                  >
                    Unified
                  </button>
                </div>
              </div>

              {diffLayout === 'split' ? (
                <div className="vl-diff-split">
                  <div className="vl-diff-split-head">
                    <span>Before (Notion Export)</span>
                    <span>After (Clean Output)</span>
                  </div>
                  {diffResult.rows.map((row, idx) => (
                    <div key={idx} className="vl-diff-split-row">
                      <div className={`vl-diff-cell is-${row.left.type}`}>
                        <span className="vl-line-num tabular-nums">{row.left.lineNumber ?? ''}</span>
                        <span className="vl-line-text">{row.left.type === 'empty' ? ' ' : row.left.text || ' '}</span>
                      </div>
                      <div className={`vl-diff-cell is-${row.right.type}`}>
                        <span className="vl-line-num tabular-nums">{row.right.lineNumber ?? ''}</span>
                        <span className="vl-line-text">{row.right.type === 'empty' ? ' ' : row.right.text || ' '}</span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="vl-diff-unified">
                  {diffResult.lines.map((line, idx) => (
                    <div key={idx} className={`vl-code-line is-${line.type}`}>
                      <span className="vl-line-num tabular-nums">{line.oldLine ?? ''}</span>
                      <span className="vl-line-num tabular-nums">{line.newLine ?? ''}</span>
                      <span className="vl-line-sign">
                        {line.type === 'add' ? '+' : line.type === 'del' ? '−' : ' '}
                      </span>
                      <span className="vl-line-text">{line.text || ' '}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : null
        ) : mode === 'clean' ? (
          <pre className="vl-code-block">
            {outputLines.map((line, idx) => (
              <div key={idx} className="vl-code-line">
                <span className="vl-line-num tabular-nums">{idx + 1}</span>
                <span className="vl-line-text">{line || ' '}</span>
              </div>
            ))}
          </pre>
        ) : file.kind === 'markdown' && parsedMd ? (
          <article className="vl-preview-surface">
            <div className="vl-md-doc">
              {parsedMd.frontmatter.length > 0 ? (
                <section className="vl-fm-panel" aria-label="Document properties">
                  <div className="vl-fm-heading">Properties</div>
                  <dl className="vl-fm-grid">
                    {parsedMd.frontmatter.map((entry) => (
                      <div key={entry.key} className="vl-fm-row">
                        <dt className="vl-fm-key">{entry.key}</dt>
                        <dd className="vl-fm-val">
                          {renderFrontmatterChipValue(entry, file.outputPath, allFiles, onSelectFile)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ) : null}

              <div className="vl-md-content">
                {parsedMd.blocks.length > 0 ? (
                  parsedMd.blocks.map((block, idx) =>
                    renderBlock(block, idx, file.outputPath, allFiles, onSelectFile)
                  )
                ) : (
                  <p className="vl-md-empty">This document is empty.</p>
                )}
              </div>
            </div>
          </article>
        ) : isImageFile(file) ? (
          <div className="vl-preview-surface">
            <AssetImagePreview file={file} />
          </div>
        ) : (
          <div className="vl-preview-surface">
            <div className="vl-doc-card">
              <div className="vl-doc-card-head">
                {file.kind === 'base' ? 'Obsidian .base YAML Definition' : file.kind === 'manifest' ? 'JSON Manifest' : 'Text File Preview'}
              </div>
              <pre className="vl-md-code">
                <code>{outputText}</code>
              </pre>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
