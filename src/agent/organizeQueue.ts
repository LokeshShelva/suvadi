import type { OrganizeRunResult } from './organize';

export type QueuePhase = 'idle' | 'waiting' | 'organizing' | 'error';

export interface OrganizeQueueState {
  phase: QueuePhase;
  secondsRemaining: number;
  lastError?: string;
  lastRun?: OrganizeRunResult;
}

export type QueueListener = (state: OrganizeQueueState) => void;

export interface OrganizeQueueOptions {
  debounceMs?: number;
  runOrganize: () => Promise<OrganizeRunResult>;
  isOnline?: () => boolean;
  hasApiKey?: () => boolean;
}

/**
 * Debounced (~15s) single-flight organizer queue.
 * - Rapid captures reset the debounce timer so they batch into one Gemini call.
 * - `triggerNow()` bypasses the timer immediately (`Organize Now`).
 * - Concurrent triggers queue a single follow-up check rather than racing.
 */
export class OrganizeQueue {
  private readonly debounceMs: number;
  private readonly runOrganize: () => Promise<OrganizeRunResult>;
  private readonly isOnline: () => boolean;
  private readonly hasApiKey: () => boolean;

  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private countdownInterval: ReturnType<typeof setInterval> | null = null;
  private targetTimeMs = 0;
  private inFlight = false;
  private rerunRequested = false;

  private state: OrganizeQueueState = { phase: 'idle', secondsRemaining: 0 };
  private listeners = new Set<QueueListener>();

  constructor(options: OrganizeQueueOptions) {
    this.debounceMs = options.debounceMs ?? 15_000;
    this.runOrganize = options.runOrganize;
    this.isOnline = options.isOnline ?? (() => (typeof navigator === 'undefined' ? true : navigator.onLine));
    this.hasApiKey = options.hasApiKey ?? (() => true);
  }

  getState(): OrganizeQueueState {
    return { ...this.state };
  }

  subscribe(listener: QueueListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private setState(next: OrganizeQueueState): void {
    this.state = next;
    for (const listener of this.listeners) {
      listener(this.getState());
    }
  }

  private clearTimers(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.countdownInterval !== null) {
      clearInterval(this.countdownInterval);
      this.countdownInterval = null;
    }
  }

  /**
   * Called after a new Capture Bundle lands in `_inbox/`. Resets the ~15s debounce timer.
   */
  schedule(): void {
    if (!this.isOnline() || !this.hasApiKey()) {
      this.clearTimers();
      this.setState({ phase: 'idle', secondsRemaining: 0 });
      return;
    }

    if (this.inFlight) {
      this.rerunRequested = true;
      return;
    }

    if (this.debounceMs <= 0) {
      this.clearTimers();
      void this.executeRun();
      return;
    }

    this.clearTimers();
    this.targetTimeMs = Date.now() + this.debounceMs;
    const initialSecs = Math.max(1, Math.ceil(this.debounceMs / 1000));
    this.setState({ phase: 'waiting', secondsRemaining: initialSecs });

    this.countdownInterval = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((this.targetTimeMs - Date.now()) / 1000));
      if (this.state.phase === 'waiting' && remaining !== this.state.secondsRemaining) {
        this.setState({ phase: 'waiting', secondsRemaining: remaining });
      }
    }, 1000);

    this.debounceTimer = setTimeout(() => {
      this.clearTimers();
      void this.executeRun();
    }, this.debounceMs);
  }

  /**
   * Immediately executes `organize` (used by the "Organize Now" button).
   */
  async triggerNow(): Promise<OrganizeRunResult | null> {
    if (!this.isOnline()) {
      this.setState({ phase: 'error', secondsRemaining: 0, lastError: 'Offline — captures stay queued in _inbox/.' });
      return null;
    }
    if (!this.hasApiKey()) {
      this.setState({ phase: 'error', secondsRemaining: 0, lastError: 'Add a Gemini API key in Settings first.' });
      return null;
    }

    this.clearTimers();
    if (this.inFlight) {
      this.rerunRequested = true;
      return null;
    }
    return this.executeRun();
  }

  private async executeRun(): Promise<OrganizeRunResult | null> {
    if (this.inFlight) {
      this.rerunRequested = true;
      return null;
    }

    this.inFlight = true;
    this.setState({ phase: 'organizing', secondsRemaining: 0 });
    let lastResult: OrganizeRunResult | null = null;

    try {
      lastResult = await this.runOrganize();
      if (lastResult.error) {
        this.setState({
          phase: 'error',
          secondsRemaining: 0,
          lastError: lastResult.error,
          lastRun: lastResult,
        });
      } else {
        this.setState({ phase: 'idle', secondsRemaining: 0, lastRun: lastResult });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.setState({ phase: 'error', secondsRemaining: 0, lastError: message });
    } finally {
      this.inFlight = false;
      if (this.rerunRequested && this.isOnline() && this.hasApiKey()) {
        this.rerunRequested = false;
        this.schedule();
      }
    }

    return lastResult;
  }

  dispose(): void {
    this.clearTimers();
    this.listeners.clear();
  }
}
