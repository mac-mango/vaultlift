export type MigrationPreset = 'obsidian' | 'markdown' | 'llm';

export interface MigrationOptions {
  preset: MigrationPreset;
  linkStyle: 'wikilink' | 'markdown';
  consolidateAssets: boolean;
  assetsFolder: string;
  convertCallouts: boolean;
  convertToggles: boolean;
  dedupeSyncedBlocks: boolean;
  generateBases: boolean;
  embedBasesInParent: boolean;
  stripNotionPropertyBlock: boolean;
  maxPathLength: number;
}

export const DEFAULT_OPTIONS_BY_PRESET: Record<MigrationPreset, MigrationOptions> = {
  obsidian: {
    preset: 'obsidian',
    linkStyle: 'wikilink',
    consolidateAssets: true,
    assetsFolder: 'assets',
    convertCallouts: true,
    convertToggles: true,
    dedupeSyncedBlocks: true,
    generateBases: true,
    embedBasesInParent: true,
    stripNotionPropertyBlock: true,
    maxPathLength: 180,
  },
  markdown: {
    preset: 'markdown',
    linkStyle: 'markdown',
    consolidateAssets: true,
    assetsFolder: 'assets',
    convertCallouts: true,
    convertToggles: false,
    dedupeSyncedBlocks: true,
    generateBases: false,
    embedBasesInParent: false,
    stripNotionPropertyBlock: true,
    maxPathLength: 180,
  },
  llm: {
    preset: 'llm',
    linkStyle: 'markdown',
    consolidateAssets: true,
    assetsFolder: 'assets',
    convertCallouts: true,
    convertToggles: true,
    dedupeSyncedBlocks: true,
    generateBases: false,
    embedBasesInParent: false,
    stripNotionPropertyBlock: true,
    maxPathLength: 180,
  },
};

export interface RawZipEntry {
  path: string;
  isDir: boolean;
  isBinary: boolean;
  text?: string;
  bytes?: Uint8Array;
  size: number;
}

export type ColumnType =
  | 'title'
  | 'text'
  | 'number'
  | 'currency'
  | 'percent'
  | 'date'
  | 'checkbox'
  | 'select'
  | 'multi_select'
  | 'relation'
  | 'url'
  | 'email';

export interface ColumnSchema {
  rawName: string;
  key: string;
  type: ColumnType;
  options?: string[];
  isKanbanCandidate?: boolean;
  currencySymbol?: string;
  sampleValues: string[];
}

export interface DatabaseRow {
  title: string;
  matchedFilePath?: string;
  wasStubCreated: boolean;
  properties: Record<string, string | number | boolean | string[] | null>;
  rawCells: Record<string, string>;
}

export interface ResurrectedDatabase {
  id: string;
  name: string;
  sourceCsvPath: string;
  folderPath: string;
  baseFilePath?: string;
  baseYaml?: string;
  columns: ColumnSchema[];
  rows: DatabaseRow[];
  kanbanColumn?: string;
  viewsGenerated: Array<'table' | 'kanban' | 'cards' | 'markdown_table' | 'json_schema'>;
}

export type FileKind = 'markdown' | 'base' | 'asset' | 'manifest' | 'other';

export interface ProcessedFile {
  id: string;
  originalPath?: string;
  outputPath: string;
  kind: FileKind;
  isGenerated: boolean;
  isBinary: boolean;
  originalContent?: string;
  outputContent?: string;
  bytes?: Uint8Array;
  size: number;
  databaseId?: string;
  changes: string[];
}

export interface HealthIssue {
  id: string;
  severity: 'error' | 'warning' | 'info';
  category:
    | 'broken_link'
    | 'collision'
    | 'long_path'
    | 'synced_block'
    | 'database_stub'
    | 'duplicate_csv'
    | 'asset_renamed';
  filePath: string;
  line?: number;
  message: string;
  detail?: string;
}

export interface HealthStats {
  totalInputFiles: number;
  totalOutputFiles: number;
  pagesCleaned: number;
  uuidsStripped: number;
  databasesResurrected: number;
  baseViewsCreated: number;
  rowsEnriched: number;
  stubNotesCreated: number;
  linksRepaired: number;
  brokenLinksFound: number;
  calloutsConverted: number;
  togglesConverted: number;
  syncedBlocksDeduped: number;
  assetsConsolidated: number;
  collisionsResolved: number;
  longPathsShortened: number;
  nestedZipsUnpacked: number;
  processingMs: number;
}

export type MigrationStage =
  | 'unpacking'
  | 'indexing'
  | 'databases'
  | 'rewriting'
  | 'assets'
  | 'packaging'
  | 'done';

export interface ProgressUpdate {
  stage: MigrationStage;
  percent: number;
  message: string;
  processedCount?: number;
  totalCount?: number;
}

export interface MigrationResult {
  preset: MigrationPreset;
  options: MigrationOptions;
  sourceName: string;
  files: ProcessedFile[];
  databases: ResurrectedDatabase[];
  stats: HealthStats;
  issues: HealthIssue[];
  outputZipBytes: Uint8Array;
}
