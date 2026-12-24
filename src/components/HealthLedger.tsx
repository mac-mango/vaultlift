import { useMemo, useState } from 'react';
import { AlertCircle, AlertTriangle, ArrowUpRight, CheckCircle2, Info } from 'lucide-react';
import type { HealthIssue, HealthStats } from '../engine/types';
import { formatDuration } from './helpers';
import './HealthLedger.css';

export interface HealthLedgerProps {
  stats: HealthStats;
  issues: HealthIssue[];
  onSelectIssue: (issue: HealthIssue) => void;
  onOpenIssuesTab?: () => void;
}

export interface HealthIssuesPanelProps {
  issues: HealthIssue[];
  onSelectIssue: (issue: HealthIssue) => void;
}

type SeverityFilter = 'all' | 'actionable' | 'info';

const CATEGORY_LABELS: Record<HealthIssue['category'], string> = {
  broken_link: 'Broken link',
  collision: 'Collision',
  long_path: 'Long path',
  synced_block: 'Synced block',
  database_stub: 'DB stub',
  duplicate_csv: 'Duplicate CSV',
  asset_renamed: 'Asset renamed',
};

export function HealthLedger({ stats, issues, onSelectIssue, onOpenIssuesTab }: HealthLedgerProps) {
  const actionableCount = useMemo(
    () => issues.filter((issue) => issue.severity === 'error' || issue.severity === 'warning').length,
    [issues]
  );

  const metrics: Array<{
    key: string;
    label: string;
    value: number;
    tone?: 'default' | 'accent' | 'sage' | 'ochre' | 'crimson';
    sub?: string;
    clickable?: boolean;
  }> = [
    {
      key: 'pages',
      label: 'Pages cleaned',
      value: stats.pagesCleaned,
      sub:
        stats.uuidsStripped > 0
          ? `${stats.uuidsStripped} UUID${stats.uuidsStripped === 1 ? '' : 's'} stripped`
          : undefined,
    },
    {
      key: 'dbs',
      label: 'Databases',
      value: stats.databasesResurrected,
      tone: stats.databasesResurrected > 0 ? 'accent' : 'default',
      sub:
        stats.stubNotesCreated > 0
          ? `${stats.stubNotesCreated} stub${stats.stubNotesCreated === 1 ? '' : 's'} created`
          : undefined,
    },
    {
      key: 'links',
      label: 'Links repaired',
      value: stats.linksRepaired,
      tone: stats.linksRepaired > 0 ? 'sage' : 'default',
      sub:
        stats.calloutsConverted + stats.togglesConverted > 0
          ? `${stats.calloutsConverted} callouts · ${stats.togglesConverted} toggles`
          : undefined,
    },
    {
      key: 'broken',
      label: 'Broken links',
      value: stats.brokenLinksFound,
      tone: stats.brokenLinksFound > 0 ? 'ochre' : 'sage',
      sub: actionableCount > 0 ? `${actionableCount} warnings/errors` : 'All clear',
      clickable: true,
    },
    {
      key: 'assets',
      label: 'Assets',
      value: stats.assetsConsolidated,
      sub:
        stats.collisionsResolved > 0 || stats.longPathsShortened > 0
          ? `${stats.collisionsResolved} dup · ${stats.longPathsShortened} long path`
          : undefined,
    },
    {
      key: 'synced',
      label: 'Synced blocks',
      value: stats.syncedBlocksDeduped,
      sub:
        stats.nestedZipsUnpacked > 0
          ? `${stats.nestedZipsUnpacked} nested ZIP${stats.nestedZipsUnpacked === 1 ? '' : 's'}`
          : undefined,
    },
  ];

  const handleBrokenMetricClick = () => {
    if (onOpenIssuesTab) {
      onOpenIssuesTab();
    } else {
      const firstBroken = issues.find((i) => i.category === 'broken_link') ?? issues[0];
      if (firstBroken) onSelectIssue(firstBroken);
    }
  };

  return (
    <section className="vl-ledger" aria-label="Migration health summary">
      <div className="vl-ledger-row">
        {metrics.map((metric) => {
          const inner = (
            <>
              <span className="vl-ledger-label">{metric.label}</span>
              <span className={`vl-ledger-value tabular-nums is-${metric.tone ?? 'default'}`}>
                {metric.value.toLocaleString('en-US')}
              </span>
              {metric.sub ? <span className="vl-ledger-sub">{metric.sub}</span> : null}
            </>
          );
          if (metric.clickable && (onOpenIssuesTab || issues.length > 0)) {
            return (
              <button
                key={metric.key}
                id={`ledger-metric-${metric.key}`}
                type="button"
                className="vl-ledger-cell is-interactive"
                onClick={handleBrokenMetricClick}
              >
                {inner}
              </button>
            );
          }
          return (
            <div key={metric.key} className="vl-ledger-cell">
              {inner}
            </div>
          );
        })}

        <div className="vl-ledger-cell vl-ledger-meta">
          <span className="vl-ledger-label">Processing time</span>
          <span className="vl-ledger-time tabular-nums">{formatDuration(stats.processingMs)}</span>
          <span className="vl-ledger-sub tabular-nums">
            {stats.totalInputFiles} in → {stats.totalOutputFiles} out
          </span>
        </div>
      </div>
    </section>
  );
}

