import { useEffect, useState } from 'react';
import { RefreshCw, RotateCcw, X } from 'lucide-react';
import { DEFAULT_OPTIONS_BY_PRESET, type MigrationOptions } from '../engine/types';
import './OptionsDrawer.css';

export interface OptionsDrawerProps {
  open: boolean;
  options: MigrationOptions;
  isRunning: boolean;
  onClose: () => void;
  onApply: (nextOptions: MigrationOptions) => void;
}

interface ToggleRowProps {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}

function ToggleRow({ id, label, description, checked, disabled, onChange }: ToggleRowProps) {
  return (
    <label htmlFor={id} className={`vl-opt-toggle${disabled ? ' is-disabled' : ''}`}>
      <div className="vl-opt-copy">
        <span className="vl-opt-label">{label}</span>
        <span className="vl-opt-desc">{description}</span>
      </div>
      <input
        id={id}
        type="checkbox"
        className="vl-switch-input"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="vl-switch-track" aria-hidden="true">
        <span className="vl-switch-thumb" />
      </span>
    </label>
  );
}

export function OptionsDrawer({ open, options, isRunning, onClose, onApply }: OptionsDrawerProps) {
  if (!open) return null;
  return (
    <OptionsDrawerDialog
      options={options}
      isRunning={isRunning}
      onClose={onClose}
      onApply={onApply}
    />
  );
}

