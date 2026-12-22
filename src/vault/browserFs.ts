import type {
  BundleStatus,
  CachedFileUri,
  CaptureBundleRecord,
  ReadResult,
  StorageStatus,
  VaultEntry,
  VirtualFS,
} from './types';
import { getBaseName, getParentDir, guessMimeType, normalizeVaultPath } from './path';

const DB_NAME = 'second-brain-vault-v1';
const DB_VERSION = 1;

const STORE_FILES = 'files';
const STORE_DIRS = 'dirs';
const STORE_BUNDLES = 'bundles';
const STORE_URI_CACHE = 'file_uri_cache';
const STORE_SEARCH = 'search_index';

export interface BlobStoreAdapter {
  readonly isOpfs: boolean;
  put(blobId: string, blob: Blob): Promise<void>;
  get(blobId: string): Promise<Blob | null>;
  delete(blobId: string): Promise<void>;
}

/**
 * Flat OPFS blob store (addresses U4: avoids nested OPFS directories and makes move_file O(1)).
 */
export class OpfsBlobStore implements BlobStoreAdapter {
  readonly isOpfs = true;
  private dirPromise: Promise<FileSystemDirectoryHandle> | null = null;

  private getBlobDir(): Promise<FileSystemDirectoryHandle> {
    if (!this.dirPromise) {
      this.dirPromise = (async () => {
        const root = await navigator.storage.getDirectory();
        return root.getDirectoryHandle('sb_blobs_v1', { create: true });
      })();
    }
    return this.dirPromise;
  }

  async put(blobId: string, blob: Blob): Promise<void> {
    const dir = await this.getBlobDir();
    const handle = await dir.getFileHandle(blobId, { create: true });
    const writable = await handle.createWritable();
    await writable.write(blob);
    await writable.close();
  }

  async get(blobId: string): Promise<Blob | null> {
    try {
      const dir = await this.getBlobDir();
      const handle = await dir.getFileHandle(blobId, { create: false });
      return await handle.getFile();
    } catch {
      return null;
    }
  }

  async delete(blobId: string): Promise<void> {
    try {
      const dir = await this.getBlobDir();
      await dir.removeEntry(blobId);
    } catch {
      // Ignore missing blob on cleanup
    }
  }
}

interface StoredFileMeta {
  path: string;
  kind: 'text' | 'binary';
  text?: string;
  blobId?: string;
  mimeType: string;
  sizeBytes: number;
  updatedAt: string;
}

function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function openVaultDB(dbName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_FILES)) {
        db.createObjectStore(STORE_FILES, { keyPath: 'path' });
      }
      if (!db.objectStoreNames.contains(STORE_DIRS)) {
        db.createObjectStore(STORE_DIRS, { keyPath: 'path' });
      }
      if (!db.objectStoreNames.contains(STORE_BUNDLES)) {
        db.createObjectStore(STORE_BUNDLES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_URI_CACHE)) {
        db.createObjectStore(STORE_URI_CACHE, { keyPath: 'vaultPath' });
      }
      if (!db.objectStoreNames.contains(STORE_SEARCH)) {
        db.createObjectStore(STORE_SEARCH, { keyPath: 'path' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB.'));
  });
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed.'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed.'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted.'));
  });
}

export class BrowserVirtualFS implements VirtualFS {
  private dbPromise: Promise<IDBDatabase> | null = null;
  private readonly blobStore: BlobStoreAdapter;
  private readonly dbName: string;

  constructor(options: { dbName?: string; blobStore?: BlobStoreAdapter } = {}) {
    this.dbName = options.dbName ?? DB_NAME;
    this.blobStore = options.blobStore ?? new OpfsBlobStore();
  }

