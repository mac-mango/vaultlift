import { Download, RotateCcw, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import type { MigrationPreset } from '../engine/types';
import { PRESET_META } from './helpers';
import './Header.css';

export interface HeaderProps {
  hasResult: boolean;
  isRunning: boolean;
  activePreset: MigrationPreset;
  sourceName: string;
  onPresetChange: (preset: MigrationPreset) => void;
  onOpenOptions: () => void;
  onDownload: () => void;
  onReset: () => void;
}

const PRESETS: MigrationPreset[] = ['obsidian', 'markdown', 'llm'];

function VaultLiftSeal() {
  return (
    <svg
      className="vl-brand-seal"
      width="28"
      height="28"
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
    >
      <rect width="64" height="64" rx="15" fill="#1D2D27" stroke="rgba(246, 241, 231, 0.18)" strokeWidth="2.5" />
      <path
        d="M18 44V28C18 20.268 24.268 14 32 14C39.732 14 46 20.268 46 28V44"
        stroke="#F7F2E8"
        strokeWidth="3.5"
        strokeLinecap="round"
      />
      <path
        d="M24 44V30C24 25.582 27.582 22 32 22C36.418 22 40 25.582 40 30V44"
        stroke="#49D198"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <path
        d="M32 46V28M32 28L26.5 33.5M32 28L37.5 33.5"
        stroke="#F07B56"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Header({
  hasResult,
  isRunning,
  activePreset,
  sourceName,
  onPresetChange,
  onOpenOptions,
  onDownload,
  onReset,
}: HeaderProps) {
  return (
    <header className="vl-header">
      <div className="vl-header-inner">
        <div className="vl-brand-group">
          <button
            id="brand-home-btn"
            type="button"
            className="vl-wordmark-btn"
            onClick={hasResult ? onReset : undefined}
            aria-label={hasResult ? 'VaultLift — return to upload view' : 'VaultLift'}
          >
            <VaultLiftSeal />
            <span className="vl-wordmark-text">
              Vault<em>Lift</em>
            </span>
          </button>

          {hasResult && sourceName ? (
            <span className="vl-source-crumb" title={sourceName}>
              <span className="vl-crumb-sep" aria-hidden="true">/</span>
              <span className="vl-crumb-name">{sourceName.replace(/\.zip$/i, '')}</span>
            </span>
          ) : (
            <span className="vl-privacy-note">
              <ShieldCheck size={14} strokeWidth={1.9} aria-hidden="true" />
              <span>100% client-side · Zero uploads</span>
            </span>
          )}
        </div>

        {hasResult ? (
          <div className="vl-header-actions">
            <div className="vl-segmented" role="group" aria-label="Output preset">
              {PRESETS.map((preset) => {
                const active = preset === activePreset;
                return (
                  <button
                    key={preset}
                    id={`header-preset-${preset}`}
                    type="button"
                    className={`vl-segmented-btn${active ? ' is-active' : ''}`}
                    aria-pressed={active}
                    disabled={isRunning}
                    onClick={() => onPresetChange(preset)}
                  >
                    {PRESET_META[preset].shortLabel}
                  </button>
                );
              })}
            </div>

            <button
              id="options-btn"
              type="button"
              className="vl-btn vl-btn-chrome"
              disabled={isRunning}
              onClick={onOpenOptions}
            >
              <SlidersHorizontal size={14} strokeWidth={1.85} aria-hidden="true" />
              <span>Options</span>
            </button>

            <button
              id="reset-btn"
              type="button"
              className="vl-btn vl-btn-chrome"
              disabled={isRunning}
              onClick={onReset}
            >
              <RotateCcw size={14} strokeWidth={1.85} aria-hidden="true" />
              <span>New Export</span>
            </button>

            <button
              id="download-vault-btn"
              type="button"
              className="vl-btn vl-btn-primary"
              disabled={isRunning}
              onClick={onDownload}
            >
              <Download size={15} strokeWidth={2} aria-hidden="true" />
              <span>Download Clean Vault</span>
            </button>
          </div>
        ) : (
          <div className="vl-header-right-intake">
            <span className="vl-header-spec">Obsidian .base v1.15 · Git · LLM</span>
            <span className="vl-privacy-badge-mobile">
              <ShieldCheck size={14} strokeWidth={1.9} aria-hidden="true" />
              <span>Zero-upload local</span>
            </span>
          </div>
        )}
      </div>
    </header>
  );
}
