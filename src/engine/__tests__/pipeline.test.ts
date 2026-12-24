import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { load } from 'js-yaml';
import { runMigration } from '../pipeline';
import { DEFAULT_OPTIONS_BY_PRESET, type MigrationResult, type ProcessedFile } from '../types';
import { createSampleNotionZip } from '../../demo/sampleNotionExport';

interface BaseViewDef {
  type: string;
  name: string;
  order?: string[];
  summaries?: Record<string, string>;
  groupBy?: { property: string; direction: string };
  groupOrder?: string[];
}

interface ParsedBaseYaml {
  filters?: Record<string, unknown>;
  properties?: Record<string, { displayName?: string }>;
  views?: BaseViewDef[];
}

function splitFrontmatter(markdown: string): { frontmatter: Record<string, unknown>; body: string } {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  expect(match, 'Expected markdown note to begin with YAML frontmatter block').not.toBeNull();
  const parsed = load(match![1]) as Record<string, unknown>;
  return { frontmatter: parsed, body: match![2] };
}

function findFileByBasename(files: ProcessedFile[], basename: string): ProcessedFile | undefined {
  return files.find((f) => f.outputPath.split('/').pop() === basename);
}

function hasPngSignature(bytes: Uint8Array | undefined): boolean {
  if (!bytes || bytes.length < 8) return false;
  return (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  );
}

