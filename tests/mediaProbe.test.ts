import { describe, expect, it } from 'vitest';
import { selectAudioCodec } from '../src/lib/mediaProbe';

describe('selectAudioCodec', () => {
  it('prefers audio/mp4 (.m4a) when supported', () => {
    const codec = selectAudioCodec((mime) => mime === 'audio/mp4' || mime === 'audio/webm;codecs=opus');
    expect(codec).toEqual({ mimeType: 'audio/mp4', extension: 'm4a' });
  });

  it('falls back to audio/webm;codecs=opus (.webm) on Android/desktop Chromium', () => {
    const codec = selectAudioCodec((mime) => mime === 'audio/webm;codecs=opus' || mime === 'audio/webm');
    expect(codec).toEqual({ mimeType: 'audio/webm;codecs=opus', extension: 'webm' });
  });

  it('falls back to audio/ogg;codecs=opus (.ogg) if only ogg is supported', () => {
    const codec = selectAudioCodec((mime) => mime === 'audio/ogg;codecs=opus');
    expect(codec).toEqual({ mimeType: 'audio/ogg;codecs=opus', extension: 'ogg' });
  });

  it('returns null when no preferred MIME type is supported', () => {
    expect(selectAudioCodec(() => false)).toBeNull();
  });
});
