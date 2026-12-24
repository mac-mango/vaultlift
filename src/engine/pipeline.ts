import JSZip from 'jszip';
import {
  generateLlmDbManifest,
  generateMarkdownDbTable,
  generateObsidianBaseYaml,
} from './baseGenerator';
import { parseCsv } from './csvParser';
import { injectFrontmatter, stripNotionTopProperties } from './frontmatter';
import {
  cleanMarkdownContent,
  dedupeSyncedBlocks,
  type NoteForDedup,
} from './markdownCleaner';
import {
  coerceRowProperties,
  inferDatabaseSchema,
  type RelationResolver,
} from './schemaInferrer';
import type {
  ColumnSchema,
  DatabaseRow,
  HealthIssue,
  HealthStats,
  MigrationOptions,
  MigrationResult,
  ProcessedFile,
  ProgressUpdate,
  RawZipEntry,
  ResurrectedDatabase,
} from './types';
import {
  getPosixBase,
  getPosixDir,
  isAssetEntry,
  isCsvPath,
  isMarkdownPath,
  joinPosix,
  PathMapper,
  sanitizeSegment,
  splitStemAndExt,
  stripNotionUuidFromSegment,
} from './uuidMapper';
import { loadNotionZip } from './zipLoader';

const utf8Encoder = new TextEncoder();

interface CsvGroupItem {
  entry: RawZipEntry;
  parentDir: string;
  cleanName: string;
  uuid?: string;
  isAllCsvSuffix: boolean;
}

interface PendingDatabase {
  id: string;
  name: string;
  uuid?: string;
  parentDirOrig: string;
  parentDirClean: string;
  sourceCsvPath: string;
  skippedCsvPaths: string[];
  folderPath: string;
  matchedOrigFolder: string | null;
  headers: string[];
  rawRows: Record<string, string>[];
  columns: ColumnSchema[];
  kanbanColumn?: string;
  titleColumnName: string;
  baseFilePath?: string;
  rowBindings: Array<{
    title: string;
    rawRow: Record<string, string>;
    outputPath: string;
    originalPath?: string;
    wasStubCreated: boolean;
  }>;
}

interface EnrichedNoteMeta {
  properties: Record<string, string | number | boolean | string[] | null>;
  knownHeaders: string[];
  databaseId: string;
  wasStubCreated: boolean;
}

interface WorkingMarkdownNote {
  id: string;
  originalPath?: string;
  outputPath: string;
  title: string;
  originalContent: string;
  body: string;
  isGenerated: boolean;
  databaseId?: string;
  wasUuidStripped: boolean;
  changes: string[];
  linkedBasePaths: string[];
}

function normalizeMatchKey(value: string): string {
  return sanitizeSegment(value, '')
    .toLowerCase()
    .replace(/[\s\-_]+/g, ' ')
    .trim();
}

function pickKanbanColumn(columns: ColumnSchema[]): string | undefined {
  const candidates = columns.filter((col) => col.isKanbanCandidate);
  if (candidates.length === 0) return undefined;

  const preferred = candidates.find((col) =>
    /\b(?:status|stage|state|phase)\b/i.test(col.rawName),
  );
  return (preferred ?? candidates[0]).key;
}