describe('VaultLift migration pipeline', () => {
  it('unpacks nested ZIPs, filters macOS noise, and prefers _all.csv over partial duplicates', async () => {
    const sample = await createSampleNotionZip();
    const result = await runMigration(
      sample.bytes,
      sample.filename,
      DEFAULT_OPTIONS_BY_PRESET.obsidian,
    );

    expect(result.stats.nestedZipsUnpacked).toBeGreaterThanOrEqual(1);
    expect(result.stats.databasesResurrected).toBe(2);

    const outputPaths = result.files.map((f) => f.outputPath);
    expect(outputPaths.some((p) => p.includes('__MACOSX'))).toBe(false);
    expect(outputPaths.some((p) => p.endsWith('.DS_Store'))).toBe(false);

    const dupCsvIssues = result.issues.filter((i) => i.category === 'duplicate_csv');
    expect(dupCsvIssues.length).toBeGreaterThanOrEqual(1);

    const projectsDb = result.databases.find((db) => db.name === 'Projects');
    const tasksDb = result.databases.find((db) => db.name === 'Tasks');
    expect(projectsDb).toBeDefined();
    expect(tasksDb).toBeDefined();
    expect(projectsDb!.rows).toHaveLength(5);
    expect(tasksDb!.rows).toHaveLength(8);
  });

  it('strips UUIDs, resolves duplicate filename collisions, and truncates long Windows paths', async () => {
    const sample = await createSampleNotionZip();
    const options = DEFAULT_OPTIONS_BY_PRESET.obsidian;
    const result = await runMigration(sample.bytes, sample.filename, options);

    expect(result.stats.uuidsStripped).toBeGreaterThan(0);

    const uuidRegex = /[0-9a-f]{32}/i;
    for (const file of result.files) {
      expect(uuidRegex.test(file.outputPath), `Unexpected UUID in ${file.outputPath}`).toBe(false);
      expect(
        file.outputPath.length,
        `Path exceeds maxPathLength (${options.maxPathLength}): ${file.outputPath}`,
      ).toBeLessThanOrEqual(options.maxPathLength);
    }

    const weeklySync1 = findFileByBasename(result.files, 'Weekly Sync.md');
    const weeklySync2 = findFileByBasename(result.files, 'Weekly Sync (2).md');
    expect(weeklySync1).toBeDefined();
    expect(weeklySync2).toBeDefined();
    expect(result.stats.collisionsResolved).toBeGreaterThanOrEqual(1);
    expect(result.issues.some((i) => i.category === 'collision')).toBe(true);

    expect(result.stats.longPathsShortened).toBeGreaterThanOrEqual(1);
    expect(result.issues.some((i) => i.category === 'long_path')).toBe(true);
  });

  it('infers database column schemas and coerces typed row values accurately', async () => {
    const sample = await createSampleNotionZip();
    const result = await runMigration(
      sample.bytes,
      sample.filename,
      DEFAULT_OPTIONS_BY_PRESET.obsidian,
    );

    const projectsDb = result.databases.find((db) => db.name === 'Projects')!;
    const colByKey = new Map(projectsDb.columns.map((c) => [c.key, c]));

    expect(colByKey.get('status')?.type).toBe('select');
    expect(colByKey.get('status')?.isKanbanCandidate).toBe(true);
    expect(projectsDb.kanbanColumn).toBe('status');

    // Verify logical Kanban column progression
    const statusOptions = colByKey.get('status')?.options ?? [];
    expect(statusOptions).toContain('Planned');
    expect(statusOptions).toContain('In Progress');
    expect(statusOptions).toContain('In Review');
    expect(statusOptions).toContain('Done');
    expect(statusOptions.indexOf('Planned')).toBeLessThan(statusOptions.indexOf('In Progress'));
    expect(statusOptions.indexOf('In Progress')).toBeLessThan(statusOptions.indexOf('In Review'));
    expect(statusOptions.indexOf('In Review')).toBeLessThan(statusOptions.indexOf('Done'));

    expect(colByKey.get('budget')?.type).toBe('currency');
    expect(colByKey.get('budget')?.currencySymbol).toBe('$');
    expect(colByKey.get('launch_date')?.type).toBe('date');
    expect(colByKey.get('active')?.type).toBe('checkbox');
    expect(colByKey.get('tags')?.type).toBe('multi_select');
    expect(colByKey.get('owner_email')?.type).toBe('email');
    expect(colByKey.get('related_tasks')?.type).toBe('relation');

    const mobileRow = projectsDb.rows.find((r) => r.title === 'Q1 Mobile Refresh')!;
    expect(mobileRow.properties.budget).toBe(45000);
    expect(mobileRow.properties.launch_date).toBe('2027-03-15');
    expect(mobileRow.properties.active).toBe(true);
    expect(mobileRow.properties.tags).toEqual(['Mobile', 'Growth']);
    expect(Array.isArray(mobileRow.properties.related_tasks)).toBe(true);
    const rels = mobileRow.properties.related_tasks as string[];
    expect(rels.some((r) => r.includes('Redesign Navigation Shell'))).toBe(true);
    expect(rels.some((r) => r.includes('Audit Gesture Latency'))).toBe(true);

    const apiRow = projectsDb.rows.find((r) => r.title === 'API Rate Limiter')!;
    expect(apiRow.properties.active).toBe(false);
    expect(apiRow.properties.budget).toBe(64000);
  });

  it('generates valid Obsidian .base YAML with filters, properties, table summaries, kanban, and cards views', async () => {
    const sample = await createSampleNotionZip();
    const result = await runMigration(
      sample.bytes,
      sample.filename,
      DEFAULT_OPTIONS_BY_PRESET.obsidian,
    );

    const projectsDb = result.databases.find((db) => db.name === 'Projects')!;
    expect(projectsDb.baseFilePath).toBeDefined();
    expect(projectsDb.baseFilePath!.endsWith('.base')).toBe(true);
    expect(projectsDb.baseYaml).toBeDefined();

    const baseFile = result.files.find((f) => f.outputPath === projectsDb.baseFilePath);
    expect(baseFile).toBeDefined();
    expect(baseFile!.kind).toBe('base');

    const parsed = load(baseFile!.outputContent!) as ParsedBaseYaml;
    expect(parsed.filters).toBeDefined();
    expect(parsed.properties).toBeDefined();
    expect(parsed.properties!.budget?.displayName).toBe('Budget');
    expect(parsed.properties!.status?.displayName).toBe('Status');
    expect(Array.isArray(parsed.views)).toBe(true);

    const tableView = parsed.views!.find((v) => v.type === 'table');
    expect(tableView).toBeDefined();
    expect(tableView!.summaries?.budget).toBe('Sum');
    expect(tableView!.summaries?.active).toBe('Checked');

    const kanbanView = parsed.views!.find((v) => v.type === 'kanban');
    expect(kanbanView).toBeDefined();
    expect(kanbanView!.groupBy?.property).toBe('note.status');
    expect(kanbanView!.groupOrder).toEqual(
      expect.arrayContaining(['Planned', 'In Progress', 'In Review', 'Done']),
    );

    const cardsView = parsed.views!.find((v) => v.type === 'cards');
    expect(cardsView).toBeDefined();
    expect(result.stats.baseViewsCreated).toBeGreaterThanOrEqual(6);
  });

  it('strips duplicate Notion top-property blocks, injects YAML frontmatter, and creates CSV-only stub notes', async () => {
    const sample = await createSampleNotionZip();
    const result = await runMigration(
      sample.bytes,
      sample.filename,
      DEFAULT_OPTIONS_BY_PRESET.obsidian,
    );

    const mobileNote = findFileByBasename(result.files, 'Q1 Mobile Refresh.md')!;
    expect(mobileNote).toBeDefined();
    expect(mobileNote.outputContent).toBeDefined();

    const { frontmatter, body } = splitFrontmatter(mobileNote.outputContent!);
    expect(frontmatter.status).toBe('In Progress');
    expect(frontmatter.budget).toBe(45000);
    expect(frontmatter.launch_date).toBe('2027-03-15');
    expect(frontmatter.active).toBe(true);
    expect(frontmatter.tags).toEqual(['Mobile', 'Growth']);

    // Duplicate Notion top-of-file property lines must be stripped from the body
    expect(body).not.toMatch(/^Budget:\s*\$45,000$/m);
    expect(body).not.toMatch(/^Owner Email:\s*maya\.lin@acmeproduct\.io$/m);

    // CSV-only row "Verify Webhook Retries" gets a stub note with frontmatter
    expect(result.stats.stubNotesCreated).toBe(1);
    const stubIssues = result.issues.filter((i) => i.category === 'database_stub');
    expect(stubIssues).toHaveLength(1);
    expect(stubIssues[0].message).toContain('Verify Webhook Retries');

    const stubFile = findFileByBasename(result.files, 'Verify Webhook Retries.md');
    expect(stubFile).toBeDefined();
    expect(stubFile!.isGenerated).toBe(true);
    const stubParsed = splitFrontmatter(stubFile!.outputContent!);
    expect(stubParsed.frontmatter.status).toBe('In Progress');
    expect(stubParsed.frontmatter.estimate).toBe(3);
  });

  it('rewrites internal links per preset style, preserves relation wikilinks, and flags broken links with exact line numbers', async () => {
    const sample = await createSampleNotionZip();
    const obsidianRes = await runMigration(
      sample.bytes,
      sample.filename,
      DEFAULT_OPTIONS_BY_PRESET.obsidian,
    );
    const markdownRes = await runMigration(
      sample.bytes,
      sample.filename,
      DEFAULT_OPTIONS_BY_PRESET.markdown,
    );

    const obsMobile = findFileByBasename(obsidianRes.files, 'Q1 Mobile Refresh.md')!;
    expect(obsMobile.outputContent).toContain('[[Design System Audit]]');
    const obsMobileFm = splitFrontmatter(obsMobile.outputContent!).frontmatter;
    expect(JSON.stringify(obsMobileFm.related_tasks)).toContain('[[Redesign Navigation Shell');

    const mdMobile = findFileByBasename(markdownRes.files, 'Q1 Mobile Refresh.md')!;
    expect(mdMobile.outputContent).toMatch(
      /\[Design System Audit\]\([^)]*Design(?:%20|\s)System(?:%20|\s)Audit\.md\)/,
    );
    expect(mdMobile.outputContent).not.toContain('[[Design System Audit]]');

    expect(obsidianRes.stats.linksRepaired).toBeGreaterThanOrEqual(5);
    expect(obsidianRes.stats.brokenLinksFound).toBeGreaterThanOrEqual(1);

    const brokenArchiveIssue = obsidianRes.issues.find(
      (i) =>
        i.category === 'broken_link' &&
        (i.detail?.includes('Archive') || i.message.includes('Archive')),
    );
    expect(brokenArchiveIssue).toBeDefined();
    expect(brokenArchiveIssue!.line).toBe(11);
  });

  it('converts <aside> callouts to Obsidian callout syntax and <details> toggles according to preset', async () => {
    const sample = await createSampleNotionZip();
    const obsidianRes = await runMigration(
      sample.bytes,
      sample.filename,
      DEFAULT_OPTIONS_BY_PRESET.obsidian,
    );
    const markdownRes = await runMigration(
      sample.bytes,
      sample.filename,
      DEFAULT_OPTIONS_BY_PRESET.markdown,
    );

    expect(obsidianRes.stats.calloutsConverted).toBeGreaterThanOrEqual(5);
    expect(obsidianRes.stats.togglesConverted).toBeGreaterThanOrEqual(3);

    const obsHome = findFileByBasename(obsidianRes.files, 'Workspace Home.md')!;
    expect(obsHome.outputContent).toContain('> [!tip]');
    expect(obsHome.outputContent).toContain('> [!abstract]- Migration notes');
    expect(obsHome.outputContent).not.toContain('<aside>');
    expect(obsHome.outputContent).not.toContain('<details>');

    const obsBilling = findFileByBasename(obsidianRes.files, 'Billing v2 Migration.md')!;
    expect(obsBilling.outputContent).toContain('> [!warning]');

    const obsDesign = findFileByBasename(obsidianRes.files, 'Design System Audit.md')!;
    expect(obsDesign.outputContent).toContain('> [!info]');

    const obsApi = findFileByBasename(obsidianRes.files, 'API Rate Limiter.md')!;
    expect(obsApi.outputContent).toContain('> [!success]');

    // Markdown preset keeps convertToggles: false
    const mdHome = findFileByBasename(markdownRes.files, 'Workspace Home.md')!;
    expect(mdHome.outputContent).toContain('> [!tip]');
    expect(mdHome.outputContent).toContain('<details>');
  });

  it('deduplicates identical multi-line synced blocks across Team Handbook notes', async () => {
    const sample = await createSampleNotionZip();
    const result = await runMigration(
      sample.bytes,
      sample.filename,
      DEFAULT_OPTIONS_BY_PRESET.obsidian,
    );

    expect(result.stats.syncedBlocksDeduped).toBeGreaterThanOrEqual(2);
    const syncedIssues = result.issues.filter((i) => i.category === 'synced_block');
    expect(syncedIssues.length).toBeGreaterThanOrEqual(2);

    const handbookNotes = [
      findFileByBasename(result.files, 'Engineering Onboarding.md')!,
      findFileByBasename(result.files, 'Release Checklist.md')!,
      findFileByBasename(result.files, 'On-Call Runbook.md')!,
    ];

    const canonicalCount = handbookNotes.filter((n) =>
      /[ \t]\^sync-[a-z0-9]{6}\b/i.test(n.outputContent ?? ''),
    ).length;
    const transcludedCount = handbookNotes.filter((n) =>
      /!\[\[[^\]]+#\^sync-[a-z0-9]{6}\]\]/i.test(n.outputContent ?? ''),
    ).length;

    expect(canonicalCount).toBe(1);
    expect(transcludedCount).toBe(2);
  });

  it('consolidates both distinct Untitled.png assets into assets/ without overwriting', async () => {
    const sample = await createSampleNotionZip();
    const result = await runMigration(
      sample.bytes,
      sample.filename,
      DEFAULT_OPTIONS_BY_PRESET.obsidian,
    );

    expect(result.stats.assetsConsolidated).toBeGreaterThanOrEqual(2);
    const assetFiles = result.files.filter(
      (f) => f.kind === 'asset' && f.outputPath.startsWith('assets/'),
    );
    expect(assetFiles).toHaveLength(2);

    const uniquePaths = new Set(assetFiles.map((a) => a.outputPath));
    expect(uniquePaths.size).toBe(2);

    for (const asset of assetFiles) {
      expect(hasPngSignature(asset.bytes), `Invalid PNG signature for ${asset.outputPath}`).toBe(
        true,
      );
    }
    expect(assetFiles[0].bytes!.length).not.toBe(assetFiles[1].bytes!.length);

    expect(result.issues.some((i) => i.category === 'asset_renamed')).toBe(true);
  });

  it('produces valid preset-specific outputs and an openable ZIP matching file count', async () => {
    const sample = await createSampleNotionZip();

    const obsidianRes = await runMigration(
      sample.bytes,
      sample.filename,
      DEFAULT_OPTIONS_BY_PRESET.obsidian,
    );
    const markdownRes = await runMigration(
      sample.bytes,
      sample.filename,
      DEFAULT_OPTIONS_BY_PRESET.markdown,
    );
    const llmRes = await runMigration(sample.bytes, sample.filename, DEFAULT_OPTIONS_BY_PRESET.llm);

    // Obsidian has .base files
    expect(obsidianRes.files.some((f) => f.outputPath.endsWith('.base'))).toBe(true);
    expect(obsidianRes.files.some((f) => f.outputPath === 'databases.json')).toBe(false);

    // Markdown has GFM table notes and no .base files
    expect(markdownRes.files.some((f) => f.outputPath.endsWith('.base'))).toBe(false);
    const mdDbTables = markdownRes.databases.filter((d) =>
      d.viewsGenerated.includes('markdown_table'),
    );
    expect(mdDbTables).toHaveLength(2);
    const mdTableFile = markdownRes.files.find(
      (f) => f.isGenerated && f.kind === 'markdown' && /\|[\s:]*---/.test(f.outputContent ?? ''),
    );
    expect(mdTableFile).toBeDefined();

    // LLM has databases.json manifest + _index.md and no .base files
    expect(llmRes.files.some((f) => f.outputPath.endsWith('.base'))).toBe(false);
    const dbManifest = llmRes.files.find((f) => f.outputPath === 'databases.json');
    expect(dbManifest).toBeDefined();
    const parsedManifest = JSON.parse(dbManifest!.outputContent!) as { databases?: unknown[] } | unknown[];
    const dbList = Array.isArray(parsedManifest) ? parsedManifest : parsedManifest.databases;
    expect(Array.isArray(dbList)).toBe(true);
    expect(dbList).toHaveLength(2);

    const indexFile = llmRes.files.find((f) => f.outputPath === '_index.md');
    expect(indexFile).toBeDefined();

    // Verify output ZIPs open cleanly and match exact file count across all presets
    const allResults: MigrationResult[] = [obsidianRes, markdownRes, llmRes];
    for (const res of allResults) {
      const opened = await JSZip.loadAsync(res.outputZipBytes);
      const zipFiles = Object.values(opened.files).filter((entry) => !entry.dir);
      expect(zipFiles).toHaveLength(res.files.length);
      expect(res.stats.totalOutputFiles).toBe(res.files.length);
    }
  });

  it('re-runs identically on the same Uint8Array without mutating the source buffer', async () => {
    const sample = await createSampleNotionZip();
    const snapshot = sample.bytes.slice();

    const first = await runMigration(
      sample.bytes,
      sample.filename,
      DEFAULT_OPTIONS_BY_PRESET.obsidian,
    );
    expect(Array.from(sample.bytes)).toEqual(Array.from(snapshot));

    const second = await runMigration(
      sample.bytes,
      sample.filename,
      DEFAULT_OPTIONS_BY_PRESET.obsidian,
    );
    expect(Array.from(sample.bytes)).toEqual(Array.from(snapshot));

    expect(second.files.map((f) => f.outputPath).sort()).toEqual(
      first.files.map((f) => f.outputPath).sort(),
    );
    expect(second.databases.length).toBe(first.databases.length);
    expect(second.issues.length).toBe(first.issues.length);

    const stripTiming = (r: MigrationResult) => ({ ...r.stats, processingMs: 0 });
    expect(stripTiming(second)).toEqual(stripTiming(first));
  });
});
