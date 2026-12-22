import { afterEach, describe, expect, it, vi } from 'vitest';
import { readBlobBytes } from '../src/lib/blob';
import { probeBrowserStorage } from '../src/lib/mediaProbe';

describe('readBlobBytes', () => {
  it('reads bytes via native arrayBuffer when available', async () => {
    const input = new Uint8Array([10, 20, 30, 255]);
    const fakeBlob = {
      arrayBuffer: vi.fn(async () => input.buffer),
    } as unknown as Blob;
    const out = await readBlobBytes(fakeBlob);
    expect(out).toEqual(input);
    expect(fakeBlob.arrayBuffer).toHaveBeenCalledTimes(1);
  });

  it('falls back to FileReader when blob.arrayBuffer is absent', async () => {
    const input = new Uint8Array([1, 2, 3, 4, 5]);
    const blob = new Blob([input], { type: 'application/octet-stream' });
    // Ensure jsdom blob goes through FileReader if arrayBuffer is undefined
    Object.defineProperty(blob, 'arrayBuffer', { value: undefined, configurable: true });
    const out = await readBlobBytes(blob);
    expect(out).toEqual(input);
  });
});

describe('probeBrowserStorage', () => {
  const originalStorage = navigator.storage;

  afterEach(() => {
    Object.defineProperty(navigator, 'storage', {
      value: originalStorage,
      configurable: true,
    });
  });

  it('reports OPFS unsupported cleanly when getDirectory is missing', async () => {
    Object.defineProperty(navigator, 'storage', {
      value: {
        estimate: vi.fn(async () => ({ usage: 100, quota: 1000 })),
        persisted: vi.fn(async () => false),
        persist: vi.fn(async () => true),
      },
      configurable: true,
    });

    const res = await probeBrowserStorage();
    expect(res.opfsSupported).toBe(false);
    expect(res.opfsRoundTripOk).toBe(false);
    expect(res.persistSupported).toBe(true);
    expect(res.persisted).toBe(false);
    expect(res.usageBytes).toBe(100);
    expect(res.quotaBytes).toBe(1000);
  });

  it('verifies OPFS byte-for-byte write/read/delete round-trip when mocked handle exists', async () => {
    let stored = new Uint8Array();
    let removedName = '';
    const mockDir = {
      getFileHandle: vi.fn(async () => ({
        createWritable: async () => ({
          write: async (data: Uint8Array) => {
            stored = new Uint8Array(data);
          },
          close: async () => {},
        }),
        getFile: async () => ({
          arrayBuffer: async () => stored.buffer,
        }),
      })),
      removeEntry: vi.fn(async (name: string) => {
        removedName = name;
      }),
    };

    Object.defineProperty(navigator, 'storage', {
      value: {
        estimate: vi.fn(async () => ({ usage: 0, quota: 5000 })),
        persisted: vi.fn(async () => true),
        persist: vi.fn(async () => true),
        getDirectory: vi.fn(async () => mockDir),
      },
      configurable: true,
    });

    const res = await probeBrowserStorage();
    expect(res.opfsSupported).toBe(true);
    expect(res.opfsRoundTripOk).toBe(true);
    expect(res.persisted).toBe(true);
    expect(removedName).toMatch(/^__sb_probe_\d+\.bin$/);
  });

  it('captures error if OPFS throws during probe', async () => {
    Object.defineProperty(navigator, 'storage', {
      value: {
        getDirectory: vi.fn(async () => {
          throw new Error('QuotaExceededError');
        }),
      },
      configurable: true,
    });

    const res = await probeBrowserStorage();
    expect(res.opfsSupported).toBe(true);
    expect(res.opfsRoundTripOk).toBe(false);
    expect(res.error).toContain('QuotaExceededError');
  });

  it('reports unavailable when navigator.storage is missing', async () => {
    Object.defineProperty(navigator, 'storage', {
      value: undefined,
      configurable: true,
    });
    const res = await probeBrowserStorage();
    expect(res.opfsSupported).toBe(false);
    expect(res.error).toMatch(/unavailable/i);
  });
});
