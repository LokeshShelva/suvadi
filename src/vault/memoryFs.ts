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

interface StoredFile {
  kind: 'text' | 'binary';
  text?: string;
  blob?: Blob;
  mimeType: string;
  sizeBytes: number;
  updatedAt: string;
}

/**
 * Pure in-memory VirtualFS implementation for deterministic unit testing.
 */
export class InMemoryVirtualFS implements VirtualFS {
  private files = new Map<string, StoredFile>();
  private dirs = new Set<string>();
  private bundles = new Map<string, CaptureBundleRecord>();
  private fileUriCache = new Map<string, CachedFileUri>();

  private touchParentDirs(filePath: string): void {
    let dir = getParentDir(filePath);
    while (dir) {
      this.dirs.add(dir);
      dir = getParentDir(dir);
    }
  }

  async ensureDir(dirPath: string): Promise<void> {
    const norm = normalizeVaultPath(dirPath, { allowRoot: true });
    if (!norm) return;
    const parts = norm.split('/');
    let current = '';
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      this.dirs.add(current);
    }
  }

  async writeText(path: string, content: string, mimeType?: string): Promise<void> {
    const norm = normalizeVaultPath(path);
    this.touchParentDirs(norm);
    const sizeBytes = new TextEncoder().encode(content).byteLength;
    this.files.set(norm, {
      kind: 'text',
      text: content,
      mimeType: mimeType ?? guessMimeType(norm),
      sizeBytes,
      updatedAt: new Date().toISOString(),
    });
  }

  async writeBinary(path: string, blob: Blob, mimeType?: string): Promise<void> {
    const norm = normalizeVaultPath(path);
    this.touchParentDirs(norm);
    const resolvedMime = mimeType ?? (blob.type || guessMimeType(norm));
    const storedBlob = blob.type === resolvedMime ? blob : new Blob([blob], { type: resolvedMime });
    this.files.set(norm, {
      kind: 'binary',
      blob: storedBlob,
      mimeType: resolvedMime,
      sizeBytes: storedBlob.size,
      updatedAt: new Date().toISOString(),
    });
  }

  async readText(path: string): Promise<string> {
    const norm = normalizeVaultPath(path);
    const file = this.files.get(norm);
    if (!file) throw new Error(`File not found: ${norm}`);
    if (file.kind === 'binary') throw new Error(`File is binary, use readBinary(): ${norm}`);
    return file.text ?? '';
  }

  async readBinary(path: string): Promise<{ blob: Blob; mimeType: string }> {
    const norm = normalizeVaultPath(path);
    const file = this.files.get(norm);
    if (!file) throw new Error(`File not found: ${norm}`);
    if (file.kind === 'text') {
      const blob = new Blob([file.text ?? ''], { type: file.mimeType });
      return { blob, mimeType: file.mimeType };
    }
    if (!file.blob) throw new Error(`Binary payload missing: ${norm}`);
    return { blob: file.blob, mimeType: file.mimeType };
  }

  async readFile(path: string): Promise<ReadResult> {
    const norm = normalizeVaultPath(path);
    const file = this.files.get(norm);
    if (!file) throw new Error(`File not found: ${norm}`);
    if (file.kind === 'text') {
      return {
        kind: 'text',
        path: norm,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
        content: file.text ?? '',
        updatedAt: file.updatedAt,
      };
    }
    if (!file.blob) throw new Error(`Binary payload missing: ${norm}`);
    return {
      kind: 'binary',
      path: norm,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
      blob: file.blob,
      updatedAt: file.updatedAt,
    };
  }

  async exists(path: string): Promise<boolean> {
    const norm = normalizeVaultPath(path, { allowRoot: true });
    if (!norm) return true;
    return this.files.has(norm) || this.dirs.has(norm);
  }

  async stat(path: string): Promise<VaultEntry | null> {
    const norm = normalizeVaultPath(path);
    const file = this.files.get(norm);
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
    if (this.dirs.has(norm)) {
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
    const seen = new Map<string, VaultEntry>();

    for (const dir of this.dirs) {
      if (dir === normDir || !dir.startsWith(prefix)) continue;
      const rest = dir.slice(prefix.length);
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

    for (const [filePath, file] of this.files.entries()) {
      if (!filePath.startsWith(prefix)) continue;
      const rest = filePath.slice(prefix.length);
      const slashIdx = rest.indexOf('/');
      if (slashIdx === -1) {
        seen.set(filePath, {
          path: filePath,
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
    const out: VaultEntry[] = [];
    for (const [path, file] of this.files.entries()) {
      out.push({
        path,
        name: getBaseName(path),
        kind: 'file',
        sizeBytes: file.sizeBytes,
        mimeType: file.mimeType,
        isBinary: file.kind === 'binary',
        updatedAt: file.updatedAt,
      });
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  async move(srcPath: string, destPath: string, options: { overwrite?: boolean } = {}): Promise<void> {
    const normSrc = normalizeVaultPath(srcPath);
    const normDest = normalizeVaultPath(destPath);
    if (normSrc === normDest) return;

    const srcFile = this.files.get(normSrc);
    if (!srcFile) throw new Error(`Source file not found: ${normSrc}`);
    if (this.files.has(normDest) && !options.overwrite) {
      throw new Error(`Destination already exists: ${normDest}`);
    }

    this.touchParentDirs(normDest);
    this.files.set(normDest, { ...srcFile, updatedAt: new Date().toISOString() });
    this.files.delete(normSrc);

    const cached = this.fileUriCache.get(normSrc);
    if (cached) {
      this.fileUriCache.delete(normSrc);
      this.fileUriCache.set(normDest, { ...cached, vaultPath: normDest });
    }
  }

  async deleteEntry(path: string): Promise<void> {
    const norm = normalizeVaultPath(path);
    if (this.files.has(norm)) {
      this.files.delete(norm);
      this.fileUriCache.delete(norm);
      return;
    }
    if (this.dirs.has(norm)) {
      const prefix = `${norm}/`;
      for (const f of [...this.files.keys()]) {
        if (f.startsWith(prefix)) {
          this.files.delete(f);
          this.fileUriCache.delete(f);
        }
      }
      for (const d of [...this.dirs]) {
        if (d === norm || d.startsWith(prefix)) {
          this.dirs.delete(d);
        }
      }
    }
  }

  async getBundle(id: string): Promise<CaptureBundleRecord | null> {
    const rec = this.bundles.get(id);
    return rec ? { ...rec, files: [...rec.files] } : null;
  }

  async listBundles(status?: BundleStatus): Promise<CaptureBundleRecord[]> {
    const all = [...this.bundles.values()];
    const filtered = status ? all.filter((b) => b.status === status) : all;
    return filtered
      .map((b) => ({ ...b, files: [...b.files] }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async putBundle(record: CaptureBundleRecord): Promise<void> {
    this.bundles.set(record.id, { ...record, files: [...record.files] });
  }

  async getCachedFileUri(vaultPath: string): Promise<CachedFileUri | null> {
    const norm = normalizeVaultPath(vaultPath);
    const rec = this.fileUriCache.get(norm);
    return rec ? { ...rec } : null;
  }

  async putCachedFileUri(record: CachedFileUri): Promise<void> {
    const norm = normalizeVaultPath(record.vaultPath);
    this.fileUriCache.set(norm, { ...record, vaultPath: norm });
  }

  async deleteCachedFileUri(vaultPath: string): Promise<void> {
    const norm = normalizeVaultPath(vaultPath);
    this.fileUriCache.delete(norm);
  }

  async getStorageStatus(): Promise<StorageStatus> {
    let usageBytes = 0;
    for (const file of this.files.values()) {
      usageBytes += file.sizeBytes;
    }
    return {
      opfsSupported: true,
      persisted: true,
      usageBytes,
      quotaBytes: null,
    };
  }
}