function deduplicateCsvEntries(
  csvEntries: RawZipEntry[],
  issues: HealthIssue[],
): Array<{ winner: CsvGroupItem; skipped: CsvGroupItem[] }> {
  const groups = new Map<string, CsvGroupItem[]>();

  for (const entry of csvEntries) {
    const parentDir = getPosixDir(entry.path);
    const stripped = stripNotionUuidFromSegment(getPosixBase(entry.path), true);
    const cleanName = splitStemAndExt(stripped.cleanName).stem;
    const groupKey = `${parentDir.toLowerCase()}::${stripped.uuid ?? cleanName.toLowerCase()}`;

    const item: CsvGroupItem = {
      entry,
      parentDir,
      cleanName,
      uuid: stripped.uuid,
      isAllCsvSuffix: stripped.isAllCsvSuffix,
    };
    const bucket = groups.get(groupKey) ?? [];
    bucket.push(item);
    groups.set(groupKey, bucket);
  }

  const results: Array<{ winner: CsvGroupItem; skipped: CsvGroupItem[] }> = [];
  let dupSeq = 0;

  for (const items of groups.values()) {
    items.sort((a, b) => {
      if (a.isAllCsvSuffix !== b.isAllCsvSuffix) {
        return a.isAllCsvSuffix ? -1 : 1;
      }
      if (a.entry.size !== b.entry.size) {
        return b.entry.size - a.entry.size;
      }
      return a.entry.path.localeCompare(b.entry.path);
    });

    const winner = items[0];
    const skipped = items.slice(1);
    for (const loser of skipped) {
      dupSeq += 1;
      issues.push({
        id: `dup-csv-${dupSeq}`,
        severity: 'info',
        category: 'duplicate_csv',
        filePath: loser.entry.path,
        message: winner.isAllCsvSuffix
          ? `Skipped partial CSV in favor of complete export "${getPosixBase(winner.entry.path)}"`
          : `Skipped duplicate CSV in favor of "${getPosixBase(winner.entry.path)}"`,
        detail: winner.entry.path,
      });
    }
    results.push({ winner, skipped });
  }

  results.sort((a, b) => a.winner.entry.path.localeCompare(b.winner.entry.path));
  return results;
}

function findSiblingDatabaseFolder(
  csvItem: CsvGroupItem,
  allDirs: string[],
): string | null {
  const candidates = allDirs.filter((dir) => getPosixDir(dir) === csvItem.parentDir);
  if (csvItem.uuid) {
    const byUuid = candidates.find((dir) => {
      const stripped = stripNotionUuidFromSegment(getPosixBase(dir), false);
      return stripped.uuid === csvItem.uuid;
    });
    if (byUuid) return byUuid;
  }

  const targetNorm = normalizeMatchKey(csvItem.cleanName);
  const byName = candidates.find((dir) => {
    const stripped = stripNotionUuidFromSegment(getPosixBase(dir), false);
    return normalizeMatchKey(stripped.cleanName) === targetNorm;
  });
  return byName ?? null;
}

