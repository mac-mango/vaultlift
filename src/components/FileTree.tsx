import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Database,
  FileCode2,
  FileJson,
  FileText,
  Folder,
  FolderOpen,
  Image as ImageIcon,
  Search,
  X,
} from 'lucide-react';
import type { FileKind, HealthIssue, ProcessedFile } from '../engine/types';
import { getBaseName, isImageFile } from './helpers';
import './FileTree.css';

export type FileFilterMode = 'all' | 'notes' | 'bases' | 'manifests' | 'assets' | 'issues';

export interface FileTreeProps {
  files: ProcessedFile[];
  issues: HealthIssue[];
  selectedFileId: string | null;
  onSelectFile: (fileId: string) => void;
}

interface TreeNode {
  path: string;
  name: string;
  isFolder: boolean;
  children: TreeNode[];
  file?: ProcessedFile;
  issueCount: number;
  depth: number;
}

const FILTER_OPTIONS: Array<{ id: FileFilterMode; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'notes', label: 'Notes' },
  { id: 'bases', label: 'Bases' },
  { id: 'manifests', label: 'Manifests' },
  { id: 'assets', label: 'Assets' },
  { id: 'issues', label: 'Issues' },
];

function renderKindIcon(kind: FileKind, file?: ProcessedFile) {
  if (kind === 'base') return <Database size={14} strokeWidth={1.75} className="vl-ft-icon is-base" aria-hidden="true" />;
  if (kind === 'manifest') return <FileJson size={14} strokeWidth={1.75} className="vl-ft-icon is-manifest" aria-hidden="true" />;
  if (kind === 'asset') {
    return file && isImageFile(file) ? (
      <ImageIcon size={14} strokeWidth={1.75} className="vl-ft-icon is-asset" aria-hidden="true" />
    ) : (
      <FileCode2 size={14} strokeWidth={1.75} className="vl-ft-icon is-asset" aria-hidden="true" />
    );
  }
  return <FileText size={14} strokeWidth={1.75} className="vl-ft-icon is-md" aria-hidden="true" />;
}

function buildTree(files: ProcessedFile[], issueCountsByPath: Map<string, number>): TreeNode[] {
  const rootMap = new Map<string, TreeNode>();

  const ensureFolder = (folderPath: string, depth: number): TreeNode => {
    const existing = rootMap.get(`dir:${folderPath}`);
    if (existing) return existing;
    const node: TreeNode = {
      path: folderPath,
      name: getBaseName(folderPath),
      isFolder: true,
      children: [],
      issueCount: 0,
      depth,
    };
    rootMap.set(`dir:${folderPath}`, node);
    return node;
  };

  const roots: TreeNode[] = [];
  const attachedFolders = new Set<string>();

  for (const file of files) {
    const normalized = file.outputPath.replace(/\\/g, '/').replace(/^\/+/, '');
    const segments = normalized.split('/').filter(Boolean);
    const issueCount = issueCountsByPath.get(file.outputPath) ?? 0;

    let parentNode: TreeNode | null = null;
    for (let i = 0; i < segments.length - 1; i += 1) {
      const folderPath = segments.slice(0, i + 1).join('/');
      const folderNode = ensureFolder(folderPath, i);
      folderNode.issueCount += issueCount;
      if (!attachedFolders.has(folderPath)) {
        attachedFolders.add(folderPath);
        if (parentNode) parentNode.children.push(folderNode);
        else roots.push(folderNode);
      }
      parentNode = folderNode;
    }

    const fileNode: TreeNode = {
      path: file.outputPath,
      name: segments[segments.length - 1] ?? file.outputPath,
      isFolder: false,
      children: [],
      file,
      issueCount,
      depth: segments.length - 1,
    };

    if (parentNode) parentNode.children.push(fileNode);
    else roots.push(fileNode);
  }

  const sortNodes = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => {
      if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    });
    for (const node of nodes) {
      if (node.isFolder) sortNodes(node.children);
    }
  };
  sortNodes(roots);
  return roots;
}

