import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrganizeQueue } from '../src/agent/organizeQueue';
import type { OrganizeRunResult } from '../src/agent/organize';

function makeOkResult(): OrganizeRunResult {
  return {
    processedCount: 1,
    failedCount: 0,
    notesCreated: ['Notes/a.md'],
    newTopLevelFolders: [],
    trace: null,
  };
}

describe('OrganizeQueue', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('debounces 3 rapid captures within 10s into a single batched organize run after 15s', async () => {
    const runOrganize = vi.fn(async () => makeOkResult());
    const queue = new OrganizeQueue({ debounceMs: 15_000, runOrganize });

    queue.schedule();
    vi.advanceTimersByTime(5_000);
    queue.schedule();
    vi.advanceTimersByTime(5_000);
    queue.schedule();

    vi.advanceTimersByTime(14_000);
    expect(runOrganize).not.toHaveBeenCalled();
    expect(queue.getState().phase).toBe('waiting');

    await vi.advanceTimersByTimeAsync(1_500);
    expect(runOrganize).toHaveBeenCalledTimes(1);
    expect(queue.getState().phase).toBe('idle');
    queue.dispose();
  });

  it('enforces single-flight execution when triggerNow is called mid-run', async () => {
    let resolveFirst!: (val: OrganizeRunResult) => void;
    const runOrganize = vi.fn(
      () =>
        new Promise<OrganizeRunResult>((resolve) => {
          resolveFirst = resolve;
        }),
    );

    const queue = new OrganizeQueue({ debounceMs: 15_000, runOrganize });
    const firstPromise = queue.triggerNow();
    expect(queue.getState().phase).toBe('organizing');

    // Second trigger while in-flight queues a follow-up instead of launching concurrently
    await queue.triggerNow();
    expect(runOrganize).toHaveBeenCalledTimes(1);

    resolveFirst(makeOkResult());
    await firstPromise;

    // Follow-up scheduled cleanly after 15s
    expect(queue.getState().phase).toBe('waiting');
    queue.dispose();
  });

  it('skips auto-organize while offline or missing API key', async () => {
    const runOrganize = vi.fn(async () => makeOkResult());
    const offlineQueue = new OrganizeQueue({
      debounceMs: 1000,
      runOrganize,
      isOnline: () => false,
    });
    offlineQueue.schedule();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(runOrganize).not.toHaveBeenCalled();

    const noKeyQueue = new OrganizeQueue({
      debounceMs: 1000,
      runOrganize,
      hasApiKey: () => false,
    });
    noKeyQueue.schedule();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(runOrganize).not.toHaveBeenCalled();
  });
});
