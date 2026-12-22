export type NoteType = 'note' | 'image' | 'image+note' | 'voice' | 'voice+note' | 'bundle';

export type BundleStatus = 'in_inbox' | 'organizing' | 'filed' | 'failed';

export type EntryKind = 'file' | 'directory';

export interface VaultEntry {
  path: string;
  name: string;
  kind: EntryKind;
  sizeBytes: number;
  mimeType: string;
  isBinary: boolean;
  updatedAt: string;
}

export interface CompanionFrontmatter {
  title: string;
  date: string; // YYYY-MM-DD
  type: NoteType;
  folder: string;
  languages: string[];
  tags: string[];
  summary: string;
  visual_description: string;
  visible_text: string;
  audio_topics: string[];
  key_quotes: string[];
  keywords: string[];
  entities: string[];
  raw_media: string[]; // e.g. ["[[assets/2026-12/2026-12-22_receipt.jpg]]"]
}

export interface CompanionNote {
  frontmatter: CompanionFrontmatter;
  embeds: string[]; // e.g. ["![[assets/2026-12/2026-12-22_receipt.jpg]]"]
  rawNote: string; // verbatim user input — immutable once created
  aiUnderstanding: string; // markdown body under ## AI Understanding
  actionItems: string[]; // checklist lines without leading "- [ ] " / "- [x] " or full lines
}

export interface CaptureBundleRecord {
  id: string;
  inboxPath: string; // e.g. "_inbox/2026-12-22T14-05-30_a1b2"
  status: BundleStatus;
  createdAt: string;
  updatedAt: string;
  files: string[]; // vault paths inside bundle
  error?: string;
  resultNotePath?: string;
}

export interface CachedFileUri {
  vaultPath: string;
  fileHash: string;
  fileName: string; // Gemini Files API name (files/...)
  fileUri: string;
  mimeType: string;
  expiresAt: string;
}

export interface SearchOptions {
  type?: NoteType;
  folder?: string;
  tag?: string;
  dateFrom?: string; // YYYY-MM-DD
  dateTo?: string; // YYYY-MM-DD
  includeArchived?: boolean;
  limit?: number;
}

export interface SearchMatch {
  path: string;
  title: string;
  date: string;
  type: NoteType;
  folder: string;
  tags: string[];
  summary: string;
  rawNoteSnippet: string;
  rawMediaPaths: string[];
  score: number;
  matchedFields: string[];
}

export interface BinaryReadResult {
  kind: 'binary';
  path: string;
  mimeType: string;
  sizeBytes: number;
  blob: Blob;
  updatedAt: string;
}

export interface TextReadResult {
  kind: 'text';
  path: string;
  mimeType: string;
  sizeBytes: number;
  content: string;
  updatedAt: string;
}

export type ReadResult = TextReadResult | BinaryReadResult;

export interface StorageStatus {
  opfsSupported: boolean;
  persisted: boolean | null;
  usageBytes: number | null;
  quotaBytes: number | null;
}

export interface VirtualFS {
  readText(path: string): Promise<string>;
  readBinary(path: string): Promise<{ blob: Blob; mimeType: string }>;
  readFile(path: string): Promise<ReadResult>;
  writeText(path: string, content: string, mimeType?: string): Promise<void>;
  writeBinary(path: string, blob: Blob, mimeType?: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  stat(path: string): Promise<VaultEntry | null>;
  list(dirPath?: string): Promise<VaultEntry[]>;
  listAllFiles(): Promise<VaultEntry[]>;
  ensureDir(dirPath: string): Promise<void>;
  move(srcPath: string, destPath: string, options?: { overwrite?: boolean }): Promise<void>;
  deleteEntry(path: string): Promise<void>; // internal only — never exposed as an agent tool
  // Queue & cache metadata helpers
  getBundle(id: string): Promise<CaptureBundleRecord | null>;
  listBundles(status?: BundleStatus): Promise<CaptureBundleRecord[]>;
  putBundle(record: CaptureBundleRecord): Promise<void>;
  getCachedFileUri(vaultPath: string): Promise<CachedFileUri | null>;
  putCachedFileUri(record: CachedFileUri): Promise<void>;
  deleteCachedFileUri(vaultPath: string): Promise<void>;
  getStorageStatus(): Promise<StorageStatus>;
}

export interface UnderstandingPatch {
  summaryAppend?: string;
  visualDescriptionAppend?: string;
  visibleTextAppend?: string;
  audioTopicsAdd?: string[];
  keyQuotesAdd?: string[];
  keywordsAdd?: string[];
  entitiesAdd?: string[];
  tagsAdd?: string[];
  aiUnderstandingAppend?: string;
}

export const VAULT_DIRS = {
  INBOX: '_inbox',
  META: '_meta',
  DAILY: 'Daily',
  ARCHIVE: 'Archive',
  ASSETS: 'assets',
} as const;

export const VAULT_META_FILES = {
  RULES: '_meta/RULES.md',
  INDEX: '_meta/INDEX.md',
  LOG: '_meta/LOG.md',
} as const;
