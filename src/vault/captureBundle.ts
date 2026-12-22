import { extensionFromMime, guessMimeType } from './path';
import { VAULT_DIRS, type CaptureBundleRecord, type VirtualFS } from './types';

export interface CaptureBundleInput {
  text?: string;
  images?: Blob[];
  audio?: Blob[];
  now?: Date;
}

function makeBundleTimestampId(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  const rand = Math.random().toString(36).slice(2, 6);
  return `${y}-${m}-${d}T${hh}-${mm}-${ss}_${rand}`;
}

/**
 * Saves one raw Capture Bundle into `_inbox/<timestamp-id>/` without compressing or mutating media.
 */
export async function saveCaptureBundle(
  fs: VirtualFS,
  input: CaptureBundleInput,
): Promise<CaptureBundleRecord> {
  const text = input.text?.trim() ?? '';
  const images = input.images ?? [];
  const audio = input.audio ?? [];

  if (!text && images.length === 0 && audio.length === 0) {
    throw new Error('Cannot save an empty Capture Bundle.');
  }

  const now = input.now ?? new Date();
  const id = makeBundleTimestampId(now);
  const inboxPath = `${VAULT_DIRS.INBOX}/${id}`;
  await fs.ensureDir(inboxPath);

  const files: string[] = [];

  if (text.length > 0) {
    const notePath = `${inboxPath}/raw_note.txt`;
    await fs.writeText(notePath, text);
    files.push(notePath);
  }

  for (let i = 0; i < images.length; i += 1) {
    const blob = images[i];
    if (!blob) continue;
    const mime = blob.type || 'image/jpeg';
    const ext = extensionFromMime(mime, 'jpg');
    const imgPath = `${inboxPath}/photo_${i + 1}.${ext}`;
    await fs.writeBinary(imgPath, blob, mime);
    files.push(imgPath);
  }

  for (let i = 0; i < audio.length; i += 1) {
    const blob = audio[i];
    if (!blob) continue;
    const mime = blob.type || guessMimeType('voice.m4a');
    const ext = extensionFromMime(mime, 'm4a');
    const audioPath = `${inboxPath}/voice_${i + 1}.${ext}`;
    await fs.writeBinary(audioPath, blob, mime);
    files.push(audioPath);
  }

  const iso = now.toISOString();
  const record: CaptureBundleRecord = {
    id,
    inboxPath,
    status: 'in_inbox',
    createdAt: iso,
    updatedAt: iso,
    files,
  };
  await fs.putBundle(record);
  return record;
}
