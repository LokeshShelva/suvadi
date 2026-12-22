import { describe, expect, it } from 'vitest';
import {
  BrowserVirtualFS,
  InMemoryVirtualFS,
  RawInvariantError,
  SEARCH_INDEX_STORE_NAME,
  SearchIndex,
  assertRawInvariant,
  createIdbSearchPersistence,
  createVaultToolkit,
  ensureVaultInitialized,
  isCompanionNotePath,
  serializeCompanionNote,
  splitFrontmatter,
  type BlobStoreAdapter,
} from '../src/vault';

class TrackingBlobStore implements BlobStoreAdapter {
  readonly isOpfs = false;
  blobs = new Map<string, Blob>();
  deletedIds: string[] = [];
  async put(blobId: string, blob: Blob): Promise<void> {
    this.blobs.set(blobId, blob);
  }
  async get(blobId: string): Promise<Blob | null> {
    return this.blobs.get(blobId) ?? null;
  }
  async delete(blobId: string): Promise<void> {
    this.deletedIds.push(blobId);
    this.blobs.delete(blobId);
  }
}

function noteWith(opts: {
  title: string;
  date: string;
  type?: 'note' | 'voice' | 'image+note';
  folder: string;
  tags: string[];
  rawNote: string;
}): string {
  return serializeCompanionNote({
    frontmatter: {
      title: opts.title,
      date: opts.date,
      type: opts.type ?? 'note',
      folder: opts.folder,
      languages: ['en'],
      tags: opts.tags,
      summary: `${opts.title} summary`,
      visual_description: '',
      visible_text: '',
      audio_topics: [],
      key_quotes: [],
      keywords: [opts.title.toLowerCase()],
      entities: [],
      raw_media: [],
    },
    embeds: [],
    rawNote: opts.rawNote,
    aiUnderstanding: '',
    actionItems: [],
  });
}

