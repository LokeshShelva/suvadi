import { extractWikilinkTarget, getTopLevelFolder, isInsideDir } from './path';
import { isCompanionNotePath, parseCompanionNote } from './noteFormat';
import { VAULT_DIRS, type NoteType, type SearchMatch, type SearchOptions, type VirtualFS } from './types';

export interface SearchIndexRecord {
  path: string;
  title: string;
  date: string;
  type: NoteType;
  folder: string;
  tags: string[];
  entities: string[];
  keywords: string[];
  summary: string;
  visualDescription: string;
  visibleText: string;
  audioTopics: string[];
  keyQuotes: string[];
  rawNote: string;
  rawMediaPaths: string[];
  isArchived: boolean;
  // Precomputed lowercase field strings for fast offline scoring
  fTitle: string;
  fTagsEntities: string;
  fKeywords: string;
  fMetaProse: string;
  fRawNote: string;
  fPath: string;
  tokens: string[];
}

export interface SearchIndexPersistence {
  getAll(): Promise<SearchIndexRecord[]>;
  put(record: SearchIndexRecord): Promise<void>;
  delete(path: string): Promise<void>;
}

const UNICODE_TOKEN_RE = /[\p{L}\p{M}\p{N}]+/gu;

/**
 * Unicode-aware tokenizer that preserves Devanagari/Indic combining marks (`\p{M}`).
 */
export function tokenizeSearchText(text: string): string[] {
  const normalized = text.normalize('NFC').toLowerCase();
  const matches = normalized.match(UNICODE_TOKEN_RE);
  if (!matches) return [];
  const unique = new Set<string>();
  for (const tok of matches) {
    if (tok.length >= 1) {
      unique.add(tok);
    }
  }
  return [...unique];
}

export function buildSearchRecord(path: string, markdown: string): SearchIndexRecord {
  const note = parseCompanionNote(markdown);
  const fm = note.frontmatter;
  const isArchived = isInsideDir(path, VAULT_DIRS.ARCHIVE);
  const folder = fm.folder || getTopLevelFolder(path) || 'Notes';
  const rawMediaPaths = fm.raw_media.map((m) => extractWikilinkTarget(m));

  const fTitle = fm.title.normalize('NFC').toLowerCase();
  const fTagsEntities = [...fm.tags, ...fm.entities].join(' ').normalize('NFC').toLowerCase();
  const fKeywords = fm.keywords.join(' ').normalize('NFC').toLowerCase();
  const fMetaProse = [
    fm.summary,
    fm.visual_description,
    fm.visible_text,
    ...fm.audio_topics,
    ...fm.key_quotes,
    note.aiUnderstanding,
    ...note.actionItems,
  ]
    .join(' ')
    .normalize('NFC')
    .toLowerCase();
  const fRawNote = note.rawNote.normalize('NFC').toLowerCase();
  const fPath = path.normalize('NFC').toLowerCase();

  const tokens = tokenizeSearchText(
    `${fTitle} ${fTagsEntities} ${fKeywords} ${fMetaProse} ${fRawNote} ${fPath}`,
  );

  return {
    path,
    title: fm.title || path.split('/').pop()?.replace(/\.md$/i, '') || path,
    date: fm.date,
    type: fm.type,
    folder,
    tags: fm.tags,
    entities: fm.entities,
    keywords: fm.keywords,
    summary: fm.summary,
    visualDescription: fm.visual_description,
    visibleText: fm.visible_text,
    audioTopics: fm.audio_topics,
    keyQuotes: fm.key_quotes,
    rawNote: note.rawNote,
    rawMediaPaths,
    isArchived,
    fTitle,
    fTagsEntities,
    fKeywords,
    fMetaProse,
    fRawNote,
    fPath,
    tokens,
  };
}

/**
 * IndexedDB persistence adapter sharing BrowserVirtualFS's database.
 */
export function createIdbSearchPersistence(
  getDB: () => Promise<IDBDatabase>,
  storeName: string,
): SearchIndexPersistence {
  return {
    async getAll(): Promise<SearchIndexRecord[]> {
      const db = await getDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).getAll();
        req.onsuccess = () => resolve((req.result as SearchIndexRecord[]) ?? []);
        req.onerror = () => reject(req.error ?? new Error('Failed to read search index.'));
      });
    },
    async put(record: SearchIndexRecord): Promise<void> {
      const db = await getDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Failed to write search index record.'));
      });
    },
    async delete(path: string): Promise<void> {
      const db = await getDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).delete(path);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Failed to delete search index record.'));
      });
    },
  };
}

function makeSnippet(text: string, maxLen = 140): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

export class SearchIndex {
  private records = new Map<string, SearchIndexRecord>();
  private readonly persistence?: SearchIndexPersistence;
  private hydrated = false;

  constructor(persistence?: SearchIndexPersistence) {
    this.persistence = persistence;
  }

  async hydrate(): Promise<void> {
    if (this.hydrated || !this.persistence) {
      this.hydrated = true;
      return;
    }
    const rows = await this.persistence.getAll();
    this.records.clear();
    for (const row of rows) {
      this.records.set(row.path, row);
    }
    this.hydrated = true;
  }

  async rebuildFromVault(fs: VirtualFS): Promise<number> {
    const entries = await fs.listAllFiles();
    const next = new Map<string, SearchIndexRecord>();

    for (const entry of entries) {
      if (entry.isBinary || !isCompanionNotePath(entry.path)) continue;
      // Also allow searching archived companion notes with isArchived flag
      const content = await fs.readText(entry.path);
      const record = buildSearchRecord(entry.path, content);
      next.set(entry.path, record);
    }

    if (this.persistence) {
      const oldPaths = [...this.records.keys()];
      for (const oldPath of oldPaths) {
        if (!next.has(oldPath)) {
          await this.persistence.delete(oldPath);
        }
      }
      for (const rec of next.values()) {
        await this.persistence.put(rec);
      }
    }

    this.records = next;
    this.hydrated = true;
    return next.size;
  }