  private getDB(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = openVaultDB(this.dbName);
    }
    return this.dbPromise;
  }

  async close(): Promise<void> {
    if (this.dbPromise) {
      const db = await this.dbPromise;
      db.close();
      this.dbPromise = null;
    }
  }

  private async putParentDirs(path: string): Promise<void> {
    const dirsToAdd: string[] = [];
    let dir = getParentDir(path);
    while (dir) {
      dirsToAdd.push(dir);
      dir = getParentDir(dir);
    }
    if (dirsToAdd.length === 0) return;

    const db = await this.getDB();
    const tx = db.transaction(STORE_DIRS, 'readwrite');
    const store = tx.objectStore(STORE_DIRS);
    for (const d of dirsToAdd) {
      store.put({ path: d });
    }
    await txDone(tx);
  }

  async ensureDir(dirPath: string): Promise<void> {
    const norm = normalizeVaultPath(dirPath, { allowRoot: true });
    if (!norm) return;
    const parts = norm.split('/');
    const db = await this.getDB();
    const tx = db.transaction(STORE_DIRS, 'readwrite');
    const store = tx.objectStore(STORE_DIRS);
    let current = '';
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      store.put({ path: current });
    }
    await txDone(tx);
  }

  private async getFileMeta(path: string): Promise<StoredFileMeta | undefined> {
    const db = await this.getDB();
    const tx = db.transaction(STORE_FILES, 'readonly');
    return reqToPromise<StoredFileMeta | undefined>(tx.objectStore(STORE_FILES).get(path));
  }

  async writeText(path: string, content: string, mimeType?: string): Promise<void> {
    const norm = normalizeVaultPath(path);
    const existing = await this.getFileMeta(norm);
    if (existing?.kind === 'binary' && existing.blobId) {
      await this.blobStore.delete(existing.blobId);
    }
    await this.putParentDirs(norm);

    const db = await this.getDB();
    const tx = db.transaction(STORE_FILES, 'readwrite');
    const meta: StoredFileMeta = {
      path: norm,
      kind: 'text',
      text: content,
      mimeType: mimeType ?? guessMimeType(norm),
      sizeBytes: new TextEncoder().encode(content).byteLength,
      updatedAt: new Date().toISOString(),
    };
    tx.objectStore(STORE_FILES).put(meta);
    await txDone(tx);
  }

  async writeBinary(path: string, blob: Blob, mimeType?: string): Promise<void> {
    const norm = normalizeVaultPath(path);
    const existing = await this.getFileMeta(norm);
    const resolvedMime = mimeType ?? (blob.type || guessMimeType(norm));
    const storedBlob = blob.type === resolvedMime ? blob : new Blob([blob], { type: resolvedMime });
    const blobId = existing?.kind === 'binary' && existing.blobId ? existing.blobId : makeId();

    await this.blobStore.put(blobId, storedBlob);
    await this.putParentDirs(norm);

    const db = await this.getDB();
    const tx = db.transaction(STORE_FILES, 'readwrite');
    const meta: StoredFileMeta = {
      path: norm,
      kind: 'binary',
      blobId,
      mimeType: resolvedMime,
      sizeBytes: storedBlob.size,
      updatedAt: new Date().toISOString(),
    };
    tx.objectStore(STORE_FILES).put(meta);
    await txDone(tx);
  }

  async readText(path: string): Promise<string> {
    const norm = normalizeVaultPath(path);
    const meta = await this.getFileMeta(norm);
    if (!meta) throw new Error(`File not found: ${norm}`);
    if (meta.kind === 'binary') throw new Error(`File is binary, use readBinary(): ${norm}`);
    return meta.text ?? '';
  }

  async readBinary(path: string): Promise<{ blob: Blob; mimeType: string }> {
    const norm = normalizeVaultPath(path);
    const meta = await this.getFileMeta(norm);
    if (!meta) throw new Error(`File not found: ${norm}`);
    if (meta.kind === 'text') {
      return { blob: new Blob([meta.text ?? ''], { type: meta.mimeType }), mimeType: meta.mimeType };
    }
    if (!meta.blobId) throw new Error(`Binary reference missing: ${norm}`);
    const blob = await this.blobStore.get(meta.blobId);
    if (!blob) throw new Error(`Binary blob missing in storage: ${norm}`);
    const typedBlob = blob.type === meta.mimeType ? blob : new Blob([blob], { type: meta.mimeType });
    return { blob: typedBlob, mimeType: meta.mimeType };
  }

  async readFile(path: string): Promise<ReadResult> {
    const norm = normalizeVaultPath(path);
    const meta = await this.getFileMeta(norm);
    if (!meta) throw new Error(`File not found: ${norm}`);
    if (meta.kind === 'text') {
      return {
        kind: 'text',
        path: norm,
        mimeType: meta.mimeType,
        sizeBytes: meta.sizeBytes,
        content: meta.text ?? '',
        updatedAt: meta.updatedAt,
      };
    }
    if (!meta.blobId) throw new Error(`Binary reference missing: ${norm}`);
    const blob = await this.blobStore.get(meta.blobId);
    if (!blob) throw new Error(`Binary blob missing in storage: ${norm}`);
    const typedBlob = blob.type === meta.mimeType ? blob : new Blob([blob], { type: meta.mimeType });
    return {
      kind: 'binary',
      path: norm,
      mimeType: meta.mimeType,
      sizeBytes: meta.sizeBytes,
      blob: typedBlob,
      updatedAt: meta.updatedAt,
    };
  }

  async exists(path: string): Promise<boolean> {
    const norm = normalizeVaultPath(path, { allowRoot: true });
    if (!norm) return true;
    const db = await this.getDB();
    const tx = db.transaction([STORE_FILES, STORE_DIRS], 'readonly');
    const [file, dir] = await Promise.all([
      reqToPromise<StoredFileMeta | undefined>(tx.objectStore(STORE_FILES).get(norm)),
      reqToPromise<{ path: string } | undefined>(tx.objectStore(STORE_DIRS).get(norm)),
    ]);
    return Boolean(file || dir);
  }

  async stat(path: string): Promise<VaultEntry | null> {
    const norm = normalizeVaultPath(path);
    const db = await this.getDB();
    const tx = db.transaction([STORE_FILES, STORE_DIRS], 'readonly');
    const [file, dir] = await Promise.all([
      reqToPromise<StoredFileMeta | undefined>(tx.objectStore(STORE_FILES).get(norm)),
      reqToPromise<{ path: string } | undefined>(tx.objectStore(STORE_DIRS).get(norm)),
    ]);
    if (file) {
      return {
        path: norm,
        name: getBaseName(norm),
        kind: 'file',
        sizeBytes: file.sizeBytes,
        mimeType: file.mimeType,
        isBinary: file.kind === 'binary',
        updatedAt: file.updatedAt,
      };
    }
    if (dir) {
      return {
        path: norm,
        name: getBaseName(norm),
        kind: 'directory',
        sizeBytes: 0,
        mimeType: 'inode/directory',
        isBinary: false,
        updatedAt: '',
      };
    }
    return null;
  }

  async list(dirPath = ''): Promise<VaultEntry[]> {
    const normDir = normalizeVaultPath(dirPath, { allowRoot: true });
    const prefix = normDir ? `${normDir}/` : '';

    const db = await this.getDB();
    const tx = db.transaction([STORE_FILES, STORE_DIRS], 'readonly');
    const [allFiles, allDirs] = await Promise.all([
      reqToPromise<StoredFileMeta[]>(tx.objectStore(STORE_FILES).getAll()),
      reqToPromise<{ path: string }[]>(tx.objectStore(STORE_DIRS).getAll()),
    ]);

    const seen = new Map<string, VaultEntry>();

    for (const dir of allDirs) {
      if (dir.path === normDir || !dir.path.startsWith(prefix)) continue;
      const rest = dir.path.slice(prefix.length);
      const firstSeg = rest.split('/')[0];
      if (!firstSeg) continue;
      const childPath = normDir ? `${normDir}/${firstSeg}` : firstSeg;
      if (!seen.has(childPath)) {
        seen.set(childPath, {
          path: childPath,
          name: firstSeg,
          kind: 'directory',
          sizeBytes: 0,
          mimeType: 'inode/directory',
          isBinary: false,
          updatedAt: '',
        });
      }
    }

    for (const file of allFiles) {
      if (!file.path.startsWith(prefix)) continue;
      const rest = file.path.slice(prefix.length);
      const slashIdx = rest.indexOf('/');
      if (slashIdx === -1) {
        seen.set(file.path, {
          path: file.path,
          name: rest,
          kind: 'file',
          sizeBytes: file.sizeBytes,
          mimeType: file.mimeType,
          isBinary: file.kind === 'binary',
          updatedAt: file.updatedAt,
        });
      } else {
        const subDirName = rest.slice(0, slashIdx);
        const childPath = normDir ? `${normDir}/${subDirName}` : subDirName;
        if (!seen.has(childPath)) {
          seen.set(childPath, {
            path: childPath,
            name: subDirName,
            kind: 'directory',
            sizeBytes: 0,
            mimeType: 'inode/directory',
            isBinary: false,
            updatedAt: '',
          });
        }
      }
    }

    return [...seen.values()].sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }

  async listAllFiles(): Promise<VaultEntry[]> {
    const db = await this.getDB();
    const tx = db.transaction(STORE_FILES, 'readonly');
    const allFiles = await reqToPromise<StoredFileMeta[]>(tx.objectStore(STORE_FILES).getAll());
    return allFiles
      .map((file) => ({
        path: file.path,
        name: getBaseName(file.path),
        kind: 'file' as const,
        sizeBytes: file.sizeBytes,
        mimeType: file.mimeType,
        isBinary: file.kind === 'binary',
        updatedAt: file.updatedAt,
      }))
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  /**
   * O(1) move: re-keys IndexedDB metadata without copying multi-MB raw blobs in OPFS.
   */
  async move(srcPath: string, destPath: string, options: { overwrite?: boolean } = {}): Promise<void> {
    const normSrc = normalizeVaultPath(srcPath);
    const normDest = normalizeVaultPath(destPath);
    if (normSrc === normDest) return;

    const db = await this.getDB();
    const srcMeta = await this.getFileMeta(normSrc);
    if (!srcMeta) throw new Error(`Source file not found: ${normSrc}`);

    const destMeta = await this.getFileMeta(normDest);
    if (destMeta && !options.overwrite) {
      throw new Error(`Destination already exists: ${normDest}`);
    }
    if (destMeta?.kind === 'binary' && destMeta.blobId && destMeta.blobId !== srcMeta.blobId) {
      await this.blobStore.delete(destMeta.blobId);
    }

    await this.putParentDirs(normDest);

    const tx = db.transaction([STORE_FILES, STORE_URI_CACHE], 'readwrite');
    const filesStore = tx.objectStore(STORE_FILES);
    const cacheStore = tx.objectStore(STORE_URI_CACHE);

    filesStore.delete(normSrc);
    filesStore.put({ ...srcMeta, path: normDest, updatedAt: new Date().toISOString() });

    const cached = await reqToPromise<CachedFileUri | undefined>(cacheStore.get(normSrc));
    if (cached) {
      cacheStore.delete(normSrc);
      cacheStore.put({ ...cached, vaultPath: normDest });
    }
    await txDone(tx);
  }

  async deleteEntry(path: string): Promise<void> {
    const norm = normalizeVaultPath(path);
    const db = await this.getDB();
    const meta = await this.getFileMeta(norm);
    if (meta) {
      if (meta.kind === 'binary' && meta.blobId) {
        await this.blobStore.delete(meta.blobId);
      }
      const tx = db.transaction([STORE_FILES, STORE_URI_CACHE, STORE_SEARCH], 'readwrite');
      tx.objectStore(STORE_FILES).delete(norm);
      tx.objectStore(STORE_URI_CACHE).delete(norm);
      tx.objectStore(STORE_SEARCH).delete(norm);
      await txDone(tx);
      return;
    }

    // Remove directory and descendants
    const prefix = `${norm}/`;
    const txRead = db.transaction([STORE_FILES, STORE_DIRS], 'readonly');
    const [allFiles, allDirs] = await Promise.all([
      reqToPromise<StoredFileMeta[]>(txRead.objectStore(STORE_FILES).getAll()),
      reqToPromise<{ path: string }[]>(txRead.objectStore(STORE_DIRS).getAll()),
    ]);

    const filesToDelete = allFiles.filter((f) => f.path.startsWith(prefix));
    for (const f of filesToDelete) {
      if (f.kind === 'binary' && f.blobId) {
        await this.blobStore.delete(f.blobId);
      }
    }

    const tx = db.transaction([STORE_FILES, STORE_DIRS, STORE_URI_CACHE, STORE_SEARCH], 'readwrite');
    for (const f of filesToDelete) {
      tx.objectStore(STORE_FILES).delete(f.path);
      tx.objectStore(STORE_URI_CACHE).delete(f.path);
      tx.objectStore(STORE_SEARCH).delete(f.path);
    }
    for (const d of allDirs) {
      if (d.path === norm || d.path.startsWith(prefix)) {
        tx.objectStore(STORE_DIRS).delete(d.path);
      }
    }
    await txDone(tx);
  }

  async getBundle(id: string): Promise<CaptureBundleRecord | null> {
    const db = await this.getDB();
    const tx = db.transaction(STORE_BUNDLES, 'readonly');
    const rec = await reqToPromise<CaptureBundleRecord | undefined>(tx.objectStore(STORE_BUNDLES).get(id));
    return rec ? { ...rec, files: [...rec.files] } : null;
  }

  async listBundles(status?: BundleStatus): Promise<CaptureBundleRecord[]> {
    const db = await this.getDB();
    const tx = db.transaction(STORE_BUNDLES, 'readonly');
    const all = await reqToPromise<CaptureBundleRecord[]>(tx.objectStore(STORE_BUNDLES).getAll());
    const filtered = status ? all.filter((b) => b.status === status) : all;
    return filtered.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async putBundle(record: CaptureBundleRecord): Promise<void> {
    const db = await this.getDB();
    const tx = db.transaction(STORE_BUNDLES, 'readwrite');
    tx.objectStore(STORE_BUNDLES).put({ ...record, files: [...record.files] });
    await txDone(tx);
  }

  async getCachedFileUri(vaultPath: string): Promise<CachedFileUri | null> {
    const norm = normalizeVaultPath(vaultPath);
    const db = await this.getDB();
    const tx = db.transaction(STORE_URI_CACHE, 'readonly');
    const rec = await reqToPromise<CachedFileUri | undefined>(tx.objectStore(STORE_URI_CACHE).get(norm));
    return rec ? { ...rec } : null;
  }

  async putCachedFileUri(record: CachedFileUri): Promise<void> {
    const norm = normalizeVaultPath(record.vaultPath);
    const db = await this.getDB();
    const tx = db.transaction(STORE_URI_CACHE, 'readwrite');
    tx.objectStore(STORE_URI_CACHE).put({ ...record, vaultPath: norm });
    await txDone(tx);
  }

  async deleteCachedFileUri(vaultPath: string): Promise<void> {
    const norm = normalizeVaultPath(vaultPath);
    const db = await this.getDB();
    const tx = db.transaction(STORE_URI_CACHE, 'readwrite');
    tx.objectStore(STORE_URI_CACHE).delete(norm);
    await txDone(tx);
  }

  async getStorageStatus(): Promise<StorageStatus> {
    const status: StorageStatus = {
      opfsSupported: typeof navigator !== 'undefined' && typeof navigator.storage?.getDirectory === 'function',
      persisted: null,
      usageBytes: null,
      quotaBytes: null,
    };

    if (typeof navigator !== 'undefined' && navigator.storage) {
      try {
        if (typeof navigator.storage.persisted === 'function') {
          status.persisted = await navigator.storage.persisted();
        }
        if (typeof navigator.storage.estimate === 'function') {
          const est = await navigator.storage.estimate();
          status.usageBytes = est.usage ?? null;
          status.quotaBytes = est.quota ?? null;
        }
      } catch {
        // Ignore estimate errors in restricted contexts
      }
    }
    return status;
  }

  /** Helper for SearchIndex to share the same IndexedDB database. */
  async getSharedDB(): Promise<IDBDatabase> {
    return this.getDB();
  }
}

export const SEARCH_INDEX_STORE_NAME = STORE_SEARCH;
