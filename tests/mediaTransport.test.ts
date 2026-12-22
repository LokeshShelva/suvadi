import { describe, expect, it, vi } from 'vitest';
import { InMemoryVirtualFS } from '../src/vault';
import { MediaTransport } from '../src/agent/mediaTransport';
import type { FilesApiClient } from '../src/agent/types';

describe('MediaTransport', () => {
  it('uses inlineData when under inline threshold', async () => {
    const fs = new InMemoryVirtualFS();
    const filesApi: FilesApiClient = {
      uploadFile: vi.fn(),
      getFile: vi.fn(),
    };
    const transport = new MediaTransport(fs, filesApi, { inlineLimitBytes: 1024 });
    const blob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' });

    const res = await transport.prepareVaultMedia('assets/2026-12/a.png', blob, 'image/png');
    expect(res.transport).toBe('inline');
    expect(res.part.inlineData?.mimeType).toBe('image/png');
    expect(res.part.inlineData?.data).toBeTruthy();
    expect(filesApi.uploadFile).not.toHaveBeenCalled();
  });

  it('uploads via Files API when exceeding threshold, polls ACTIVE, caches URI, and recovers from 404', async () => {
    const fs = new InMemoryVirtualFS();
    let uploadCalls = 0;
    let getCalls = 0;

    const filesApi: FilesApiClient = {
      uploadFile: vi.fn(async (_blob, mimeType) => {
        uploadCalls += 1;
        return {
          name: `files/u-${uploadCalls}`,
          uri: `https://generativelanguage.googleapis.com/v1beta/files/u-${uploadCalls}`,
          state: uploadCalls === 1 ? 'PROCESSING' : 'ACTIVE',
          mimeType,
        };
      }),
      getFile: vi.fn(async (name) => {
        getCalls += 1;
        if (name === 'files/u-1' && getCalls >= 3) {
          throw new Error('404 Not Found');
        }
        return {
          name,
          uri: `https://generativelanguage.googleapis.com/v1beta/${name}`,
          state: 'ACTIVE',
          mimeType: 'audio/mp4',
        };
      }),
    };

    const transport = new MediaTransport(fs, filesApi, {
      inlineLimitBytes: 10, // force Files API path
      pollIntervalMs: 1,
      sleep: async () => {},
    });

    const audio = new Blob([new Uint8Array(64).fill(7)], { type: 'audio/mp4' });

    // 1st call: upload + poll PROCESSING -> ACTIVE
    const first = await transport.prepareVaultMedia('assets/2026-12/v.m4a', audio, 'audio/mp4');
    expect(first.transport).toBe('files_api');
    expect(first.cacheHit).toBe(false);
    expect(first.part.fileData?.fileUri).toContain('files/u-1');
    expect(uploadCalls).toBe(1);

    // 2nd call: cache hit (reuses files/u-1)
    const second = await transport.prepareVaultMedia('assets/2026-12/v.m4a', audio, 'audio/mp4');
    expect(second.transport).toBe('files_api');
    expect(second.cacheHit).toBe(true);
    expect(second.part.fileData?.fileUri).toContain('files/u-1');
    expect(uploadCalls).toBe(1);

    // 3rd call: remote returns 404 -> evicts cache and re-uploads files/u-2
    const third = await transport.prepareVaultMedia('assets/2026-12/v.m4a', audio, 'audio/mp4');
    expect(third.cacheHit).toBe(false);
    expect(third.part.fileData?.fileUri).toContain('files/u-2');
    expect(uploadCalls).toBe(2);
  });
});