describe('Vault edge cases', () => {
  it('handles splitFrontmatter CRLF, missing closing delimiter, and invalid companion note paths', () => {
    expect(splitFrontmatter('---\r\ntitle: Hi\r\n---\r\n\r\nBody').body).toBe('Body');
    expect(splitFrontmatter('---\ntitle: Unclosed\nBody').frontmatterRaw).toBeNull();
    expect(splitFrontmatter('---\ntitle: BadEnd\n---notnewline').frontmatterRaw).toBeNull();

    expect(isCompanionNotePath('_meta/RULES.md')).toBe(false);
    expect(isCompanionNotePath('Daily/2026-12-22.md')).toBe(false);
    expect(isCompanionNotePath('_inbox/b1/note.md')).toBe(false);
    expect(isCompanionNotePath('assets/a.jpg')).toBe(false);
    expect(isCompanionNotePath('Notes/real.md')).toBe(true);
    expect(isCompanionNotePath('Archive/Notes/old.md')).toBe(true);

    const base = noteWith({ title: 'Base', date: '2026-12-22', folder: 'Notes', tags: [], rawNote: 'Keep exact words' });
    const badMerge = noteWith({ title: 'Merged', date: '2026-12-22', folder: 'Notes', tags: [], rawNote: 'Rewritten' });
    expect(() => assertRawInvariant(base, badMerge, { allowMergeAppend: true })).toThrow(RawInvariantError);
  });

  it('BrowserVirtualFS deletes blobs on text overwrite, deletes directories recursively, and persists SearchIndex', async () => {
    const blobStore = new TrackingBlobStore();
    const dbName = `sb-edge-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const fs = new BrowserVirtualFS({ dbName, blobStore });
    await ensureVaultInitialized(fs);

    await fs.writeBinary('_inbox/b1/photo.jpg', new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }));
    expect(blobStore.blobs.size).toBe(1);

    // Overwriting binary with text frees the OPFS blob
    await fs.writeText('_inbox/b1/photo.jpg', 'replaced');
    expect(blobStore.deletedIds.length).toBe(1);
    expect(blobStore.blobs.size).toBe(0);

    await fs.writeBinary('_inbox/b1/voice.m4a', new Blob([new Uint8Array([4, 5])], { type: 'audio/mp4' }));
    await fs.putCachedFileUri({
      vaultPath: '_inbox/b1/voice.m4a',
      fileHash: 'h',
      fileName: 'files/x',
      fileUri: 'u',
      mimeType: 'audio/mp4',
      expiresAt: '2026-12-30T00:00:00Z',
    });

    // Directory recursive delete cleans files, blobs, and URI cache
    await fs.deleteEntry('_inbox/b1');
    expect(await fs.exists('_inbox/b1')).toBe(false);
    expect(await fs.exists('_inbox/b1/voice.m4a')).toBe(false);
    expect(await fs.getCachedFileUri('_inbox/b1/voice.m4a')).toBeNull();
    expect(blobStore.blobs.size).toBe(0);

    // SearchIndex IndexedDB persistence round-trip
    const persistence = createIdbSearchPersistence(() => fs.getSharedDB(), SEARCH_INDEX_STORE_NAME);
    const index1 = new SearchIndex(persistence);
    const md = noteWith({ title: 'Persisted Note', date: '2026-12-20', folder: 'Notes', tags: ['idb'], rawNote: 'Saved in IDB' });
    await fs.writeText('Notes/persisted.md', md);
    await index1.indexNote('Notes/persisted.md', md);

    const index2 = new SearchIndex(persistence);
    await index2.hydrate();
    expect(index2.size()).toBe(1);
    expect(index2.search('Persisted')[0]?.path).toBe('Notes/persisted.md');

    // rebuildFromVault removes stale deleted entries and skips non-companion paths
    await fs.writeText('Notes/fresh.md', noteWith({ title: 'Fresh', date: '2026-12-21', folder: 'Projects', tags: ['work'], rawNote: 'New' }));
    await fs.deleteEntry('Notes/persisted.md');
    const count = await index2.rebuildFromVault(fs);
    expect(count).toBe(1);
    expect(index2.search('Persisted')).toHaveLength(0);
    expect(index2.search('Fresh')[0]?.path).toBe('Notes/fresh.md');
  });

  it('supports all SearchIndex filters, empty query, linear scan filters, and idempotent archive_file', async () => {
    const fs = new InMemoryVirtualFS();
    const index = new SearchIndex();
    await ensureVaultInitialized(fs);

    const n1 = noteWith({ title: 'Alpha', date: '2026-12-01', type: 'note', folder: 'Notes', tags: ['home'], rawNote: 'alpha body' });
    const n2 = noteWith({ title: 'Beta', date: '2026-12-10', type: 'voice', folder: 'Projects', tags: ['work'], rawNote: 'beta body' });
    const n3 = noteWith({ title: 'Gamma', date: '2026-12-20', type: 'image+note', folder: 'Finance', tags: ['home', 'bill'], rawNote: 'gamma body' });

    await fs.writeText('Notes/alpha.md', n1);
    await fs.writeText('Projects/beta.md', n2);
    await fs.writeText('Finance/gamma.md', n3);
    await index.rebuildFromVault(fs);

    expect(index.search('')).toHaveLength(3);
    expect(index.search('', { limit: 2 })).toHaveLength(2);
    expect(index.search('', { type: 'voice' }).map((m) => m.title)).toEqual(['Beta']);
    expect(index.search('', { tag: '#home' }).map((m) => m.title).sort()).toEqual(['Alpha', 'Gamma']);
    expect(index.search('', { folder: 'Projects' }).map((m) => m.title)).toEqual(['Beta']);
    expect(index.search('', { dateFrom: '2026-12-05', dateTo: '2026-12-15' }).map((m) => m.title)).toEqual(['Beta']);

    // Linear scan fallback (no index)
    const noIdxTools = createVaultToolkit(fs);
    expect(
      (await noIdxTools.search_text('body', { folder: 'Finance', tag: 'bill', type: 'image+note', dateFrom: '2026-12-15', dateTo: '2026-12-25' })).map((m) => m.path),
    ).toEqual(['Finance/gamma.md']);

    // Idempotent archiving of already-archived file
    const tools = createVaultToolkit(fs, index);
    const first = await tools.archive_file('Notes/alpha.md');
    const second = await tools.archive_file(first.dest);
    expect(second.dest).toBe(first.dest);
  });
});