  async indexNote(path: string, markdown: string): Promise<void> {
    await this.hydrate();
    if (!isCompanionNotePath(path)) return;
    const record = buildSearchRecord(path, markdown);
    this.records.set(path, record);
    if (this.persistence) {
      await this.persistence.put(record);
    }
  }

  async removePath(path: string): Promise<void> {
    await this.hydrate();
    if (this.records.delete(path) && this.persistence) {
      await this.persistence.delete(path);
    }
  }

  async movePath(oldPath: string, newPath: string, markdown?: string): Promise<void> {
    await this.hydrate();
    const existing = this.records.get(oldPath);
    if (existing) {
      this.records.delete(oldPath);
      if (this.persistence) await this.persistence.delete(oldPath);
    }
    if (markdown !== undefined) {
      await this.indexNote(newPath, markdown);
    } else if (existing && isCompanionNotePath(newPath)) {
      const moved: SearchIndexRecord = {
        ...existing,
        path: newPath,
        isArchived: isInsideDir(newPath, VAULT_DIRS.ARCHIVE),
        fPath: newPath.normalize('NFC').toLowerCase(),
      };
      this.records.set(newPath, moved);
      if (this.persistence) await this.persistence.put(moved);
    }
  }

  size(): number {
    return this.records.size;
  }

  search(query: string, options: SearchOptions = {}): SearchMatch[] {
    const qClean = query.normalize('NFC').toLowerCase().trim();
    const qTokens = tokenizeSearchText(qClean);
    const limit = options.limit ?? 30;
    const tagFilter = options.tag?.toLowerCase().replace(/^#/, '');
    const folderFilter = options.folder?.toLowerCase();

    const matches: SearchMatch[] = [];

    for (const rec of this.records.values()) {
      if (rec.isArchived && !options.includeArchived) continue;
      if (options.type && rec.type !== options.type) continue;
      if (folderFilter && !rec.folder.toLowerCase().startsWith(folderFilter) && !rec.fPath.startsWith(folderFilter)) {
        continue;
      }
      if (tagFilter && !rec.tags.some((t) => t.toLowerCase().replace(/^#/, '') === tagFilter)) {
        continue;
      }
      if (options.dateFrom && rec.date && rec.date < options.dateFrom) continue;
      if (options.dateTo && rec.date && rec.date > options.dateTo) continue;

      if (!qClean) {
        matches.push({
          path: rec.path,
          title: rec.title,
          date: rec.date,
          type: rec.type,
          folder: rec.folder,
          tags: rec.tags,
          summary: rec.summary,
          rawNoteSnippet: makeSnippet(rec.rawNote),
          rawMediaPaths: rec.rawMediaPaths,
          score: 1,
          matchedFields: ['all'],
        });
        continue;
      }

      let score = 0;
      const matchedFields = new Set<string>();

      // Exact phrase bonus
      if (rec.fTitle.includes(qClean)) {
        score += 20;
        matchedFields.add('title');
      }
      if (rec.fTagsEntities.includes(qClean)) {
        score += 15;
        matchedFields.add('tags/entities');
      }
      if (rec.fKeywords.includes(qClean)) {
        score += 14;
        matchedFields.add('keywords');
      }
      if (rec.fMetaProse.includes(qClean)) {
        score += 10;
        matchedFields.add('metadata');
      }
      if (rec.fRawNote.includes(qClean)) {
        score += 9;
        matchedFields.add('raw_note');
      }
      if (rec.fPath.includes(qClean)) {
        score += 5;
        matchedFields.add('path');
      }

      // Per-token scoring for multi-word queries
      if (qTokens.length > 0) {
        let tokenHits = 0;
        for (const tok of qTokens) {
          let hit = false;
          if (rec.fTitle.includes(tok)) {
            score += 8;
            matchedFields.add('title');
            hit = true;
          }
          if (rec.fTagsEntities.includes(tok)) {
            score += 6;
            matchedFields.add('tags/entities');
            hit = true;
          }
          if (rec.fKeywords.includes(tok)) {
            score += 5;
            matchedFields.add('keywords');
            hit = true;
          }
          if (rec.fMetaProse.includes(tok)) {
            score += 3;
            matchedFields.add('metadata');
            hit = true;
          }
          if (rec.fRawNote.includes(tok)) {
            score += 3;
            matchedFields.add('raw_note');
            hit = true;
          }
          if (rec.fPath.includes(tok)) {
            score += 1.5;
            matchedFields.add('path');
            hit = true;
          }
          if (hit) tokenHits += 1;
        }
        // Mild bonus when every query token matches
        if (tokenHits === qTokens.length && qTokens.length > 1) {
          score += 6;
        }
      }

      if (score > 0) {
        matches.push({
          path: rec.path,
          title: rec.title,
          date: rec.date,
          type: rec.type,
          folder: rec.folder,
          tags: rec.tags,
          summary: rec.summary,
          rawNoteSnippet: makeSnippet(rec.rawNote),
          rawMediaPaths: rec.rawMediaPaths,
          score,
          matchedFields: [...matchedFields],
        });
      }
    }

    matches.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return b.date.localeCompare(a.date);
    });

    return matches.slice(0, limit);
  }
}
