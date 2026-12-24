import { useRef, useState } from 'react';
import type { ChangeEvent, DragEvent, KeyboardEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Cpu,
  FileArchive,
  FileCode2,
  FolderKanban,
  GitBranch,
  Layers,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import type { MigrationPreset } from '../engine/types';
import { PRESET_META } from './helpers';
import './DropZone.css';

export interface DropZoneProps {
  selectedPreset: MigrationPreset;
  onSelectPreset: (preset: MigrationPreset) => void;
  onFileSelected: (file: File) => void;
  onLoadDemo: () => void;
  isBusy: boolean;
  error: string | null;
}

const PRESET_ORDER: MigrationPreset[] = ['obsidian', 'markdown', 'llm'];

function PresetIcon({ preset }: { preset: MigrationPreset }) {
  if (preset === 'obsidian') return <Layers size={15} strokeWidth={1.85} aria-hidden="true" />;
  if (preset === 'markdown') return <GitBranch size={15} strokeWidth={1.85} aria-hidden="true" />;
  return <Cpu size={15} strokeWidth={1.85} aria-hidden="true" />;
}

export function DropZone({
  selectedPreset,
  onSelectPreset,
  onFileSelected,
  onLoadDemo,
  isBusy,
  error,
}: DropZoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [specimenMode, setSpecimenMode] = useState<'after' | 'before'>('after');

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!isBusy) setIsDragging(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const related = event.relatedTarget as Node | null;
    if (!related || !event.currentTarget.contains(related)) {
      setIsDragging(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
    if (isBusy) return;
    const file = event.dataTransfer.files?.[0];
    if (file) {
      onFileSelected(file);
    }
  };

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      onFileSelected(file);
    }
    event.target.value = '';
  };

  const handleZoneClick = () => {
    if (!isBusy) {
      inputRef.current?.click();
    }
  };

  const handleZoneKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (isBusy) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      inputRef.current?.click();
    }
  };

  return (
    <main className="vl-intake">
      <section className="vl-stage">
        <div className="vl-stage-left">
          <div className="vl-hero">
            <p className="vl-eyebrow">Local-First Notion Migration Studio</p>
            <h1 className="vl-hero-title">
              Rescue your Notion export into a <em>living</em> Obsidian vault.
            </h1>
            <p className="vl-hero-subtitle">
              Strip 32-char UUIDs, resurrect CSV databases into native Obsidian <code>.base</code> Kanban &amp; Table views, repair broken links, and consolidate assets — 100% inside your browser.
            </p>
          </div>

          {error ? (
            <div className="vl-intake-error" role="alert">
              <span className="vl-error-label">Migration issue</span>
              <span>{error}</span>
            </div>
          ) : null}

          <div className="vl-console">
            <div className="vl-console-top">
              <span className="vl-console-step">Output format</span>
              <span className="vl-console-hint">Switchable anytime after import</span>
            </div>

            <div className="vl-preset-grid" role="radiogroup" aria-label="Migration output preset">
              {PRESET_ORDER.map((preset) => {
                const meta = PRESET_META[preset];
                const active = selectedPreset === preset;
                return (
                  <button
                    key={preset}
                    id={`preset-${preset}`}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`vl-preset-card${active ? ' is-selected' : ''}`}
                    disabled={isBusy}
                    onClick={() => onSelectPreset(preset)}
                  >
                    <div className="vl-preset-top">
                      <span className="vl-preset-icon">
                        <PresetIcon preset={preset} />
                      </span>
                      <span className={`vl-preset-check${active ? ' is-active' : ''}`} aria-hidden="true">
                        {active ? <Check size={11} strokeWidth={2.8} /> : null}
                      </span>
                    </div>
                    <span className="vl-preset-title">{meta.shortLabel}</span>
                    <span className="vl-preset-badge">{meta.badge}</span>
                  </button>
                );
              })}
            </div>

            <div
              id="zip-dropzone"
              role="button"
              tabIndex={0}
              aria-label="Drop a Notion export .zip file here, or press Enter to browse files"
              className={`vl-dropzone${isDragging ? ' is-dragging' : ''}${isBusy ? ' is-busy' : ''}`}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              onClick={handleZoneClick}
              onKeyDown={handleZoneKeyDown}
            >
              <input
                ref={inputRef}
                id="zip-file-input"
                type="file"
                accept=".zip,application/zip"
                className="sr-only"
                disabled={isBusy}
                onChange={handleInputChange}
              />

              <div className="vl-dropzone-icon" aria-hidden="true">
                {isDragging ? (
                  <FileArchive size={24} strokeWidth={1.75} />
                ) : (
                  <UploadCloud size={24} strokeWidth={1.75} />
                )}
              </div>

              <div className="vl-dropzone-copy">
                <p className="vl-dropzone-primary">
                  {isDragging ? 'Release archive to begin cleanup' : 'Drop your Notion Markdown & CSV .zip here'}
                </p>
                <p className="vl-dropzone-secondary">
                  or <span className="vl-dropzone-browse">browse from disk</span> · Unpacks nested <code>Export-*.zip</code> automatically
                </p>
              </div>
            </div>

            <div className="vl-demo-bar">
              <span className="vl-demo-copy">
                No export handy? Explore a sample workspace with 2 databases, Kanban views &amp; synced blocks.
              </span>
              <button
                id="demo-load-btn"
                type="button"
                className="vl-demo-btn"
                disabled={isBusy}
                onClick={onLoadDemo}
              >
                <Sparkles size={15} strokeWidth={1.9} aria-hidden="true" />
                <span>Try with Sample Notion Export</span>
                <ArrowRight size={15} strokeWidth={1.9} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        <aside className="vl-stage-right" aria-label="Interactive before and after transformation preview">
          <div className="vl-specimen">
            <div className="vl-specimen-bar">
              <div className="vl-specimen-title-wrap">
                <span className="vl-specimen-dot is-a" aria-hidden="true" />
                <span className="vl-specimen-dot is-b" aria-hidden="true" />
                <span className="vl-specimen-dot is-c" aria-hidden="true" />
                <span className="vl-specimen-caption">
                  {specimenMode === 'after' ? 'VaultLift Output · Projects.base' : 'Raw Notion Export · Export-7f8e.zip'}
                </span>
              </div>

              <div className="vl-specimen-toggle" role="tablist" aria-label="Toggle specimen preview">
                <button
                  id="specimen-before"
                  type="button"
                  role="tab"
                  aria-selected={specimenMode === 'before'}
                  className={`vl-specimen-tab${specimenMode === 'before' ? ' is-active' : ''}`}
                  onClick={() => setSpecimenMode('before')}
                >
                  Before
                </button>
                <button
                  id="specimen-after"
                  type="button"
                  role="tab"
                  aria-selected={specimenMode === 'after'}
                  className={`vl-specimen-tab${specimenMode === 'after' ? ' is-active' : ''}`}
                  onClick={() => setSpecimenMode('after')}
                >
                  After
                </button>
              </div>
            </div>

            {specimenMode === 'after' ? (
              <div className="vl-specimen-body is-after" key="after">
                <div className="vl-spec-files">
                  <span className="vl-spec-file is-base">
                    <FolderKanban size={12} strokeWidth={2} aria-hidden="true" />
                    Projects.base
                  </span>
                  <span className="vl-spec-file is-md">
                    <FileCode2 size={12} strokeWidth={2} aria-hidden="true" />
                    Projects/Q1 Mobile Refresh.md
                  </span>
                  <span className="vl-spec-file is-asset">assets/q1-mobile-refresh-untitled.png</span>
                </div>

                <div className="vl-spec-yaml">
                  <div className="vl-spec-section-tag">Typed YAML Frontmatter</div>
                  <pre className="vl-spec-code">
                    <code>
                      <span className="c-dim">---</span>
                      {'\n'}
                      <span className="c-key">status</span>: <span className="c-str">&quot;In Progress&quot;</span>
                      {'\n'}
                      <span className="c-key">budget</span>: <span className="c-num">45000</span>
                      {'\n'}
                      <span className="c-key">launch_date</span>: <span className="c-str">2027-03-15</span>
                      {'\n'}
                      <span className="c-key">related_tasks</span>: [<span className="c-link">&quot;[[Redesign Navigation Shell]]&quot;</span>]
                      {'\n'}
                      <span className="c-dim">---</span>
                    </code>
                  </pre>
                </div>

                <div className="vl-spec-kanban">
                  <div className="vl-spec-section-tag">Auto-Generated Obsidian .base Kanban</div>
                  <div className="vl-spec-lanes">
                    <div className="vl-spec-lane">
                      <div className="vl-spec-lane-head is-planned">
                        <span>Planned</span>
                        <span className="tabular-nums">2</span>
                      </div>
                      <div className="vl-spec-card">
                        <span className="vl-spec-card-name">API Rate Limiter</span>
                        <span className="vl-spec-card-meta">$64,000 · Infra</span>
                      </div>
                    </div>

                    <div className="vl-spec-lane">
                      <div className="vl-spec-lane-head is-progress">
                        <span>In Progress</span>
                        <span className="tabular-nums">1</span>
                      </div>
                      <div className="vl-spec-card is-highlight">
                        <span className="vl-spec-card-name">Q1 Mobile Refresh</span>
                        <span className="vl-spec-card-meta">$45,000 · 2 tasks</span>
                      </div>
                    </div>

                    <div className="vl-spec-lane">
                      <div className="vl-spec-lane-head is-done">
                        <span>Done</span>
                        <span className="tabular-nums">1</span>
                      </div>
                      <div className="vl-spec-card">
                        <span className="vl-spec-card-name">Billing v2 Migration</span>
                        <span className="vl-spec-card-meta">$120,000 · Core</span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="vl-specimen-foot is-clean">
                  <CheckCircle2 size={14} strokeWidth={2} aria-hidden="true" />
                  <span>29 UUIDs stripped · 2 .base DBs · 21 links repaired · 0 bytes uploaded</span>
                </div>
              </div>
            ) : (
              <div className="vl-specimen-body is-before" key="before">
                <div className="vl-spec-raw-list">
                  <div className="vl-spec-raw-item">
                    <span className="vl-spec-fault">UUID</span>
                    <code>Projects b0000000000000000000000000000001_all.csv</code>
                  </div>
                  <div className="vl-spec-raw-item">
                    <span className="vl-spec-fault is-warn">DUP CSV</span>
                    <code>Projects b0000000000000000000000000000001.csv</code>
                  </div>
                  <div className="vl-spec-raw-item">
                    <span className="vl-spec-fault">HASHED</span>
                    <code>Q1 Mobile Refresh b1000000000000000000000000000001.md</code>
                  </div>
                  <div className="vl-spec-raw-item">
                    <span className="vl-spec-fault is-warn">CLASH</span>
                    <code>Projects .../Untitled.png &amp; Handbook .../Untitled.png</code>
                  </div>
                </div>

                <div className="vl-spec-yaml is-raw">
                  <div className="vl-spec-section-tag">Raw Notion Markdown</div>
                  <pre className="vl-spec-code">
                    <code>
                      <span className="c-dim"># Q1 Mobile Refresh</span>
                      {'\n'}
                      <span className="c-err">Status: In Progress</span> <span className="c-dim">(duplicate plain text)</span>
                      {'\n'}
                      <span className="c-err">Budget: $45,000</span>
                      {'\n\n'}
                      <span className="c-warn">&lt;aside&gt;💡 Review budget Monday&lt;/aside&gt;</span>
                      {'\n'}
                      <span className="c-err">[Archive 2024](Archive%202024%20deadbeef...md)</span>
                    </code>
                  </pre>
                </div>

                <div className="vl-specimen-foot is-raw">
                  <AlertTriangle size={14} strokeWidth={2} aria-hidden="true" />
                  <span>Disconnected CSVs · Broken links · Raw HTML callouts · Colliding images</span>
                </div>
              </div>
            )}
          </div>
        </aside>
      </section>

      <section className="vl-features-strip" aria-label="Core capabilities">
        <div className="vl-feature-col">
          <span className="vl-feature-num tabular-nums">01</span>
          <h2 className="vl-feature-title">Database Resurrection</h2>
          <p className="vl-feature-text">
            Prefers <code>_all.csv</code> exports, infers currencies, dates, booleans, tags, and relations, injects clean YAML Properties, generates stub notes for missing rows, and builds native Obsidian <code>.base</code> Table, Kanban, and Gallery views.
          </p>
        </div>

        <div className="vl-feature-col">
          <span className="vl-feature-num tabular-nums">02</span>
          <h2 className="vl-feature-title">UUID &amp; Link Surgery</h2>
          <p className="vl-feature-text">
            Strips 32-hex Notion hashes across folders and filenames, resolves sibling collisions and long Windows paths, rewrites internal links and Notion URLs, flags broken links with exact line numbers, and converts callouts and toggles.
          </p>
        </div>

        <div className="vl-feature-col">
          <span className="vl-feature-num tabular-nums">03</span>
          <h2 className="vl-feature-title">Zero-Upload Privacy</h2>
          <p className="vl-feature-text">
            Unzipping, schema inference, synced-block deduplication, asset consolidation, and ZIP repackaging execute strictly on your machine inside a background Web Worker. Your private notes never touch a server.
          </p>
        </div>
      </section>
    </main>
  );
}
