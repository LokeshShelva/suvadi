import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { InMemoryVirtualFS, buildVaultZip, ensureVaultInitialized } from '../src/vault';

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

describe('buildVaultZip', () => {
  it('exports exact Obsidian folder hierarchy, UTF-8 markdown, and byte-identical raw media', async () => {
    const fs = new InMemoryVirtualFS();
    await ensureVaultInitialized(fs);

    const noteContent = '---\ntitle: टेस्ट\n---\n\n![[assets/2026-12/photo.jpg]]\n';
    const rawImg = new Uint8Array(Array.from({ length: 2048 }, (_, i) => (i * 37) % 256));
    const rawAudio = new Uint8Array(Array.from({ length: 4096 }, (_, i) => (i * 19 + 7) % 256));

    await fs.writeText('Notes/test-note.md', noteContent);
    await fs.writeBinary('assets/2026-12/photo.jpg', new Blob([rawImg], { type: 'image/jpeg' }));
    await fs.writeBinary('assets/2026-12/voice.m4a', new Blob([rawAudio], { type: 'audio/mp4' }));

    const result = await buildVaultZip(fs, { now: new Date('2026-12-22T00:00:00Z') });
    expect(result.fileName).toBe('second-brain-vault-2026-12-22.zip');
    expect(result.fileCount).toBe(6);

    const unpacked = unzipSync(result.bytes);
    expect(Object.keys(unpacked).sort()).toEqual([
      'Notes/test-note.md',
      '_meta/INDEX.md',
      '_meta/LOG.md',
      '_meta/RULES.md',
      'assets/2026-12/photo.jpg',
      'assets/2026-12/voice.m4a',
    ]);

    expect(strFromU8(unpacked['Notes/test-note.md']!)).toBe(noteContent);
    expect(sha256(unpacked['assets/2026-12/photo.jpg']!)).toBe(sha256(rawImg));
    expect(sha256(unpacked['assets/2026-12/voice.m4a']!)).toBe(sha256(rawAudio));
  });
});