function OptionsDrawerDialog({
  options,
  isRunning,
  onClose,
  onApply,
}: Omit<OptionsDrawerProps, 'open'>) {
  const [draft, setDraft] = useState<MigrationOptions>(options);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const update = <K extends keyof MigrationOptions>(key: K, value: MigrationOptions[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    onApply({
      ...draft,
      assetsFolder: draft.assetsFolder.trim().replace(/^\/+|\/+$/g, '') || 'assets',
      maxPathLength: Math.max(80, Math.min(255, Number(draft.maxPathLength) || 180)),
    });
  };

  return (
    <div className="vl-drawer-backdrop" onClick={onClose} role="presentation">
      <aside
        id="options-drawer"
        className="vl-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="options-drawer-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="vl-drawer-header">
          <div>
            <p className="vl-drawer-eyebrow">Migration Configuration</p>
            <h2 id="options-drawer-title" className="vl-drawer-title">
              Vault Options
            </h2>
          </div>
          <button
            id="options-close-btn"
            type="button"
            className="vl-drawer-close"
            aria-label="Close options drawer"
            onClick={onClose}
          >
            <X size={18} strokeWidth={1.75} />
          </button>
        </div>

        <form className="vl-drawer-form" onSubmit={handleSubmit}>
          <div className="vl-drawer-body">
            <fieldset className="vl-opt-group">
              <legend className="vl-opt-legend">Links &amp; Paths</legend>

              <div className="vl-opt-field">
                <span className="vl-opt-label">Internal link style</span>
                <div className="vl-opt-radio-row" role="radiogroup" aria-label="Internal link style">
                  <button
                    id="opt-link-wikilink"
                    type="button"
                    role="radio"
                    aria-checked={draft.linkStyle === 'wikilink'}
                    className={`vl-opt-chip${draft.linkStyle === 'wikilink' ? ' is-active' : ''}`}
                    onClick={() => update('linkStyle', 'wikilink')}
                  >
                    [[Wikilinks]]
                  </button>
                  <button
                    id="opt-link-markdown"
                    type="button"
                    role="radio"
                    aria-checked={draft.linkStyle === 'markdown'}
                    className={`vl-opt-chip${draft.linkStyle === 'markdown' ? ' is-active' : ''}`}
                    onClick={() => update('linkStyle', 'markdown')}
                  >
                    [Markdown](./path.md)
                  </button>
                </div>
              </div>

              <label htmlFor="opt-max-path" className="vl-opt-field">
                <span className="vl-opt-label">Maximum output path length</span>
                <span className="vl-opt-desc">
                  Prevents Windows 260-char path errors by hash-truncating overly deep paths.
                </span>
                <input
                  id="opt-max-path"
                  type="number"
                  min={80}
                  max={255}
                  className="vl-opt-input tabular-nums"
                  value={draft.maxPathLength}
                  onChange={(event) => update('maxPathLength', Number(event.target.value))}
                />
              </label>
            </fieldset>

            <fieldset className="vl-opt-group">
              <legend className="vl-opt-legend">Assets</legend>

              <ToggleRow
                id="opt-consolidate-assets"
                label="Consolidate attachments"
                description="Collect images and files into a single folder with collision-safe names."
                checked={draft.consolidateAssets}
                onChange={(value) => update('consolidateAssets', value)}
              />

              <label htmlFor="opt-assets-folder" className="vl-opt-field">
                <span className="vl-opt-label">Assets folder name</span>
                <input
                  id="opt-assets-folder"
                  type="text"
                  className="vl-opt-input"
                  disabled={!draft.consolidateAssets}
                  value={draft.assetsFolder}
                  placeholder="assets"
                  onChange={(event) => update('assetsFolder', event.target.value)}
                />
              </label>
            </fieldset>

            <fieldset className="vl-opt-group">
              <legend className="vl-opt-legend">Markdown Cleanup</legend>

              <ToggleRow
                id="opt-convert-callouts"
                label="Convert <aside> callouts"
                description="Rewrite Notion HTML callouts to Obsidian > [!type] blocks."
                checked={draft.convertCallouts}
                onChange={(value) => update('convertCallouts', value)}
              />

              <ToggleRow
                id="opt-convert-toggles"
                label="Convert <details> toggles"
                description="Rewrite toggles into collapsible > [!abstract]- callouts."
                checked={draft.convertToggles}
                onChange={(value) => update('convertToggles', value)}
              />

              <ToggleRow
                id="opt-dedupe-synced"
                label="Deduplicate synced blocks"
                description="Replace repeated multi-page blocks with canonical embeds."
                checked={draft.dedupeSyncedBlocks}
                onChange={(value) => update('dedupeSyncedBlocks', value)}
              />

              <ToggleRow
                id="opt-strip-props"
                label="Strip duplicate property blocks"
                description="Remove Notion's repeated Key: Value header lines after injecting YAML."
                checked={draft.stripNotionPropertyBlock}
                onChange={(value) => update('stripNotionPropertyBlock', value)}
              />
            </fieldset>

            <fieldset className="vl-opt-group">
              <legend className="vl-opt-legend">Databases</legend>

              <ToggleRow
                id="opt-generate-bases"
                label="Generate Obsidian .base files"
                description="Create native Table, Kanban, and Gallery YAML views next to database folders."
                checked={draft.generateBases}
                onChange={(value) => update('generateBases', value)}
              />

              <ToggleRow
                id="opt-embed-bases"
                label="Embed .base views in parent notes"
                description="Append ![[Database.base]] when a parent note links directly to the database."
                checked={draft.embedBasesInParent}
                disabled={!draft.generateBases}
                onChange={(value) => update('embedBasesInParent', value)}
              />
            </fieldset>
          </div>

          <div className="vl-drawer-footer">
            <button
              id="options-reset-btn"
              type="button"
              className="vl-btn vl-btn-text"
              onClick={() => setDraft({ ...DEFAULT_OPTIONS_BY_PRESET[draft.preset] })}
            >
              <RotateCcw size={13} strokeWidth={1.8} aria-hidden="true" />
              <span>Reset defaults</span>
            </button>
            <div className="vl-drawer-footer-actions">
              <button
                id="options-cancel-btn"
                type="button"
                className="vl-btn vl-btn-ghost"
                onClick={onClose}
              >
                Cancel
              </button>
              <button
                id="apply-options-btn"
                type="submit"
                className="vl-btn vl-btn-primary"
                disabled={isRunning}
              >
                <RefreshCw size={14} strokeWidth={2} aria-hidden="true" />
                <span>Apply &amp; Re-run</span>
              </button>
            </div>
          </div>
        </form>
      </aside>
    </div>
  );
}
