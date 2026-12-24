import { useMemo, useState } from 'react';
import { ArrowUpRight, Check, Code2, Copy, Database, Kanban, Table2 } from 'lucide-react';
import type { ColumnSchema, DatabaseRow, ResurrectedDatabase } from '../engine/types';
import { formatCellValue, stripWikiMarkup, summarizeDatabaseTotals } from './helpers';
import './DatabaseInspector.css';

export interface DatabaseInspectorProps {
  databases: ResurrectedDatabase[];
  onOpenRowNote: (row: DatabaseRow) => void;
}

type DbViewMode = 'table' | 'kanban' | 'yaml';

export function DatabaseInspector({ databases, onOpenRowNote }: DatabaseInspectorProps) {
  const [selectedDbId, setSelectedDbId] = useState<string>(databases[0]?.id ?? '');
  const [viewMode, setViewMode] = useState<DbViewMode>('table');
  const [copiedDbId, setCopiedDbId] = useState<string | null>(null);

  const activeDb = useMemo(
    () => databases.find((db) => db.id === selectedDbId) ?? databases[0] ?? null,
    [databases, selectedDbId]
  );

  if (databases.length === 0 || !activeDb) {
    return (
      <section className="vl-db-empty">
        <Database size={26} strokeWidth={1.5} aria-hidden="true" />
        <h3>No Notion CSV databases detected</h3>
        <p>
          When your export includes CSV databases, VaultLift infers column schemas, enriches row notes with YAML
          Properties, and generates Obsidian <code>.base</code> Table, Kanban, and Gallery views here.
        </p>
      </section>
    );
  }

  const effectiveViewMode: DbViewMode =
    viewMode === 'kanban' && !activeDb.kanbanColumn ? 'table' : viewMode;
  const copied = copiedDbId === activeDb.id;

  const nonTitleColumns = activeDb.columns.filter((col) => col.type !== 'title');
  const kanbanCol: ColumnSchema | undefined = activeDb.kanbanColumn
    ? activeDb.columns.find((col) => col.key === activeDb.kanbanColumn)
    : undefined;
  const totals = summarizeDatabaseTotals(activeDb);

  const kanbanGroups: Array<{ label: string; rows: DatabaseRow[] }> = (() => {
    if (!kanbanCol) return [];
    const groups = new Map<string, DatabaseRow[]>();
    for (const option of kanbanCol.options ?? []) {
      groups.set(option, []);
    }
    for (const row of activeDb.rows) {
      const raw = row.properties[kanbanCol.key];
      const label = raw === null || raw === undefined || raw === '' ? 'Unassigned' : String(raw);
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label)!.push(row);
    }
    return Array.from(groups.entries()).map(([label, rows]) => ({ label, rows }));
  })();

  const yamlDisplay = activeDb.baseYaml
    ? activeDb.baseYaml
    : JSON.stringify(
        {
          name: activeDb.name,
          folderPath: activeDb.folderPath,
          sourceCsvPath: activeDb.sourceCsvPath,
          kanbanColumn: activeDb.kanbanColumn ?? null,
          viewsGenerated: activeDb.viewsGenerated,
          columns: activeDb.columns.map(({ key, rawName, type, options }) => ({
            key,
            rawName,
            type,
            ...(options ? { options } : {}),
          })),
        },
        null,
        2
      );

  const handleCopyYaml = async () => {
    try {
      await navigator.clipboard.writeText(yamlDisplay);
      const id = activeDb.id;
      setCopiedDbId(id);
      window.setTimeout(() => {
        setCopiedDbId((prev) => (prev === id ? null : prev));
      }, 1800);
    } catch {
      setCopiedDbId(null);
    }
  };

  return (
    <section className="vl-db-view" aria-label="Resurrected databases">
      <div className="vl-db-topbar">
        <div className="vl-db-selector" role="tablist" aria-label="Select resurrected database">
          {databases.map((db) => {
            const active = db.id === activeDb.id;
            return (
              <button
                key={db.id}
                id={`db-select-${db.id}`}
                type="button"
                role="tab"
                aria-selected={active}
                className={`vl-db-pill${active ? ' is-active' : ''}`}
                onClick={() => setSelectedDbId(db.id)}
              >
                <Database size={14} strokeWidth={1.75} aria-hidden="true" />
                <span>{db.name}</span>
                <span className="vl-db-pill-count tabular-nums">{db.rows.length}</span>
              </button>
            );
          })}
        </div>

        <div className="vl-mode-tabs" role="tablist" aria-label="Database display view">
          <button
            id="db-view-table"
            type="button"
            role="tab"
            aria-selected={effectiveViewMode === 'table'}
            className={`vl-mode-tab vl-db-tab-btn${effectiveViewMode === 'table' ? ' is-active' : ''}`}
            onClick={() => setViewMode('table')}
          >
            <Table2 size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>Table</span>
          </button>

          {kanbanCol ? (
            <button
              id="db-view-kanban"
              type="button"
              role="tab"
              aria-selected={effectiveViewMode === 'kanban'}
              className={`vl-mode-tab vl-db-tab-btn${effectiveViewMode === 'kanban' ? ' is-active' : ''}`}
              onClick={() => setViewMode('kanban')}
            >
              <Kanban size={14} strokeWidth={1.75} aria-hidden="true" />
              <span>Kanban</span>
            </button>
          ) : null}

          <button
            id="db-view-yaml"
            type="button"
            role="tab"
            aria-selected={effectiveViewMode === 'yaml'}
            className={`vl-mode-tab vl-db-tab-btn${effectiveViewMode === 'yaml' ? ' is-active' : ''}`}
            onClick={() => setViewMode('yaml')}
          >
            <Code2 size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>{activeDb.baseYaml ? '.base YAML' : 'Schema'}</span>
          </button>
        </div>
      </div>

      <div className="vl-db-meta">
        <div className="vl-db-meta-left">
          <h2 className="vl-db-name">{activeDb.name}</h2>
          <span className="vl-db-path">{activeDb.baseFilePath ?? activeDb.folderPath}</span>
        </div>
        {totals.length > 0 ? (
          <div className="vl-db-totals tabular-nums">
            {totals.map((total) => (
              <span key={total} className="vl-db-total-chip">
                {total}
              </span>
            ))}
          </div>
        ) : null}
      </div>

      <div className="vl-schema-strip" aria-label="Inferred column schema">
        <span className="vl-schema-label">Schema</span>
        <div className="vl-schema-list">
          {activeDb.columns.map((col) => {
            const isKanban = col.key === activeDb.kanbanColumn;
            return (
              <span key={col.key} className={`vl-schema-chip${isKanban ? ' is-kanban' : ''}`}>
                <span className="vl-schema-raw">{col.rawName}</span>
                {col.rawName !== col.key ? <span className="vl-schema-arrow">→ {col.key}</span> : null}
                <span className={`vl-type-badge is-${col.type}`}>
                  {isKanban ? 'kanban' : col.type.replace('_', ' ')}
                </span>
              </span>
            );
          })}
        </div>
      </div>

      <div className="vl-db-content">
        {effectiveViewMode === 'table' ? (
          <div className="vl-db-table-wrap">
            <table className="vl-db-table">
              <thead>
                <tr>
                  <th scope="col">Title</th>
                  {nonTitleColumns.map((col) => (
                    <th key={col.key} scope="col">
                      {col.rawName}
                    </th>
                  ))}
                  <th scope="col" className="vl-col-action">
                    <span className="sr-only">Open note</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {activeDb.rows.map((row, idx) => (
                  <tr
                    key={`${activeDb.id}-row-${idx}`}
                    id={`db-row-${activeDb.id}-${idx}`}
                    className="vl-db-row"
                    tabIndex={0}
                    onClick={() => onOpenRowNote(row)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        onOpenRowNote(row);
                      }
                    }}
                  >
                    <td className="vl-db-title-cell">
                      <span className="vl-db-row-title">{row.title}</span>
                      {row.wasStubCreated ? <span className="vl-stub-badge">stub</span> : null}
                    </td>
                    {nonTitleColumns.map((col) => {
                      const val = row.properties[col.key];
                      if (col.type === 'multi_select' || col.type === 'relation') {
                        const list = Array.isArray(val) ? val : [];
                        return (
                          <td key={col.key}>
                            {list.length > 0 ? (
                              <div className="vl-cell-tags">
                                {list.map((item, iIdx) => (
                                  <span
                                    key={`${col.key}-${iIdx}`}
                                    className={`vl-cell-tag${col.type === 'relation' ? ' is-rel' : ''}`}
                                  >
                                    {stripWikiMarkup(item)}
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <span className="vl-cell-empty">—</span>
                            )}
                          </td>
                        );
                      }
                      if (col.type === 'checkbox') {
                        const checked = val === true;
                        return (
                          <td key={col.key}>
                            <span className={`vl-fm-bool ${checked ? 'is-true' : 'is-false'}`}>
                              {checked ? 'Yes' : 'No'}
                            </span>
                          </td>
                        );
                      }
                      if (col.type === 'select') {
                        return (
                          <td key={col.key}>
                            {val ? <span className="vl-cell-select">{String(val)}</span> : <span className="vl-cell-empty">—</span>}
                          </td>
                        );
                      }
                      return (
                        <td
                          key={col.key}
                          className={
                            col.type === 'currency' || col.type === 'number' || col.type === 'percent' || col.type === 'date'
                              ? 'tabular-nums vl-cell-mono'
                              : undefined
                          }
                        >
                          {formatCellValue(val, col)}
                        </td>
                      );
                    })}
                    <td className="vl-col-action">
                      <span className="vl-issue-jump" aria-hidden="true">
                        <ArrowUpRight size={14} strokeWidth={1.75} />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : effectiveViewMode === 'kanban' && kanbanCol ? (
          <div className="vl-kanban-board" role="region" aria-label={`Kanban board grouped by ${kanbanCol.rawName}`}>
            {kanbanGroups.map((group) => {
              const lower = group.label.toLowerCase();
              const tone =
                /done|complete|ship|finish|closed|archive/.test(lower)
                  ? 'is-done'
                  : /progress|active|doing|working|build/.test(lower)
                    ? 'is-progress'
                    : /review|qa|test|block|hold|wait/.test(lower)
                      ? 'is-review'
                      : 'is-planned';
              return (
              <div key={group.label} className={`vl-kanban-col ${tone}`}>
                <div className="vl-kanban-col-head">
                  <span className="vl-kanban-col-title">
                    <span className={`vl-kanban-dot ${tone}`} aria-hidden="true" />
                    {group.label}
                  </span>
                  <span className="vl-kanban-col-count tabular-nums">{group.rows.length}</span>
                </div>
                <div className="vl-kanban-cards">
                  {group.rows.length === 0 ? (
                    <div className="vl-kanban-empty">No items</div>
                  ) : (
                    group.rows.map((row, idx) => (
                      <button
                        key={`${group.label}-${idx}`}
                        id={`kanban-card-${activeDb.id}-${group.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${idx}`}
                        type="button"
                        className="vl-kanban-card"
                        onClick={() => onOpenRowNote(row)}
                      >
                        <div className="vl-kanban-card-top">
                          <span className="vl-kanban-card-title">{row.title}</span>
                          {row.wasStubCreated ? <span className="vl-stub-badge">stub</span> : null}
                        </div>
                        <div className="vl-kanban-card-props">
                          {nonTitleColumns
                            .filter((col) => col.key !== kanbanCol.key)
                            .slice(0, 3)
                            .map((col) => {
                              const val = row.properties[col.key];
                              if (val === null || val === undefined || val === '' || (Array.isArray(val) && val.length === 0)) {
                                return null;
                              }
                              const display = Array.isArray(val)
                                ? val.map(stripWikiMarkup).join(', ')
                                : formatCellValue(val, col);
                              return (
                                <div key={col.key} className="vl-kanban-prop">
                                  <span className="vl-kanban-prop-key">{col.rawName}</span>
                                  <span className="vl-kanban-prop-val tabular-nums">{display}</span>
                                </div>
                              );
                            })}
                        </div>
                      </button>
                    ))
                  )}
                </div>
              </div>
              );
            })}
          </div>
        ) : (
          <div className="vl-yaml-wrap">
            <div className="vl-yaml-head">
              <span className="vl-yaml-title">
                {activeDb.baseYaml
                  ? `${activeDb.baseFilePath ?? `${activeDb.name}.base`} — Obsidian native Base YAML`
                  : `${activeDb.name} — Inferred JSON schema (switch to Obsidian preset for .base YAML)`}
              </span>
              <button
                id="db-copy-yaml-btn"
                type="button"
                className="vl-btn vl-btn-ghost"
                onClick={handleCopyYaml}
              >
                {copied ? <Check size={14} strokeWidth={2} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.75} aria-hidden="true" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <pre className="vl-yaml-pre">
              <code>{yamlDisplay}</code>
            </pre>
          </div>
        )}
      </div>
    </section>
  );
}
