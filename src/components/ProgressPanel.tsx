import { CheckCircle2, Circle, Loader2 } from 'lucide-react';
import type { MigrationStage, ProgressUpdate } from '../engine/types';
import './ProgressPanel.css';

export interface ProgressPanelProps {
  sourceName: string;
  progress: ProgressUpdate | null;
}

const ORDERED_STAGES: Array<{ id: Exclude<MigrationStage, 'done'>; label: string; detail: string }> = [
  { id: 'unpacking', label: 'Unpacking archive', detail: 'Reading ZIP and recursively extracting nested exports' },
  { id: 'indexing', label: 'Indexing UUIDs & paths', detail: 'Stripping 32-hex hashes, filtering noise, deduplicating CSVs' },
  { id: 'databases', label: 'Resurrecting databases', detail: 'Inferring column types, stubs, relations, and .base views' },
  { id: 'rewriting', label: 'Rewriting Markdown', detail: 'Repairing links, callouts, toggles, and synced blocks' },
  { id: 'assets', label: 'Consolidating assets', detail: 'Deduplicating image collisions into clean folder' },
  { id: 'packaging', label: 'Packaging clean vault', detail: 'Compressing final archive locally in browser memory' },
];

function getStageIndex(stage: MigrationStage | undefined): number {
  if (!stage) return 0;
  if (stage === 'done') return ORDERED_STAGES.length;
  const idx = ORDERED_STAGES.findIndex((s) => s.id === stage);
  return idx >= 0 ? idx : 0;
}

export function ProgressPanel({ sourceName, progress }: ProgressPanelProps) {
  const percent = Math.max(4, Math.min(100, Math.round(progress?.percent ?? 8)));
  const activeIdx = getStageIndex(progress?.stage);
  const currentStage = ORDERED_STAGES[Math.min(activeIdx, ORDERED_STAGES.length - 1)];

  return (
    <section className="vl-progress-shell" aria-live="polite" aria-busy="true">
      <div className="vl-progress-panel">
        <div className="vl-progress-header">
          <div>
            <p className="vl-progress-eyebrow">Processing locally in Web Worker</p>
            <h2 className="vl-progress-title">Cleaning {sourceName.replace(/\.zip$/i, '')}</h2>
          </div>
          <span className="vl-progress-percent tabular-nums">{percent}%</span>
        </div>

        <div
          className="vl-progress-track"
          role="progressbar"
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Migration progress"
        >
          <div className="vl-progress-fill" style={{ width: `${percent}%` }} />
        </div>

        <div className="vl-progress-live">
          <span className="vl-progress-active-label">{currentStage.label}</span>
          <span className="vl-progress-message">
            {progress?.message ?? currentStage.detail}
          </span>
        </div>

        <ol className="vl-stage-list">
          {ORDERED_STAGES.map((stage, idx) => {
            const state = idx < activeIdx ? 'done' : idx === activeIdx ? 'active' : 'pending';
            return (
              <li key={stage.id} className={`vl-stage-item is-${state}`}>
                <span className="vl-stage-icon" aria-hidden="true">
                  {state === 'done' ? (
                    <CheckCircle2 size={16} strokeWidth={2} />
                  ) : state === 'active' ? (
                    <Loader2 size={16} strokeWidth={2} className="vl-spin" />
                  ) : (
                    <Circle size={15} strokeWidth={1.6} />
                  )}
                </span>
                <div className="vl-stage-copy">
                  <span className="vl-stage-name">{stage.label}</span>
                  <span className="vl-stage-detail">{stage.detail}</span>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