export function FileTree({ files, issues, selectedFileId, onSelectFile }: FileTreeProps) {
  const [query, setQuery] = useState('');
  const [filterMode, setFilterMode] = useState<FileFilterMode>('all');
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(() => new Set());

  const issueCountsByPath = useMemo(() => {
    const map = new Map<string, number>();
    for (const issue of issues) {
      map.set(issue.filePath, (map.get(issue.filePath) ?? 0) + 1);
    }
    return map;
  }, [issues]);

  const counts = useMemo(() => {
    let notes = 0;
    let bases = 0;
    let manifests = 0;
    let assets = 0;
    let withIssues = 0;
    for (const file of files) {
      if (file.kind === 'markdown') notes += 1;
      else if (file.kind === 'base') bases += 1;
      else if (file.kind === 'manifest') manifests += 1;
      else if (file.kind === 'asset') assets += 1;
      if ((issueCountsByPath.get(file.outputPath) ?? 0) > 0) withIssues += 1;
    }
    return { all: files.length, notes, bases, manifests, assets, issues: withIssues };
  }, [files, issueCountsByPath]);

  const effectiveFilterMode: FileFilterMode =
    filterMode === 'manifests' && counts.manifests === 0 ? 'all' : filterMode;

  const filteredFiles = useMemo(() => {
    const q = query.trim().toLowerCase();
    return files.filter((file) => {
      if (effectiveFilterMode === 'notes' && file.kind !== 'markdown') return false;
      if (effectiveFilterMode === 'bases' && file.kind !== 'base') return false;
      if (effectiveFilterMode === 'manifests' && file.kind !== 'manifest') return false;
      if (effectiveFilterMode === 'assets' && file.kind !== 'asset') return false;
      if (effectiveFilterMode === 'issues' && (issueCountsByPath.get(file.outputPath) ?? 0) === 0) return false;
      if (q) {
        const hay = `${file.outputPath} ${file.originalPath ?? ''}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    });
  }, [files, query, effectiveFilterMode, issueCountsByPath]);

  const treeRoots = useMemo(
    () => buildTree(filteredFiles, issueCountsByPath),
    [filteredFiles, issueCountsByPath]
  );

  const isSearching = query.trim().length > 0 || filterMode !== 'all';

  const visibleRows = useMemo(() => {
    const rows: TreeNode[] = [];
    const walk = (nodes: TreeNode[]) => {
      for (const node of nodes) {
        rows.push(node);
        if (node.isFolder && (isSearching || !collapsedDirs.has(node.path))) {
          walk(node.children);
        }
      }
    };
    walk(treeRoots);
    return rows;
  }, [treeRoots, collapsedDirs, isSearching]);

  const toggleDir = (dirPath: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  };

  const handleRowKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, node: TreeNode, idx: number) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      const next = document.getElementById(`tree-item-${idx + 1}`);
      next?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      const prev = document.getElementById(`tree-item-${idx - 1}`);
      prev?.focus();
    } else if (event.key === 'ArrowRight' && node.isFolder && collapsedDirs.has(node.path)) {
      event.preventDefault();
      toggleDir(node.path);
    } else if (event.key === 'ArrowLeft' && node.isFolder && !collapsedDirs.has(node.path)) {
      event.preventDefault();
      toggleDir(node.path);
    }
  };

  return (
    <aside className="vl-filetree" aria-label="Vault files">
      <div className="vl-ft-controls">
        <div className="vl-ft-search-wrap">
          <Search size={14} strokeWidth={1.75} className="vl-ft-search-icon" aria-hidden="true" />
          <input
            id="file-search-input"
            type="search"
            className="vl-ft-search"
            placeholder="Filter files…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label="Filter vault files"
          />
          {query ? (
            <button
              id="file-search-clear-btn"
              type="button"
              className="vl-ft-clear"
              aria-label="Clear search"
              onClick={() => setQuery('')}
            >
              <X size={13} strokeWidth={2} />
            </button>
          ) : null}
        </div>

        <div className="vl-ft-filters" role="group" aria-label="File category filter">
          {FILTER_OPTIONS.filter((opt) => {
            if (opt.id === 'manifests') return counts.manifests > 0;
            if (opt.id === 'bases') return counts.bases > 0 || counts.manifests === 0;
            return true;
          }).map((opt) => {
            const active = effectiveFilterMode === opt.id;
            return (
              <button
                key={opt.id}
                id={`filter-${opt.id}`}
                type="button"
                className={`vl-ft-pill${active ? ' is-active' : ''}`}
                aria-pressed={active}
                onClick={() => setFilterMode(opt.id)}
              >
                <span>{opt.label}</span>
                <span className="vl-ft-pill-num tabular-nums">{counts[opt.id]}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="vl-ft-scroll" role="tree" aria-label="Output vault structure">
        {visibleRows.length === 0 ? (
          <div className="vl-ft-empty">No files match the current filter.</div>
        ) : (
          visibleRows.map((node, idx) => {
            const padLeft = 10 + node.depth * 14;
            if (node.isFolder) {
              const expanded = isSearching || !collapsedDirs.has(node.path);
              return (
                <button
                  key={`dir:${node.path}`}
                  id={`tree-item-${idx}`}
                  type="button"
                  role="treeitem"
                  aria-expanded={expanded}
                  className="vl-ft-row is-folder"
                  style={{ paddingLeft: `${padLeft}px` }}
                  onClick={() => toggleDir(node.path)}
                  onKeyDown={(event) => handleRowKeyDown(event, node, idx)}
                >
                  <span className="vl-ft-chevron" aria-hidden="true">
                    {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  </span>
                  {expanded ? (
                    <FolderOpen size={14} strokeWidth={1.65} className="vl-ft-folder-icon" aria-hidden="true" />
                  ) : (
                    <Folder size={14} strokeWidth={1.65} className="vl-ft-folder-icon" aria-hidden="true" />
                  )}
                  <span className="vl-ft-name" title={node.path}>
                    {node.name}
                  </span>
                  {node.issueCount > 0 ? (
                    <span className="vl-ft-badge is-issue tabular-nums" title={`${node.issueCount} diagnostics`}>
                      {node.issueCount}
                    </span>
                  ) : null}
                </button>
              );
            }

            const file = node.file!;
            const isSelected = file.id === selectedFileId;
            const changeCount = file.changes.length;
            return (
              <button
                key={file.id}
                id={`tree-item-${idx}`}
                type="button"
                role="treeitem"
                aria-selected={isSelected}
                className={`vl-ft-row is-file${isSelected ? ' is-selected' : ''}`}
                style={{ paddingLeft: `${padLeft + 17}px` }}
                onClick={() => onSelectFile(file.id)}
                onKeyDown={(event) => handleRowKeyDown(event, node, idx)}
              >
                {renderKindIcon(file.kind, file)}
                <span className="vl-ft-name" title={file.outputPath}>
                  {node.name}
                </span>
                <span className="vl-ft-badges">
                  {file.isGenerated ? (
                    <span className="vl-ft-badge is-new" title="Generated file">
                      new
                    </span>
                  ) : null}
                  {node.issueCount > 0 ? (
                    <span className="vl-ft-badge is-issue tabular-nums" title={`${node.issueCount} diagnostics`}>
                      {node.issueCount}
                    </span>
                  ) : changeCount > 0 && !file.isGenerated ? (
                    <span className="vl-ft-badge is-change tabular-nums" title={`${changeCount} cleanups applied`}>
                      {changeCount}
                    </span>
                  ) : null}
                </span>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
