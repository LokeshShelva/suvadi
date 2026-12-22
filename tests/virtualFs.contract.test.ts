import { describe, expect, it } from 'vitest';
import { readBlobBytes } from '../src/lib/blob';
import {
  BrowserVirtualFS,
  InMemoryVirtualFS,
  ensureVaultInitialized,
  VAULT_META_FILES,
  type BlobStoreAdapter,
  type VirtualFS,
} from '../src/vault';

class MockBlobStore implements BlobStoreAdapter {
  readonly isOpfs = false;
  private blobs = new Map<string, Blob>();
  async put(blobId: string, blob: Blob): Promise<void> {
    this.blobs.set(blobId, blob);
  }
  async get(blobId: string): Promise<Blob | null> {
    return this.blobs.get(blobId) ?? null;
  }
  async delete(blobId: string): Promise<void> {
    this.blobs.delete(blobId);
  }
}

function runVirtualFsContract(name: string, createFs: () => Promise<VirtualFS>) {
  describe(`VirtualFS contract (${name})`, () => {
    it('bootstraps vault idempotently without overwriting user RULES.md edits', async () => {
      const fs = await createFs();
      await ensureVaultInitialized(fs);
      expect(await fs.exists(VAULT_META_FILES.RULES)).toBe(true);
      expect(await fs.exists(VAULT_META_FILES.INDEX)).toBe(true);
      expect(await fs.exists(VAULT_META_FILES.LOG)).toBe(true);

      await fs.writeText(VAULT_META_FILES.RULES, '# Custom Rules\n- Keep my edit');
      await ensureVaultInitialized(fs);
      expect(await fs.readText(VAULT_META_FILES.RULES)).toBe('# Custom Rules\n- Keep my edit');
    });

    it('writes, reads, lists, and moves text & binary blobs byte-for-byte', async () => {
      const fs = await createFs();
      await fs.writeText('Notes/a.md', 'Hello हिन्दी');
      const rawBytes = new Uint8Array([1, 2, 3, 250, 255, 0, 42]);
      await fs.writeBinary('_inbox/b1/photo_1.jpg', new Blob([rawBytes], { type: 'image/jpeg' }));

      expect(await fs.readText('Notes/a.md')).toBe('Hello हिन्दी');
      const bin = await fs.readBinary('_inbox/b1/photo_1.jpg');
      expect(bin.mimeType).toBe('image/jpeg');
      expect(await readBlobBytes(bin.blob)).toEqual(rawBytes);

      // O(1) move preserves binary payload & updates URI cache key
      await fs.putCachedFileUri({
        vaultPath: '_inbox/b1/photo_1.jpg',
        fileHash: 'abc',
        fileName: 'files/123',
        fileUri: 'https://example.com/files/123',
        mimeType: 'image/jpeg',
        expiresAt: '2026-12-24T00:00:00.000Z',
      });

      await fs.move('_inbox/b1/photo_1.jpg', 'assets/2026-12/moved.jpg');
      expect(await fs.exists('_inbox/b1/photo_1.jpg')).toBe(false);
      expect(await fs.exists('assets/2026-12/moved.jpg')).toBe(true);

      const movedBin = await fs.readBinary('assets/2026-12/moved.jpg');
      expect(await readBlobBytes(movedBin.blob)).toEqual(rawBytes);

      const movedCache = await fs.getCachedFileUri('assets/2026-12/moved.jpg');
      expect(movedCache?.fileName).toBe('files/123');
      expect(await fs.getCachedFileUri('_inbox/b1/photo_1.jpg')).toBeNull();

      // Reject overwriting existing destination by default
      await expect(fs.move('Notes/a.md', 'assets/2026-12/moved.jpg')).rejects.toThrow(/exists/i);

      const rootListing = await fs.list('');
      expect(rootListing.map((e) => e.name)).toEqual(expect.arrayContaining(['Notes', '_inbox', 'assets']));

      const allFiles = await fs.listAllFiles();
      expect(allFiles.map((f) => f.path)).toEqual(['assets/2026-12/moved.jpg', 'Notes/a.md']);
    });

    it('stores and filters CaptureBundleRecords', async () => {
      const fs = await createFs();
      await fs.putBundle({
        id: 'b1',
        inboxPath: '_inbox/b1',
        status: 'in_inbox',
        createdAt: '2026-12-22T10:00:00Z',
        updatedAt: '2026-12-22T10:00:00Z',
        files: ['_inbox/b1/raw_note.txt'],
      });
      await fs.putBundle({
        id: 'b2',
        inboxPath: '_inbox/b2',
        status: 'filed',
        createdAt: '2026-12-22T11:00:00Z',
        updatedAt: '2026-12-22T11:00:00Z',
        files: ['_inbox/b2/raw_note.txt'],
      });

      expect((await fs.listBundles('in_inbox')).map((b) => b.id)).toEqual(['b1']);
      expect((await fs.getBundle('b2'))?.status).toBe('filed');
    });
  });
}

runVirtualFsContract('InMemoryVirtualFS', async () => new InMemoryVirtualFS());
runVirtualFsContract(
  'BrowserVirtualFS',
  async () => new BrowserVirtualFS({
    dbName: `sb-test-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    blobStore: new MockBlobStore(),
  }),
);
