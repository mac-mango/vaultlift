import { useCallback, useMemo, useRef, useState } from 'react';
import { AlertCircle, Database, FileDiff, ShieldAlert } from 'lucide-react';
import {
  DEFAULT_OPTIONS_BY_PRESET,
  type DatabaseRow,
  type HealthIssue,
  type MigrationOptions,
  type MigrationPreset,
  type MigrationResult,
  type ProcessedFile,
} from './engine/types';
import { useMigrationWorker } from './worker/useMigrationWorker';
import { createSampleNotionZip } from './demo/sampleNotionExport';
import { Header } from './components/Header';
import { DropZone } from './components/DropZone';
import { ProgressPanel } from './components/ProgressPanel';
import { HealthIssuesPanel, HealthLedger } from './components/HealthLedger';
import { FileTree } from './components/FileTree';
import { DiffViewer, type ViewerMode } from './components/DiffViewer';
import { DatabaseInspector } from './components/DatabaseInspector';
import { OptionsDrawer } from './components/OptionsDrawer';
import { getStem, sanitizeDownloadName } from './components/helpers';
import './App.css';

type WorkspaceTab = 'files' | 'databases' | 'issues';

function pickDefaultFile(files: ProcessedFile[], previousPath?: string | null): ProcessedFile | null {
  if (files.length === 0) return null;
  if (previousPath) {
    const exact = files.find((f) => f.outputPath === previousPath);
    if (exact) return exact;
  }
  // Prefer a welcome/home note with visible before/after changes.
  const home = files.find(
    (f) => f.kind === 'markdown' && !f.isGenerated && /home|readme|index/i.test(f.outputPath) && f.changes.length > 0
  );
  if (home) return home;
  const changedMd = files.find((f) => f.kind === 'markdown' && !f.isGenerated && f.changes.length > 0);
  if (changedMd) return changedMd;
  const firstMd = files.find((f) => f.kind === 'markdown');
  return firstMd ?? files[0];
}

function isLikelyZip(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4) return false;
  // PK\x03\x04 (local file header), PK\x05\x06 (empty archive), PK\x07\x08 (spanned)
  return bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07);
}

