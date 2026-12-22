export interface AudioCodecChoice {
  mimeType: string;
  extension: 'm4a' | 'webm' | 'ogg';
}

/**
 * Preferred MediaRecorder MIME types in cross-platform order.
 * iOS Safari supports audio/mp4; Android Chrome and desktop Chromium prefer audio/webm;codecs=opus.
 */
export const PREFERRED_AUDIO_CODECS: readonly AudioCodecChoice[] = [
  { mimeType: 'audio/mp4', extension: 'm4a' },
  { mimeType: 'audio/webm;codecs=opus', extension: 'webm' },
  { mimeType: 'audio/webm', extension: 'webm' },
  { mimeType: 'audio/ogg;codecs=opus', extension: 'ogg' },
];

export function selectAudioCodec(
  isTypeSupported: (mimeType: string) => boolean = defaultIsTypeSupported,
): AudioCodecChoice | null {
  for (const candidate of PREFERRED_AUDIO_CODECS) {
    if (isTypeSupported(candidate.mimeType)) {
      return candidate;
    }
  }
  return null;
}

function defaultIsTypeSupported(mimeType: string): boolean {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return false;
  }
  return MediaRecorder.isTypeSupported(mimeType);
}

export interface StorageProbeResult {
  opfsSupported: boolean;
  opfsRoundTripOk: boolean;
  persistSupported: boolean;
  persisted: boolean | null;
  usageBytes: number | null;
  quotaBytes: number | null;
  error?: string;
}

/**
 * Probes OPFS byte-for-byte write/read/delete, storage estimate, and persist() status.
 */
export async function probeBrowserStorage(): Promise<StorageProbeResult> {
  const result: StorageProbeResult = {
    opfsSupported: false,
    opfsRoundTripOk: false,
    persistSupported: typeof navigator !== 'undefined' && typeof navigator.storage?.persist === 'function',
    persisted: null,
    usageBytes: null,
    quotaBytes: null,
  };

  if (typeof navigator === 'undefined' || !navigator.storage) {
    result.error = 'navigator.storage API is unavailable in this environment.';
    return result;
  }

  try {
    if (typeof navigator.storage.estimate === 'function') {
      const estimate = await navigator.storage.estimate();
      result.usageBytes = estimate.usage ?? null;
      result.quotaBytes = estimate.quota ?? null;
    }
    if (typeof navigator.storage.persisted === 'function') {
      result.persisted = await navigator.storage.persisted();
    }
  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err);
  }

  if (typeof navigator.storage.getDirectory !== 'function') {
    return result;
  }

  result.opfsSupported = true;
  const probeFileName = `__sb_probe_${Date.now()}.bin`;
  const testBytes = new Uint8Array([0x53, 0x42, 0x00, 0xff, 0x10, 0x20, 0x7f, 0x80]);

  try {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle(probeFileName, { create: true });
    const writable = await handle.createWritable();
    await writable.write(testBytes);
    await writable.close();

    const file = await handle.getFile();
    const readBytes = new Uint8Array(await file.arrayBuffer());
    result.opfsRoundTripOk =
      readBytes.length === testBytes.length &&
      readBytes.every((b, i) => b === testBytes[i]);

    await root.removeEntry(probeFileName);
  } catch (err) {
    result.opfsRoundTripOk = false;
    result.error = err instanceof Error ? err.message : String(err);
  }

  return result;
}