function buildLlmIndexMarkdown(
  sourceName: string,
  databases: ResurrectedDatabase[],
  files: ProcessedFile[],
): string {
  const lines: string[] = [
    '# Workspace Index',
    '',
    `Source export: \`${sourceName}\``,
    '',
  ];

  const markdownNotes = files.filter((f) => f.kind === 'markdown');
  const assets = files.filter((f) => f.kind === 'asset');

  lines.push('## Summary');
  lines.push('');
  lines.push(`- Notes: ${markdownNotes.length}`);
  lines.push(`- Databases: ${databases.length}`);
  lines.push(`- Assets: ${assets.length}`);
  lines.push('');

  if (databases.length > 0) {
    lines.push('## Databases');
    lines.push('');
    for (const db of databases) {
      const cols = db.columns.map((c) => `\`${c.key}\` (${c.type})`).join(', ');
      lines.push(`### ${db.name}`);
      lines.push('');
      lines.push(`- Folder: \`${db.folderPath}\``);
      lines.push(`- Rows: ${db.rows.length}`);
      lines.push(`- Schema: ${cols}`);
      lines.push('- Manifest: `databases.json`');
      lines.push('');
    }
  }

  lines.push('## Notes');
  lines.push('');
  const byFolder = new Map<string, ProcessedFile[]>();
  for (const file of markdownNotes) {
    const dir = getPosixDir(file.outputPath) || '(root)';
    const bucket = byFolder.get(dir) ?? [];
    bucket.push(file);
    byFolder.set(dir, bucket);
  }

  const sortedFolders = [...byFolder.keys()].sort((a, b) => a.localeCompare(b));
  for (const folder of sortedFolders) {
    lines.push(`### ${folder}`);
    lines.push('');
    const items = byFolder.get(folder)!.sort((a, b) => a.outputPath.localeCompare(b.outputPath));
    for (const item of items) {
      const title = splitStemAndExt(getPosixBase(item.outputPath)).stem;
      const encoded = item.outputPath.replace(/ /g, '%20');
      const stubNote = item.changes.includes('Stub note created from CSV') ? ' *(stub)*' : '';
      lines.push(`- [${title}](${encoded})${stubNote}`);
    }
    lines.push('');
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

function byteSize(text: string): number {
  return utf8Encoder.encode(text).byteLength;
}

export async function runMigration(
  zipBytes: Uint8Array,
  sourceName: string,
  options: MigrationOptions,
  onProgress?: (update: ProgressUpdate) => void,
): Promise<MigrationResult> {
  const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const emit = (update: ProgressUpdate) => {
    onProgress?.(update);
  };

  // Stage 1: Unpacking
  emit({
    stage: 'unpacking',
    percent: 10,
    message: 'Unpacking Notion export archive...',
  });
  const loaded = await loadNotionZip(zipBytes);
  const fileEntries = loaded.entries.filter((e) => !e.isDir);
  const totalInputFiles = fileEntries.length;

  // Stage 2: Indexing
  emit({
    stage: 'indexing',
    percent: 25,
    message: `Indexing ${totalInputFiles} files and stripping Notion UUIDs...`,
    totalCount: totalInputFiles,
  });

  const issues: HealthIssue[] = [];
  const csvEntries: RawZipEntry[] = [];
  const mdEntries: RawZipEntry[] = [];
  const assetEntries: RawZipEntry[] = [];
  const otherEntries: RawZipEntry[] = [];
  const allDirsSet = new Set<string>();

  for (const entry of fileEntries) {
    const parts = entry.path.split('/');
    for (let i = 1; i < parts.length; i++) {
      allDirsSet.add(parts.slice(0, i).join('/'));
    }

    if (isMarkdownPath(entry.path)) {
      mdEntries.push(entry);
    } else if (isCsvPath(entry.path)) {
      csvEntries.push(entry);
    } else if (isAssetEntry(entry)) {
      assetEntries.push(entry);
    } else {
      otherEntries.push(entry);
    }
  }

  const allDirs = [...allDirsSet].sort((a, b) => a.localeCompare(b));
  const canonicalCsvGroups = deduplicateCsvEntries(csvEntries, issues);
  const mapper = new PathMapper(fileEntries, options);

  // Stage 3: Databases (two passes so cross-database relations resolve to stubs too)
  emit({
    stage: 'databases',
    percent: 45,
    message: `Resurrecting ${canonicalCsvGroups.length} database${canonicalCsvGroups.length === 1 ? '' : 's'}...`,
    totalCount: canonicalCsvGroups.length,
  });

  const pendingDatabases: PendingDatabase[] = [];
  const stubNotes: WorkingMarkdownNote[] = [];
  const enrichedByOutputPath = new Map<string, EnrichedNoteMeta>();
  const generatedFiles: ProcessedFile[] = [];
  let stubNotesCreated = 0;
  let stubIssueSeq = 0;

  for (let dbIdx = 0; dbIdx < canonicalCsvGroups.length; dbIdx++) {
    const { winner, skipped } = canonicalCsvGroups[dbIdx];
    const parsed = parseCsv(winner.entry.text ?? '');
    if (parsed.headers.length === 0) continue;

    const matchedOrigFolder = findSiblingDatabaseFolder(winner, allDirs);
    const parentDirClean = winner.parentDir ? mapper.getDatabaseFolder(winner.parentDir) : '';
    const cleanDbName = sanitizeSegment(winner.cleanName, `Database ${dbIdx + 1}`);
    const folderPath = matchedOrigFolder
      ? mapper.getDatabaseFolder(matchedOrigFolder)
      : joinPosix(parentDirClean, cleanDbName);

    const columns = inferDatabaseSchema(parsed.headers, parsed.rows);
    const kanbanColumn = pickKanbanColumn(columns);
    const titleColumnName =
      columns.find((c) => c.type === 'title')?.rawName ?? parsed.headers[0];
    const dbId = `db-${dbIdx + 1}`;

    // Gather direct markdown children inside the sibling database folder.
    const folderMdEntries = matchedOrigFolder
      ? mdEntries.filter((e) => getPosixDir(e.path) === matchedOrigFolder)
      : [];
    const folderMdMapped = folderMdEntries
      .map((entry) => ({
        entry,
        mapped: mapper.getMarkdownEntry(entry.path)!,
        normTitle: normalizeMatchKey(
          stripNotionUuidFromSegment(getPosixBase(entry.path), true).cleanName.replace(/\.md$/i, ''),
        ),
        mappedNormTitle: normalizeMatchKey(mapper.getMarkdownEntry(entry.path)!.title),
      }))
      .filter((item) => Boolean(item.mapped));

    const matchedOrigPaths = new Set<string>();
    const rowBindings: PendingDatabase['rowBindings'] = [];

    for (let rIdx = 0; rIdx < parsed.rows.length; rIdx++) {
      const rawRow = parsed.rows[rIdx];
      const rawTitle = (rawRow[titleColumnName] ?? '').trim();
      const rowTitle = rawTitle || `Untitled ${rIdx + 1}`;
      const rowNorm = normalizeMatchKey(rowTitle);

      let match = folderMdMapped.find(
        (item) =>
          !matchedOrigPaths.has(item.entry.path) &&
          (item.normTitle === rowNorm || item.mappedNormTitle === rowNorm),
      );
      if (!match && rowNorm.length >= 3) {
        const prefixMatches = folderMdMapped.filter(
          (item) =>
            !matchedOrigPaths.has(item.entry.path) &&
            (item.normTitle.startsWith(rowNorm) || rowNorm.startsWith(item.normTitle)),
        );
        if (prefixMatches.length === 1) {
          match = prefixMatches[0];
        }
      }

      if (match) {
        matchedOrigPaths.add(match.entry.path);
        rowBindings.push({
          title: rowTitle,
          rawRow,
          outputPath: match.mapped.outputPath,
          originalPath: match.entry.path,
          wasStubCreated: false,
        });
      } else {
        const safeStubTitle = sanitizeSegment(rowTitle, `Row ${rIdx + 1}`);
        const reserved = mapper.reserveOutputPath(
          folderPath,
          `${safeStubTitle}.md`,
          `${winner.entry.path}#row-${rIdx + 1}`,
        );
        const stubTitle = splitStemAndExt(getPosixBase(reserved.outputPath)).stem;
        const stubContent = `# ${rowTitle}\n\n*Stub note generated by VaultLift from CSV row.*\n`;

        mapper.registerGeneratedFile(reserved.outputPath, stubTitle, 'markdown');
        stubNotes.push({
          id: `stub-${dbIdx + 1}-${rIdx + 1}`,
          outputPath: reserved.outputPath,
          title: stubTitle,
          originalContent: '',
          body: stubContent,
          isGenerated: true,
          databaseId: dbId,
          wasUuidStripped: false,
          changes: ['Stub note created from CSV'],
          linkedBasePaths: [],
        });

        stubNotesCreated += 1;
        stubIssueSeq += 1;
        issues.push({
          id: `stub-issue-${stubIssueSeq}`,
          severity: 'info',
          category: 'database_stub',
          filePath: reserved.outputPath,
          message: `Created stub note for CSV-only row "${rowTitle}" in ${cleanDbName}`,
          detail: winner.entry.path,
        });

        rowBindings.push({
          title: stubTitle,
          rawRow,
          outputPath: reserved.outputPath,
          wasStubCreated: true,
        });
      }
    }

    let baseFilePath: string | undefined;
    if (options.preset === 'obsidian' && options.generateBases) {
      const reservedBase = mapper.reserveOutputPath(
        parentDirClean,
        `${cleanDbName}.base`,
        `${winner.entry.path}#base`,
      );
      baseFilePath = reservedBase.outputPath;
      mapper.registerDatabaseBase(winner.entry.path, baseFilePath, cleanDbName, winner.uuid, 'base');
      for (const loser of skipped) {
        mapper.registerDatabaseBase(loser.entry.path, baseFilePath, cleanDbName, loser.uuid, 'base');
      }
    } else if (options.preset === 'markdown') {
      const reservedTable = mapper.reserveOutputPath(
        parentDirClean,
        `${cleanDbName} - Table.md`,
        `${winner.entry.path}#table`,
      );
      baseFilePath = reservedTable.outputPath;
      mapper.registerDatabaseBase(
        winner.entry.path,
        baseFilePath,
        cleanDbName,
        winner.uuid,
        'markdown',
      );
      for (const loser of skipped) {
        mapper.registerDatabaseBase(
          loser.entry.path,
          baseFilePath,
          cleanDbName,
          loser.uuid,
          'markdown',
        );
      }
    } else if (options.preset === 'llm') {
      mapper.registerDatabaseBase(
        winner.entry.path,
        'databases.json',
        cleanDbName,
        winner.uuid,
        'manifest',
      );
      for (const loser of skipped) {
        mapper.registerDatabaseBase(
          loser.entry.path,
          'databases.json',
          cleanDbName,
          loser.uuid,
          'manifest',
        );
      }
    }

    pendingDatabases.push({
      id: dbId,
      name: cleanDbName,
      uuid: winner.uuid,
      parentDirOrig: winner.parentDir,
      parentDirClean,
      sourceCsvPath: winner.entry.path,
      skippedCsvPaths: skipped.map((s) => s.entry.path),
      folderPath,
      matchedOrigFolder,
      headers: parsed.headers,
      rawRows: parsed.rows,
      columns,
      kanbanColumn,
      titleColumnName,
      baseFilePath,
      rowBindings,
    });
  }

  // Pass 2: coerce row properties (relations resolve cleanly across all DBs + stubs) and emit views.
  const resurrectedDatabases: ResurrectedDatabase[] = [];
  let rowsEnriched = 0;
  let baseViewsCreated = 0;

  for (const pdb of pendingDatabases) {
    const resolver: RelationResolver = {
      resolve(rawRef: string) {
        const hit = mapper.resolveTarget(rawRef, pdb.sourceCsvPath);
        if (hit) {
          return { title: hit.title, outputPath: hit.outputPath };
        }
        const byTitle = mapper.findUniqueByTitle(rawRef);
        if (byTitle) {
          return { title: byTitle.title, outputPath: byTitle.outputPath };
        }
        return null;
      },
    };

    const rows: DatabaseRow[] = [];
    for (const binding of pdb.rowBindings) {
      const properties = coerceRowProperties(
        binding.rawRow,
        pdb.columns,
        resolver,
        options.linkStyle,
        binding.outputPath,
      );
      rows.push({
        title: binding.title,
        matchedFilePath: binding.outputPath,
        wasStubCreated: binding.wasStubCreated,
        properties,
        rawCells: binding.rawRow,
      });

      enrichedByOutputPath.set(binding.outputPath, {
        properties,
        knownHeaders: pdb.headers,
        databaseId: pdb.id,
        wasStubCreated: binding.wasStubCreated,
      });
      rowsEnriched += 1;
    }

    let baseYaml: string | undefined;
    let viewsGenerated: ResurrectedDatabase['viewsGenerated'] = [];

    if (options.preset === 'obsidian' && options.generateBases && pdb.baseFilePath) {
      const baseRes = generateObsidianBaseYaml({
        name: pdb.name,
        folderPath: pdb.folderPath,
        columns: pdb.columns,
        kanbanColumn: pdb.kanbanColumn,
      });
      baseYaml = baseRes.yaml;
      viewsGenerated = baseRes.viewsGenerated;
      baseViewsCreated += viewsGenerated.length;

      generatedFiles.push({
        id: `file-base-${pdb.id}`,
        originalPath: pdb.sourceCsvPath,
        outputPath: pdb.baseFilePath,
        kind: 'base',
        isGenerated: true,
        isBinary: false,
        outputContent: baseYaml,
        size: byteSize(baseYaml),
        databaseId: pdb.id,
        changes: [
          `Generated Obsidian .base (${viewsGenerated.join(', ')})`,
        ],
      });
    } else if (options.preset === 'markdown') {
      viewsGenerated = ['markdown_table'];
    } else if (options.preset === 'llm') {
      viewsGenerated = ['json_schema'];
    }

    const dbObj: ResurrectedDatabase = {
      id: pdb.id,
      name: pdb.name,
      sourceCsvPath: pdb.sourceCsvPath,
      folderPath: pdb.folderPath,
      baseFilePath: pdb.baseFilePath,
      baseYaml,
      columns: pdb.columns,
      rows,
      kanbanColumn: pdb.kanbanColumn,
      viewsGenerated,
    };
    resurrectedDatabases.push(dbObj);

    if (options.preset === 'markdown' && pdb.baseFilePath) {
      const tableMd = generateMarkdownDbTable(dbObj, options.linkStyle);
      generatedFiles.push({
        id: `file-table-${pdb.id}`,
        originalPath: pdb.sourceCsvPath,
        outputPath: pdb.baseFilePath,
        kind: 'markdown',
        isGenerated: true,
        isBinary: false,
        outputContent: tableMd,
        size: byteSize(tableMd),
        databaseId: pdb.id,
        changes: ['Generated Markdown database table'],
      });
    }
  }

  // Stage 4: Rewriting Markdown notes
  emit({
    stage: 'rewriting',
    percent: 70,
    message: `Cleaning ${mdEntries.length + stubNotes.length} Markdown notes & repairing links...`,
    totalCount: mdEntries.length + stubNotes.length,
  });

  const workingNotes: WorkingMarkdownNote[] = [];
  let linksRepaired = 0;
  let brokenLinksFound = 0;
  let calloutsConverted = 0;
  let togglesConverted = 0;

  for (let i = 0; i < mdEntries.length; i++) {
    const entry = mdEntries[i];
    const mapped = mapper.getMarkdownEntry(entry.path)!;
    const origText = entry.text ?? '';
    const enriched = enrichedByOutputPath.get(mapped.outputPath);
    const changes: string[] = [];

    const origStrippedName = stripNotionUuidFromSegment(getPosixBase(entry.path), true);
    const wasUuidStripped =
      origStrippedName.wasUuidStripped ||
      getPosixDir(entry.path) !== getPosixDir(mapped.outputPath);
    if (wasUuidStripped) {
      changes.push('UUID stripped');
    }

    let body = origText.replace(/\r\n/g, '\n');

    if (enriched && options.stripNotionPropertyBlock) {
      const stripped = stripNotionTopProperties(body, enriched.knownHeaders);
      body = stripped.body;
      if (stripped.strippedCount > 0) {
        changes.push(
          `${stripped.strippedCount} duplicate ${stripped.strippedCount === 1 ? 'property' : 'properties'} stripped`,
        );
      }
    }

    const cleaned = cleanMarkdownContent(
      body,
      entry.path,
      mapped.outputPath,
      mapper,
      options,
      `note-${i + 1}`,
    );
    body = cleaned.content;
    linksRepaired += cleaned.stats.linksRepaired;
    brokenLinksFound += cleaned.stats.brokenLinksFound;
    calloutsConverted += cleaned.stats.calloutsConverted;
    togglesConverted += cleaned.stats.togglesConverted;
    issues.push(...cleaned.issues);

    if (cleaned.stats.linksRepaired > 0) {
      changes.push(
        `${cleaned.stats.linksRepaired} ${cleaned.stats.linksRepaired === 1 ? 'link' : 'links'} repaired`,
      );
    }
    if (cleaned.stats.calloutsConverted > 0) {
      changes.push(
        `${cleaned.stats.calloutsConverted} ${cleaned.stats.calloutsConverted === 1 ? 'callout' : 'callouts'} converted`,
      );
    }
    if (cleaned.stats.togglesConverted > 0) {
      changes.push(
        `${cleaned.stats.togglesConverted} ${cleaned.stats.togglesConverted === 1 ? 'toggle' : 'toggles'} converted`,
      );
    }

    workingNotes.push({
      id: `md-${i + 1}`,
      originalPath: entry.path,
      outputPath: mapped.outputPath,
      title: mapped.title,
      originalContent: origText,
      body,
      isGenerated: false,
      databaseId: enriched?.databaseId,
      wasUuidStripped,
      changes,
      linkedBasePaths: cleaned.stats.linkedBasePaths,
    });
  }

  for (const stub of stubNotes) {
    workingNotes.push(stub);
  }

  // Embed generated Obsidian .base files in parent notes that reference them.
  if (options.preset === 'obsidian' && options.generateBases && options.embedBasesInParent) {
    const dbBases = resurrectedDatabases.filter((db) => Boolean(db.baseFilePath));
    for (const note of workingNotes) {
      if (note.isGenerated || note.databaseId) continue;

      const toEmbed: string[] = [];
      for (const db of dbBases) {
        const basePath = db.baseFilePath!;
        const baseFilename = getPosixBase(basePath);
        const embedToken = `![[${baseFilename}]]`;
        if (note.body.includes(embedToken)) continue;

        const linkedExplicitly = note.linkedBasePaths.includes(basePath);
        const linksIntoDb =
          note.body.includes(`[[${baseFilename}`) ||
          note.body.includes(`[[${db.name}]]`);
        if (linkedExplicitly || linksIntoDb) {
          toEmbed.push(embedToken);
        }
      }

      if (toEmbed.length > 0) {
        const section = `## Databases\n\n${toEmbed.join('\n\n')}\n`;
        note.body = `${note.body.trimEnd()}\n\n${section}`;
        note.changes.push(
          `Embedded ${toEmbed.length} ${toEmbed.length === 1 ? 'base' : 'bases'}`,
        );
      }
    }
  }

  // Cross-file synced block deduplication (before frontmatter injection).
  let syncedBlocksDeduped = 0;
  if (options.dedupeSyncedBlocks) {
    const dedupInput: NoteForDedup[] = workingNotes
      .filter((n) => !n.isGenerated)
      .map((n) => ({
        id: n.id,
        outputPath: n.outputPath,
        title: n.title,
        body: n.body,
      }));
    const dedupRes = dedupeSyncedBlocks(dedupInput, mapper, options);
    syncedBlocksDeduped = dedupRes.syncedBlocksDeduped;
    issues.push(...dedupRes.issues);

    for (const note of workingNotes) {
      const updated = dedupRes.bodies.get(note.id);
      if (updated !== undefined) {
        note.body = updated;
      }
      const touched = dedupRes.touchedNoteIds.get(note.id);
      if (touched) {
        if (touched.anchored > 0) {
          note.changes.push(
            `${touched.anchored} synced ${touched.anchored === 1 ? 'block' : 'blocks'} anchored`,
          );
        }
        if (touched.deduped > 0) {
          note.changes.push(
            `${touched.deduped} synced ${touched.deduped === 1 ? 'block' : 'blocks'} deduplicated`,
          );
        }
      }
    }
  }

  // Inject YAML frontmatter on enriched database rows and finalize markdown ProcessedFiles.
  const files: ProcessedFile[] = [...generatedFiles];
  let pagesCleaned = 0;

  for (const note of workingNotes) {
    let finalContent = note.body;
    const enriched = enrichedByOutputPath.get(note.outputPath);

    if (enriched) {
      finalContent = injectFrontmatter(finalContent, enriched.properties);
      note.changes.push('Frontmatter injected');
    }

    if (
      !note.isGenerated &&
      (finalContent !== note.originalContent || note.wasUuidStripped || note.changes.length > 0)
    ) {
      pagesCleaned += 1;
    }

    files.push({
      id: note.id,
      originalPath: note.originalPath,
      outputPath: note.outputPath,
      kind: 'markdown',
      isGenerated: note.isGenerated,
      isBinary: false,
      originalContent: note.originalContent,
      outputContent: finalContent,
      size: byteSize(finalContent),
      databaseId: note.databaseId,
      changes: note.changes,
    });
  }

  // Stage 5: Assets & other non-CSV files
  emit({
    stage: 'assets',
    percent: 85,
    message: `Consolidating ${assetEntries.length} asset${assetEntries.length === 1 ? '' : 's'}...`,
    totalCount: assetEntries.length,
  });

  let assetsConsolidated = 0;
  for (let i = 0; i < assetEntries.length; i++) {
    const entry = assetEntries[i];
    const mapped = mapper.getAssetEntry(entry.path)!;
    const changes: string[] = [];

    if (options.consolidateAssets) {
      assetsConsolidated += 1;
      changes.push(`Consolidated to ${options.assetsFolder.replace(/^\/+|\/+$/g, '') || 'assets'}/`);
    }
    if (mapped.wasUuidStripped) {
      changes.push('UUID stripped');
    }
    if (mapped.renamed) {
      changes.push('Renamed to avoid collision');
    }

    files.push({
      id: `asset-${i + 1}`,
      originalPath: entry.path,
      outputPath: mapped.outputPath,
      kind: 'asset',
      isGenerated: false,
      isBinary: entry.isBinary,
      outputContent: entry.isBinary ? undefined : entry.text,
      bytes: entry.bytes,
      size: entry.size,
      changes,
    });
  }

  for (let i = 0; i < otherEntries.length; i++) {
    const entry = otherEntries[i];
    const mapped = mapper.getOtherEntry(entry.path)!;
    const origStripped = stripNotionUuidFromSegment(getPosixBase(entry.path), true);
    const changes: string[] = [];
    if (origStripped.wasUuidStripped) {
      changes.push('UUID stripped');
    }
    files.push({
      id: `other-${i + 1}`,
      originalPath: entry.path,
      outputPath: mapped.outputPath,
      kind: 'other',
      isGenerated: false,
      isBinary: entry.isBinary,
      originalContent: entry.text,
      outputContent: entry.text,
      bytes: entry.bytes,
      size: entry.size,
      changes,
    });
  }

  // Stage 6: Packaging (LLM manifests + ZIP generation)
  emit({
    stage: 'packaging',
    percent: 95,
    message: 'Packaging clean vault ZIP archive...',
  });

  if (options.preset === 'llm') {
    const manifestPath = mapper.reserveOutputPath('', 'databases.json', 'llm::databases.json').outputPath;
    const manifestContent = generateLlmDbManifest(resurrectedDatabases);
    files.push({
      id: 'manifest-databases-json',
      outputPath: manifestPath,
      kind: 'manifest',
      isGenerated: true,
      isBinary: false,
      outputContent: manifestContent,
      size: byteSize(manifestContent),
      changes: ['Generated LLM database schema manifest'],
    });

    const indexPath = mapper.reserveOutputPath('', '_index.md', 'llm::_index.md').outputPath;
    const indexContent = buildLlmIndexMarkdown(sourceName, resurrectedDatabases, files);
    files.push({
      id: 'manifest-index-md',
      outputPath: indexPath,
      kind: 'manifest',
      isGenerated: true,
      isBinary: false,
      outputContent: indexContent,
      size: byteSize(indexContent),
      changes: ['Generated LLM workspace index'],
    });
  }

  // Include mapper issues (collisions, long paths, renamed assets).
  issues.push(...mapper.issues);

  files.sort((a, b) => a.outputPath.localeCompare(b.outputPath));

  const outZip = new JSZip();
  for (const file of files) {
    if (file.isBinary && file.bytes) {
      outZip.file(file.outputPath, file.bytes);
    } else if (file.outputContent !== undefined) {
      outZip.file(file.outputPath, file.outputContent);
    } else if (file.bytes) {
      outZip.file(file.outputPath, file.bytes);
    }
  }

  const outputZipBytes = await outZip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const endTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const stats: HealthStats = {
    totalInputFiles,
    totalOutputFiles: files.length,
    pagesCleaned,
    uuidsStripped: mapper.uuidsStripped,
    databasesResurrected: resurrectedDatabases.length,
    baseViewsCreated,
    rowsEnriched,
    stubNotesCreated,
    linksRepaired,
    brokenLinksFound,
    calloutsConverted,
    togglesConverted,
    syncedBlocksDeduped,
    assetsConsolidated,
    collisionsResolved: mapper.collisionsResolved,
    longPathsShortened: mapper.longPathsShortened,
    nestedZipsUnpacked: loaded.nestedZipsUnpacked,
    processingMs: Math.max(1, Math.round(endTime - startTime)),
  };

  // Stage 7: Done
  emit({
    stage: 'done',
    percent: 100,
    message: 'Migration complete',
    processedCount: files.length,
    totalCount: files.length,
  });

  return {
    preset: options.preset,
    options,
    sourceName,
    files,
    databases: resurrectedDatabases,
    stats,
    issues,
    outputZipBytes,
  };
}