export function App() {
  const { migrate, progress, isRunning, error: workerError, clearError } = useMigrationWorker();

  const originalZipBytesRef = useRef<Uint8Array | null>(null);
  const [sourceName, setSourceName] = useState<string>('');
  const [pendingSourceName, setPendingSourceName] = useState<string>('');
  const [preset, setPreset] = useState<MigrationPreset>('obsidian');
  const [options, setOptions] = useState<MigrationOptions>(DEFAULT_OPTIONS_BY_PRESET.obsidian);
  const [result, setResult] = useState<MigrationResult | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [isLoadingDemo, setIsLoadingDemo] = useState(false);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('files');
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);
  const [viewerMode, setViewerMode] = useState<ViewerMode>('diff');
  const [optionsOpen, setOptionsOpen] = useState(false);

  const activeError = localError ?? workerError;
  const isBusy = isRunning || isLoadingDemo;

  const handleDismissError = useCallback(() => {
    setLocalError(null);
    clearError();
  }, [clearError]);

  const runWithBytes = useCallback(
    async (
      zipBytes: Uint8Array,
      name: string,
      nextOptions: MigrationOptions,
      preservePath?: string | null
    ) => {
      setLocalError(null);
      clearError();
      setPendingSourceName(name);
      try {
        const nextResult = await migrate(zipBytes, name, nextOptions);
        // Commit source bytes and active preset/options atomically only on success.
        originalZipBytesRef.current = zipBytes;
        setSourceName(name);
        setOptions(nextOptions);
        setPreset(nextOptions.preset);
        setResult(nextResult);

        const chosen = pickDefaultFile(nextResult.files, preservePath);
        setSelectedFileId(chosen?.id ?? null);
        if (chosen?.isBinary) {
          setViewerMode('preview');
        } else if (!preservePath) {
          setViewerMode('diff');
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to process this ZIP archive.';
        setLocalError(message);
      } finally {
        setPendingSourceName('');
      }
    },
    [clearError, migrate]
  );

  const handleFileSelected = useCallback(
    async (file: File) => {
      setLocalError(null);
      clearError();
      if (!file.name.toLowerCase().endsWith('.zip')) {
        setLocalError('Please select a Notion .zip export archive.');
        return;
      }
      try {
        const buffer = await file.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        if (!isLikelyZip(bytes)) {
          setLocalError('This file does not appear to be a valid ZIP archive. Re-export from Notion as Markdown & CSV.');
          return;
        }
        setActiveTab('files');
        await runWithBytes(bytes, file.name, options, null);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Could not read the selected file.';
        setLocalError(message);
      }
    },
    [clearError, options, runWithBytes]
  );

  const handleLoadDemo = useCallback(async () => {
    setLocalError(null);
    clearError();
    setIsLoadingDemo(true);
    try {
      const sample = await createSampleNotionZip();
      setActiveTab('files');
      await runWithBytes(sample.bytes, sample.filename, options, null);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to build sample Notion export.';
      setLocalError(message);
    } finally {
      setIsLoadingDemo(false);
    }
  }, [clearError, options, runWithBytes]);

  const handlePresetChange = useCallback(
    async (nextPreset: MigrationPreset) => {
      const nextOptions: MigrationOptions = { ...DEFAULT_OPTIONS_BY_PRESET[nextPreset] };
      if (result && originalZipBytesRef.current) {
        const currentFile = result.files.find((f) => f.id === selectedFileId);
        await runWithBytes(originalZipBytesRef.current, sourceName, nextOptions, currentFile?.outputPath ?? null);
      } else {
        setPreset(nextPreset);
        setOptions(nextOptions);
      }
    },
    [result, selectedFileId, sourceName, runWithBytes]
  );

  const handleApplyOptions = useCallback(
    async (nextOptions: MigrationOptions) => {
      setOptionsOpen(false);
      if (originalZipBytesRef.current) {
        const currentFile = result?.files.find((f) => f.id === selectedFileId);
        await runWithBytes(originalZipBytesRef.current, sourceName, nextOptions, currentFile?.outputPath ?? null);
      } else {
        setOptions(nextOptions);
      }
    },
    [result, selectedFileId, sourceName, runWithBytes]
  );

  const handleDownload = useCallback(() => {
    if (!result) return;
    const copy = new Uint8Array(result.outputZipBytes.byteLength);
    copy.set(result.outputZipBytes);
    const blob = new Blob([copy.buffer], { type: 'application/zip' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${sanitizeDownloadName(result.sourceName)}-vaultlift-${result.preset}.zip`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [result]);

  const handleReset = useCallback(() => {
    originalZipBytesRef.current = null;
    setResult(null);
    setSourceName('');
    setPendingSourceName('');
    setSelectedFileId(null);
    setLocalError(null);
    clearError();
    setOptions({ ...DEFAULT_OPTIONS_BY_PRESET[preset] });
    setOptionsOpen(false);
    setActiveTab('files');
  }, [clearError, preset]);

  const handleSelectFile = useCallback(
    (fileId: string) => {
      setSelectedFileId(fileId);
      const target = result?.files.find((f) => f.id === fileId);
      if (target?.isBinary) {
        setViewerMode('preview');
      }
    },
    [result]
  );

  const handleSelectIssue = useCallback(
    (issue: HealthIssue) => {
      if (!result) return;
      const target = result.files.find(
        (f) => f.outputPath === issue.filePath || f.originalPath === issue.filePath
      );
      if (target) {
        setSelectedFileId(target.id);
        setViewerMode(target.isBinary ? 'preview' : 'diff');
        setActiveTab('files');
        return;
      }
      if (issue.category === 'duplicate_csv' || result.databases.length > 0) {
        setActiveTab('databases');
      }
    },
    [result]
  );

  const handleOpenRowNote = useCallback(
    (row: DatabaseRow) => {
      if (!result) return;
      let target: ProcessedFile | undefined;
      if (row.matchedFilePath) {
        target = result.files.find((f) => f.outputPath === row.matchedFilePath);
      }
      if (!target) {
        const lowerTitle = row.title.toLowerCase();
        target = result.files.find(
          (f) => f.kind === 'markdown' && getStem(f.outputPath).toLowerCase() === lowerTitle
        );
      }
      if (target) {
        setSelectedFileId(target.id);
        setViewerMode('preview');
        setActiveTab('files');
      }
    },
    [result]
  );

  const selectedFile = useMemo(
    () => result?.files.find((f) => f.id === selectedFileId) ?? null,
    [result, selectedFileId]
  );

  const selectedFileIssues = useMemo(() => {
    if (!result || !selectedFile) return [];
    return result.issues.filter(
      (issue) =>
        issue.filePath === selectedFile.outputPath ||
        (selectedFile.originalPath !== undefined && issue.filePath === selectedFile.originalPath)
    );
  }, [result, selectedFile]);

  const warningCount = useMemo(
    () =>
      result
        ? result.issues.filter((issue) => issue.severity === 'error' || issue.severity === 'warning').length
        : 0,
    [result]
  );

  return (
    <div className="vl-app">
      <Header
        hasResult={Boolean(result)}
        isRunning={isBusy}
        activePreset={preset}
        sourceName={sourceName}
        onPresetChange={handlePresetChange}
        onOpenOptions={() => setOptionsOpen(true)}
        onDownload={handleDownload}
        onReset={handleReset}
      />

      {!result ? (
        isBusy ? (
          <ProgressPanel sourceName={pendingSourceName || sourceName || 'Notion Export'} progress={progress} />
        ) : (
          <DropZone
            selectedPreset={preset}
            onSelectPreset={handlePresetChange}
            onFileSelected={handleFileSelected}
            onLoadDemo={handleLoadDemo}
            isBusy={isBusy}
            error={activeError}
          />
        )
      ) : (
        <main className="vl-workspace">
          {activeError ? (
            <div className="vl-workspace-error" role="alert">
              <AlertCircle size={15} strokeWidth={2} aria-hidden="true" />
              <span className="vl-workspace-error-text">{activeError}</span>
              <button
                id="dismiss-error-btn"
                type="button"
                className="vl-error-dismiss"
                aria-label="Dismiss error"
                onClick={handleDismissError}
              >
                ×
              </button>
            </div>
          ) : null}

          <HealthLedger
            stats={result.stats}
            issues={result.issues}
            onSelectIssue={handleSelectIssue}
            onOpenIssuesTab={() => setActiveTab('issues')}
          />

          <nav className="vl-tabs-bar" aria-label="Workspace sections">
            <div className="vl-tabs-inner" role="tablist">
              <button
                id="tab-files"
                type="button"
                role="tab"
                aria-selected={activeTab === 'files'}
                className={`vl-tab${activeTab === 'files' ? ' is-active' : ''}`}
                onClick={() => setActiveTab('files')}
              >
                <FileDiff size={15} strokeWidth={1.75} aria-hidden="true" />
                <span>Files &amp; Diff</span>
                <span className="vl-tab-count tabular-nums">{result.files.length}</span>
              </button>

              <button
                id="tab-databases"
                type="button"
                role="tab"
                aria-selected={activeTab === 'databases'}
                className={`vl-tab${activeTab === 'databases' ? ' is-active' : ''}`}
                onClick={() => setActiveTab('databases')}
              >
                <Database size={15} strokeWidth={1.75} aria-hidden="true" />
                <span>Databases</span>
                <span className="vl-tab-count tabular-nums">{result.databases.length}</span>
              </button>

              <button
                id="tab-issues"
                type="button"
                role="tab"
                aria-selected={activeTab === 'issues'}
                className={`vl-tab${activeTab === 'issues' ? ' is-active' : ''}`}
                onClick={() => setActiveTab('issues')}
              >
                <ShieldAlert size={15} strokeWidth={1.75} aria-hidden="true" />
                <span>Health &amp; Issues</span>
                <span className={`vl-tab-count tabular-nums${warningCount > 0 ? ' is-warn' : ''}`}>
                  {result.issues.length}
                </span>
              </button>
            </div>
          </nav>

          {isRunning ? (
            <div className="vl-rerun-overlay" role="status" aria-live="polite">
              <ProgressPanel sourceName={pendingSourceName || sourceName} progress={progress} />
            </div>
          ) : activeTab === 'files' ? (
            <div className="vl-files-shell">
              <FileTree
                files={result.files}
                issues={result.issues}
                selectedFileId={selectedFileId}
                onSelectFile={handleSelectFile}
              />
              <DiffViewer
                file={selectedFile}
                allFiles={result.files}
                fileIssues={selectedFileIssues}
                mode={viewerMode}
                onModeChange={setViewerMode}
                onSelectFile={handleSelectFile}
              />
            </div>
          ) : activeTab === 'databases' ? (
            <div className="vl-tab-scroll">
              <DatabaseInspector databases={result.databases} onOpenRowNote={handleOpenRowNote} />
            </div>
          ) : (
            <div className="vl-tab-scroll">
              <HealthIssuesPanel issues={result.issues} onSelectIssue={handleSelectIssue} />
            </div>
          )}
        </main>
      )}

      <OptionsDrawer
        open={optionsOpen}
        options={options}
        isRunning={isBusy}
        onClose={() => setOptionsOpen(false)}
        onApply={handleApplyOptions}
      />
    </div>
  );
}

export default App;