export function HealthIssuesPanel({ issues, onSelectIssue }: HealthIssuesPanelProps) {
  const [filter, setFilter] = useState<SeverityFilter>('all');

  const counts = useMemo(() => {
    let errors = 0;
    let warnings = 0;
    let info = 0;
    for (const issue of issues) {
      if (issue.severity === 'error') errors += 1;
      else if (issue.severity === 'warning') warnings += 1;
      else info += 1;
    }
    return { total: issues.length, errors, warnings, actionable: errors + warnings, info };
  }, [issues]);

  const filteredIssues = useMemo(() => {
    const list = issues.filter((issue) => {
      if (filter === 'actionable') return issue.severity === 'error' || issue.severity === 'warning';
      if (filter === 'info') return issue.severity === 'info';
      return true;
    });
    const rank = { error: 0, warning: 1, info: 2 };
    return [...list].sort((a, b) => rank[a.severity] - rank[b.severity]);
  }, [issues, filter]);

  return (
    <section className="vl-issues-panel" aria-label="Issues and diagnostics">
      <div className="vl-issues-header">
        <div>
          <h2 className="vl-issues-title">Issues &amp; Diagnostics</h2>
          <p className="vl-issues-desc">
            Click any diagnostic entry to jump directly to the affected file in the inspector.
          </p>
        </div>

        <div className="vl-issue-filters" role="group" aria-label="Filter diagnostics by severity">
          <button
            id="issues-filter-all"
            type="button"
            className={`vl-pill${filter === 'all' ? ' is-active' : ''}`}
            aria-pressed={filter === 'all'}
            onClick={() => setFilter('all')}
          >
            All <span className="vl-pill-count tabular-nums">{counts.total}</span>
          </button>
          <button
            id="issues-filter-actionable"
            type="button"
            className={`vl-pill${filter === 'actionable' ? ' is-active' : ''}`}
            aria-pressed={filter === 'actionable'}
            onClick={() => setFilter('actionable')}
          >
            Warnings / Errors <span className="vl-pill-count tabular-nums">{counts.actionable}</span>
          </button>
          <button
            id="issues-filter-info"
            type="button"
            className={`vl-pill${filter === 'info' ? ' is-active' : ''}`}
            aria-pressed={filter === 'info'}
            onClick={() => setFilter('info')}
          >
            Info <span className="vl-pill-count tabular-nums">{counts.info}</span>
          </button>
        </div>
      </div>

      {filteredIssues.length === 0 ? (
        <div className="vl-issues-empty">
          <CheckCircle2 size={20} strokeWidth={1.75} aria-hidden="true" />
          <p>No diagnostics match this filter.</p>
        </div>
      ) : (
        <div className="vl-issues-table-wrap">
          <table className="vl-issues-table">
            <thead>
              <tr>
                <th scope="col">Severity</th>
                <th scope="col">Category</th>
                <th scope="col">File &amp; Location</th>
                <th scope="col">Diagnostic</th>
                <th scope="col" className="vl-col-action">
                  <span className="sr-only">Open</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredIssues.map((issue) => (
                <tr
                  key={issue.id}
                  id={`issue-row-${issue.id}`}
                  className="vl-issue-row"
                  tabIndex={0}
                  onClick={() => onSelectIssue(issue)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onSelectIssue(issue);
                    }
                  }}
                >
                  <td>
                    <span className={`vl-sev-tag is-${issue.severity}`}>
                      {issue.severity === 'error' ? (
                        <AlertCircle size={12} strokeWidth={2} aria-hidden="true" />
                      ) : issue.severity === 'warning' ? (
                        <AlertTriangle size={12} strokeWidth={2} aria-hidden="true" />
                      ) : (
                        <Info size={12} strokeWidth={2} aria-hidden="true" />
                      )}
                      <span>{issue.severity}</span>
                    </span>
                  </td>
                  <td>
                    <span className="vl-cat-label">{CATEGORY_LABELS[issue.category]}</span>
                  </td>
                  <td className="vl-issue-path-cell">
                    <span className="vl-issue-path">{issue.filePath}</span>
                    {issue.line !== undefined ? (
                      <span className="vl-issue-line tabular-nums">Line {issue.line}</span>
                    ) : null}
                  </td>
                  <td className="vl-issue-msg-cell">
                    <div className="vl-issue-msg">{issue.message}</div>
                    {issue.detail ? <code className="vl-issue-detail">{issue.detail}</code> : null}
                  </td>
                  <td className="vl-col-action">
                    <span className="vl-issue-jump" aria-hidden="true">
                      <ArrowUpRight size={15} strokeWidth={1.75} />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
