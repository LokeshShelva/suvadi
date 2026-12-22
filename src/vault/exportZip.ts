import { zipSync, strToU8, type Zippable } from 'fflate';
import { readBlobBytes } from '../lib/blob';
import { formatDateYYYYMMDD } from './path';
import type { VirtualFS } from './types';

export interface ExportVaultResult {
  bytes: Uint8Array;
  fileName: string;
  fileCount: number;
  totalBytes: number;
}

/**
 * Exports the entire Virtual Vault as an Obsidian-compatible `.zip` archive.
 * Stores binary media with level 0 (store-only) for fast export and low phone memory.
 */
export async function buildVaultZip(
  fs: VirtualFS,
  options: { now?: Date; onProgress?: (done: number, total: number, path: string) => void } = {},
): Promise<ExportVaultResult> {
  const entries = await fs.listAllFiles();
  const zippable: Zippable = {};
  let totalBytes = 0;

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (!entry) continue;

    if (entry.isBinary) {
      const { blob } = await fs.readBinary(entry.path);
      const data = await readBlobBytes(blob);
      totalBytes += data.byteLength;
      // Store already-compressed photos/audio without re-compressing
      zippable[entry.path] = [data, { level: 0 }];
    } else {
      const text = await fs.readText(entry.path);
      const data = strToU8(text);
      totalBytes += data.byteLength;
      zippable[entry.path] = [data, { level: 6 }];
    }

    options.onProgress?.(i + 1, entries.length, entry.path);
  }

  const bytes = zipSync(zippable);
  const dateStr = formatDateYYYYMMDD(options.now ?? new Date());
  return {
    bytes,
    fileName: `second-brain-vault-${dateStr}.zip`,
    fileCount: entries.length,
    totalBytes,
  };
}

/**
 * Triggers a browser file download of the exported Obsidian Vault `.zip`.
 */
export async function downloadVaultZip(
  fs: VirtualFS,
  onProgress?: (done: number, total: number, path: string) => void,
): Promise<ExportVaultResult> {
  const result = await buildVaultZip(fs, { onProgress });
  const copy = new Uint8Array(result.bytes);
  const blob = new Blob([copy], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = result.fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return result;
}
