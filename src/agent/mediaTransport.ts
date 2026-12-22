import type { Part } from '@google/genai';
import { readBlobBytes } from '../lib/blob';
import type { VirtualFS } from '../vault/types';
import type { FilesApiClient } from './types';

/**
 * Gemini API accepts up to 100 MB inline requests (including base64 ~1.33x expansion).
 * Use a conservative 70 MB raw ceiling by default (configurable lower on mobile for RAM safety — U5).
 */
export const DEFAULT_INLINE_LIMIT_BYTES = 70 * 1024 * 1024;
/** 46 hours (2-hour safety margin inside Gemini Files API's 48h TTL). */
export const FILES_API_CACHE_TTL_MS = 46 * 60 * 60 * 1000;

export function bytesToBase64(bytes: Uint8Array): string {
  // Chunked conversion avoids call-stack overflow on multi-MB binary arrays
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...chunk));
  }
  return btoa(parts.join(''));
}

export async function computeBlobFingerprint(blob: Blob, bytes?: Uint8Array): Promise<string> {
  const data = bytes ?? (await readBlobBytes(blob));
  if (typeof crypto !== 'undefined' && typeof crypto.subtle?.digest === 'function') {
    const copy = new Uint8Array(data);
    const digest = await crypto.subtle.digest('SHA-256', copy);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Lightweight deterministic fallback hash for non-crypto test environments
  let hash = 2166136261;
  for (let i = 0; i < data.length; i += 1) {
    hash ^= data[i] ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  return `fnv-${data.length}-${(hash >>> 0).toString(16)}`;
}

export interface MediaTransportOptions {
  inlineLimitBytes?: number;
  maxPollAttempts?: number;
  pollIntervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface PreparedMediaPart {
  part: Part;
  transport: 'inline' | 'files_api';
  estimatedPayloadBytes: number;
  cacheHit?: boolean;
}

/**
 * Prepares a Vault binary blob (or ephemeral voice query blob) for Gemini multimodal input.
 * - Uses inline base64 when total projected request size stays under `inlineLimitBytes`.
 * - Uses Gemini Files API + IndexedDB URI cache (46h TTL) for larger media.
 */
export class MediaTransport {
  private readonly inlineLimitBytes: number;
  private readonly maxPollAttempts: number;
  private readonly pollIntervalMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;

  constructor(
    private readonly fs: VirtualFS,
    private readonly filesClient: FilesApiClient,
    options: MediaTransportOptions = {},
  ) {
    this.inlineLimitBytes = options.inlineLimitBytes ?? DEFAULT_INLINE_LIMIT_BYTES;
    this.maxPollAttempts = options.maxPollAttempts ?? 15;
    this.pollIntervalMs = options.pollIntervalMs ?? 1000;
    this.sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = options.now ?? (() => Date.now());
  }

  estimateInlineBytes(rawBytes: number): number {
    return Math.ceil(rawBytes * 1.34);
  }

  async prepareVaultMedia(
    vaultPath: string,
    blob: Blob,
    mimeType: string,
    currentInlineBytes = 0,
  ): Promise<PreparedMediaPart> {
    const projectedBytes = currentInlineBytes + this.estimateInlineBytes(blob.size);
    if (projectedBytes <= this.inlineLimitBytes) {
      const bytes = await readBlobBytes(blob);
      return {
        part: {
          inlineData: {
            data: bytesToBase64(bytes),
            mimeType,
          },
        },
        transport: 'inline',
        estimatedPayloadBytes: this.estimateInlineBytes(bytes.byteLength),
      };
    }

    const bytes = await readBlobBytes(blob);
    const fileHash = await computeBlobFingerprint(blob, bytes);

    // Check IndexedDB URI cache first
    const cached = await this.fs.getCachedFileUri(vaultPath);
    if (
      cached &&
      cached.fileHash === fileHash &&
      new Date(cached.expiresAt).getTime() > this.now()
    ) {
      try {
        const remote = await this.filesClient.getFile(cached.fileName);
        if (remote.state === 'ACTIVE' && remote.uri) {
          return {
            part: {
              fileData: {
                fileUri: remote.uri,
                mimeType: remote.mimeType || mimeType,
              },
            },
            transport: 'files_api',
            estimatedPayloadBytes: 0,
            cacheHit: true,
          };
        }
      } catch {
        // Stale or 404 URI — evict and re-upload below
        await this.fs.deleteCachedFileUri(vaultPath);
      }
    }

    // Upload fresh to Gemini Files API and poll until ACTIVE
    const uploaded = await this.filesClient.uploadFile(blob, mimeType, vaultPath);
    const ready = await this.waitForActive(uploaded.name, uploaded);

    await this.fs.putCachedFileUri({
      vaultPath,
      fileHash,
      fileName: ready.name,
      fileUri: ready.uri,
      mimeType: ready.mimeType || mimeType,
      expiresAt: new Date(this.now() + FILES_API_CACHE_TTL_MS).toISOString(),
    });

    return {
      part: {
        fileData: {
          fileUri: ready.uri,
          mimeType: ready.mimeType || mimeType,
        },
      },
      transport: 'files_api',
      estimatedPayloadBytes: 0,
      cacheHit: false,
    };
  }

  async prepareEphemeralBlob(
    blob: Blob,
    mimeType: string,
    displayName = 'voice-query',
    currentInlineBytes = 0,
  ): Promise<PreparedMediaPart> {
    const projectedBytes = currentInlineBytes + this.estimateInlineBytes(blob.size);
    if (projectedBytes <= this.inlineLimitBytes) {
      const bytes = await readBlobBytes(blob);
      return {
        part: {
          inlineData: {
            data: bytesToBase64(bytes),
            mimeType,
          },
        },
        transport: 'inline',
        estimatedPayloadBytes: this.estimateInlineBytes(bytes.byteLength),
      };
    }

    const uploaded = await this.filesClient.uploadFile(blob, mimeType, displayName);
    const ready = await this.waitForActive(uploaded.name, uploaded);
    return {
      part: {
        fileData: {
          fileUri: ready.uri,
          mimeType: ready.mimeType || mimeType,
        },
      },
      transport: 'files_api',
      estimatedPayloadBytes: 0,
      cacheHit: false,
    };
  }

  private async waitForActive(
    name: string,
    initial: { name: string; uri: string; state: string; mimeType: string },
  ): Promise<{ name: string; uri: string; state: string; mimeType: string }> {
    let current = initial;
    for (let attempt = 0; attempt < this.maxPollAttempts; attempt += 1) {
      if (current.state === 'ACTIVE') return current;
      if (current.state === 'FAILED') {
        throw new Error(`Gemini Files API failed to process file "${name}".`);
      }
      await this.sleep(this.pollIntervalMs);
      current = await this.filesClient.getFile(name);
    }
    throw new Error(`Timed out waiting for Gemini file "${name}" to become ACTIVE (last state: ${current.state}).`);
  }
}
