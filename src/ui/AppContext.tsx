import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  GeminiClient,
  MediaTransport,
  OrganizeQueue,
  runAskMode,
  runCommandMode,
  runOrganizeMode,
  runUnifiedAsk,
  executeActionPlan,
  type ActionPlanExecutionResult,
  type ActionPlanPreview,
  type AskInput,
  type AskResponse,
  type CommandInput,
  type CommandRunResult,
  type OrganizeQueueState,
  type UnifiedAskInput,
  type UnifiedAskResult,
} from '../agent';
import {
  BrowserVirtualFS,
  SEARCH_INDEX_STORE_NAME,
  SearchIndex,
  createIdbSearchPersistence,
  createVaultToolkit,
  ensureVaultInitialized,
  formatDateYYYYMMDD,
  saveCaptureBundle,
  type CaptureBundleRecord,
  type SearchMatch,
  type StorageStatus,
  type VirtualFS,
} from '../vault';
import { isBinaryExtension } from '../vault/path';
import { loadSettings, saveSettings, type AppSettings } from '../lib/settings';

export type AppTab = 'dump' | 'search' | 'command';

export interface PendingBundlePreview {
  id: string;
  rawSnippet: string;
  imagePaths: string[];
  hasAudio: boolean;
}

interface AppContextValue {
  ready: boolean;
  initError: string | null;
  online: boolean;
  activeTab: AppTab;
  setActiveTab: (tab: AppTab) => void;
  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
  openNotePath: string | null;
  setOpenNotePath: (path: string | null) => void;
  settings: AppSettings;
  updateSettings: (patch: Partial<AppSettings>) => void;
  fs: VirtualFS;
  searchIndex: SearchIndex;
  bundles: CaptureBundleRecord[];
  bundlePreviews: Record<string, PendingBundlePreview>;
  allNotes: SearchMatch[];
  todayNotes: SearchMatch[];
  allNotesCount: number;
  enrichedPaths: Set<string>;
  queueState: OrganizeQueueState;
  storageStatus: StorageStatus | null;
  pendingPlan: ActionPlanPreview | null;
  pendingPlanFallback: boolean;
  setPendingPlan: (plan: ActionPlanPreview | null, fallbackUsed?: boolean) => void;
  toast: string | null;
  showToast: (msg: string) => void;
  refreshVault: () => Promise<void>;
  saveDump: (input: { text?: string; images?: Blob[]; audio?: Blob[] }) => Promise<CaptureBundleRecord>;
  retryBundle: (bundleId: string) => Promise<void>;
  triggerOrganizeNow: () => Promise<void>;
  askVault: (input: AskInput) => Promise<AskResponse>;
  runUnified: (input: Omit<UnifiedAskInput, 'autoEscalateAsk' | 'preferFastModelForCommands'>) => Promise<UnifiedAskResult>;
  runCommand: (input: CommandInput) => Promise<CommandRunResult>;
  applyActionPlan: (plan: ActionPlanPreview) => Promise<ActionPlanExecutionResult>;
}

const AppContext = createContext<AppContextValue | null>(null);

function isImagePath(path: string): boolean {
  const lower = path.toLowerCase();
  return ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.heif'].some((ext) => lower.endsWith(ext));
}

function isAudioPath(path: string): boolean {
  const lower = path.toLowerCase();
  return ['.m4a', '.mp4', '.webm', '.ogg', '.mp3', '.wav'].some((ext) => lower.endsWith(ext));
}

export function AppProvider({ children, customFs }: { children: React.ReactNode; customFs?: VirtualFS }) {
  const [ready, setReady] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const [activeTab, setActiveTab] = useState<AppTab>('dump');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [openNotePath, setOpenNotePath] = useState<string | null>(null);
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [bundles, setBundles] = useState<CaptureBundleRecord[]>([]);
  const [bundlePreviews, setBundlePreviews] = useState<Record<string, PendingBundlePreview>>({});
  const [allNotes, setAllNotes] = useState<SearchMatch[]>([]);
  const [todayNotes, setTodayNotes] = useState<SearchMatch[]>([]);
  const [allNotesCount, setAllNotesCount] = useState(0);
  const [enrichedPaths, setEnrichedPaths] = useState<Set<string>>(() => new Set());
  const [queueState, setQueueState] = useState<OrganizeQueueState>({ phase: 'idle', secondsRemaining: 0 });
  const [storageStatus, setStorageStatus] = useState<StorageStatus | null>(null);
  const [pendingPlan, setPendingPlanState] = useState<ActionPlanPreview | null>(null);
  const [pendingPlanFallback, setPendingPlanFallback] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const setPendingPlan = useCallback((plan: ActionPlanPreview | null, fallbackUsed = false) => {
    setPendingPlanState(plan);
    setPendingPlanFallback(plan ? fallbackUsed : false);
  }, []);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fs = useMemo<VirtualFS>(() => customFs ?? new BrowserVirtualFS(), [customFs]);
  const searchIndex = useMemo(() => {
    if (fs instanceof BrowserVirtualFS) {
      return new SearchIndex(createIdbSearchPersistence(() => fs.getSharedDB(), SEARCH_INDEX_STORE_NAME));
    }
    return new SearchIndex();
  }, [fs]);

  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast(msg);
    toastTimerRef.current = setTimeout(() => setToast(null), 2800);
  }, []);

  const loadBundlePreviews = useCallback(
    async (list: CaptureBundleRecord[]) => {
      const active = list.filter((b) => b.status !== 'filed');
      const next: Record<string, PendingBundlePreview> = {};
      await Promise.all(
        active.map(async (b) => {
          let rawSnippet = '';
          const imagePaths: string[] = [];
          let hasAudio = false;
          for (const filePath of b.files) {
            if (filePath.endsWith('raw_note.txt')) {
              try {
                if (await fs.exists(filePath)) {
                  rawSnippet = (await fs.readText(filePath)).trim();
                }
              } catch {
                // Ignore read failure for preview snippet
              }
            } else if (isImagePath(filePath)) {
              imagePaths.push(filePath);
            } else if (isAudioPath(filePath) || isBinaryExtension(filePath)) {
              if (isAudioPath(filePath)) hasAudio = true;
            }
          }
          if (!rawSnippet && hasAudio && imagePaths.length === 0) {
            rawSnippet = 'Voice memo';
          }
          next[b.id] = { id: b.id, rawSnippet, imagePaths, hasAudio };
        }),
      );
      setBundlePreviews(next);
    },
    [fs],
  );

  const refreshVault = useCallback(async () => {
    await searchIndex.hydrate();
    const [allBundles, status] = await Promise.all([fs.listBundles(), fs.getStorageStatus()]);
    const newestFirst = [...allBundles].reverse();
    setBundles(newestFirst);
    setStorageStatus(status);
    await loadBundlePreviews(newestFirst);
    const today = formatDateYYYYMMDD();
    const listedAll = searchIndex.search('', { limit: 200 });
    listedAll.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    setAllNotes(listedAll);
    setTodayNotes(listedAll.filter((n) => n.date === today));
    setAllNotesCount(searchIndex.size());
  }, [fs, loadBundlePreviews, searchIndex]);

  const createAiDeps = useCallback(() => {
    const key = settingsRef.current.apiKey.trim();
    const client = new GeminiClient({ apiKey: key });
    const mediaTransport = new MediaTransport(fs, client, {
      // Conservative 20 MB inline limit on mobile browsers to prevent RAM spikes (U5)
      inlineLimitBytes: 20 * 1024 * 1024,
    });
    const toolkit = createVaultToolkit(fs, searchIndex);
    return { client, mediaTransport, toolkit };
  }, [fs, searchIndex]);

  const queue = useMemo(
    () =>
      new OrganizeQueue({
        debounceMs: 0,
        isOnline: () => (typeof navigator === 'undefined' ? true : navigator.onLine),
        hasApiKey: () => settingsRef.current.apiKey.trim().length > 0,
        runOrganize: async () => {
          const pending = await fs.listBundles('in_inbox');
          const nextBundle = pending[0];
          if (!nextBundle) {
            return {
              processedCount: 0,
              failedCount: 0,
              notesCreated: [],
              newTopLevelFolders: [],
              trace: null,
            };
          }

          // Mark active bundle immediately so the card reflects "Organizing..."
          const { client, mediaTransport, toolkit } = createAiDeps();
          const resPromise = runOrganizeMode({
            fs,
            searchIndex,
            toolkit,
            modelClient: client,
            mediaTransport,
            bundleId: nextBundle.id,
          });
          // Slight tick lets organizing status persist before UI refresh
          setTimeout(() => {
            void refreshVault();
          }, 20);
          const res = await resPromise;
          await refreshVault();

          if (res.processedCount > 0) {
            showToast(`Organized ${res.processedCount} capture${res.processedCount === 1 ? '' : 's'}`);
          } else if (res.error) {
            showToast('Organize failed. Your note is safe.');
          }

          // Continue FIFO queue if more captures landed while organizing
          const remaining = await fs.listBundles('in_inbox');
          if (remaining.length > 0 && navigator.onLine && settingsRef.current.apiKey.trim()) {
            setTimeout(() => queue.schedule(), 0);
          }

          return res;
        },
      }),
    [createAiDeps, fs, refreshVault, searchIndex, showToast],
  );

  useEffect(() => {
    const unsub = queue.subscribe(setQueueState);
    return () => {
      unsub();
      queue.dispose();
    };
  }, [queue]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await ensureVaultInitialized(fs, { requestPersist: true });
        await searchIndex.hydrate();
        if (searchIndex.size() === 0) {
          await searchIndex.rebuildFromVault(fs);
        }
        if (!cancelled) {
          await refreshVault();
          setReady(true);
          // Process any captures already waiting in _inbox/ from before the update
          const waiting = await fs.listBundles('in_inbox');
          if (waiting.length > 0 && (typeof navigator === 'undefined' || navigator.onLine) && settingsRef.current.apiKey.trim()) {
            queue.schedule();
          }
        }
      } catch (err) {
        if (!cancelled) {
          setInitError(err instanceof Error ? err.message : String(err));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [fs, queue, refreshVault, searchIndex]);

  useEffect(() => {
    const handleOnline = () => {
      setOnline(true);
      void (async () => {
        const pending = await fs.listBundles('in_inbox');
        if (pending.length > 0 && settingsRef.current.apiKey.trim()) {
          queue.schedule();
        }
      })();
    };
    const handleOffline = () => setOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [fs, queue]);

  const updateSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      const hadKey = settingsRef.current.apiKey.trim().length > 0;
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        saveSettings(next);
        settingsRef.current = next;
        return next;
      });
      const nowHasKey = (patch.apiKey ?? settingsRef.current.apiKey).trim().length > 0;
      if (!hadKey && nowHasKey && (typeof navigator === 'undefined' || navigator.onLine)) {
        void (async () => {
          const pending = await fs.listBundles('in_inbox');
          if (pending.length > 0) {
            queue.schedule();
          }
        })();
      }
    },
    [fs, queue],
  );

  const saveDump = useCallback(
    async (input: { text?: string; images?: Blob[]; audio?: Blob[] }) => {
      const record = await saveCaptureBundle(fs, input);
      await refreshVault();
      queue.schedule();
      showToast('Saved to _inbox/');
      return record;
    },
    [fs, queue, refreshVault, showToast],
  );

  const retryBundle = useCallback(
    async (bundleId: string) => {
      const existing = await fs.getBundle(bundleId);
      if (!existing) return;
      await fs.putBundle({
        ...existing,
        status: 'in_inbox',
        updatedAt: new Date().toISOString(),
        error: undefined,
      });
      await refreshVault();
      await queue.triggerNow();
    },
    [fs, queue, refreshVault],
  );

  const triggerOrganizeNow = useCallback(async () => {
    await queue.triggerNow();
    await refreshVault();
  }, [queue, refreshVault]);

  const askVault = useCallback(
    async (input: AskInput) => {
      const { client, mediaTransport, toolkit } = createAiDeps();
      const res = await runAskMode(
        {
          ...input,
          escalateToReasoningModel: input.escalateToReasoningModel ?? settingsRef.current.autoEscalateAsk,
        },
        { fs, searchIndex, toolkit, modelClient: client, mediaTransport },
      );
      if (res.enrichedPaths.length > 0) {
        setEnrichedPaths((prev) => {
          const next = new Set(prev);
          for (const p of res.enrichedPaths) next.add(p);
          return next;
        });
        await refreshVault();
        showToast(`Enriched ${res.enrichedPaths.length} note${res.enrichedPaths.length === 1 ? '' : 's'}`);
      }
      return res;
    },
    [createAiDeps, fs, refreshVault, searchIndex, showToast],
  );

  const runUnified = useCallback(
    async (input: Omit<UnifiedAskInput, 'autoEscalateAsk' | 'preferFastModelForCommands'>) => {
      const { client, mediaTransport, toolkit } = createAiDeps();
      const res = await runUnifiedAsk(
        {
          ...input,
          autoEscalateAsk: settingsRef.current.autoEscalateAsk,
          preferFastModelForCommands: settingsRef.current.preferFastModelForCommands,
        },
        { fs, searchIndex, toolkit, modelClient: client, mediaTransport },
      );

      if (res.kind === 'answer' && res.response.enrichedPaths.length > 0) {
        setEnrichedPaths((prev) => {
          const next = new Set(prev);
          for (const p of res.response.enrichedPaths) next.add(p);
          return next;
        });
        await refreshVault();
        showToast(
          `Enriched ${res.response.enrichedPaths.length} note${res.response.enrichedPaths.length === 1 ? '' : 's'}`,
        );
      } else if (res.kind === 'command') {
        if (res.result.status === 'executed') {
          await refreshVault();
          showToast('Command applied');
        } else if (res.result.status === 'awaiting_confirmation') {
          setPendingPlan(res.result.plan, res.result.fallbackUsed);
        }
      }
      return res;
    },
    [createAiDeps, fs, refreshVault, searchIndex, setPendingPlan, showToast],
  );

  const runCommand = useCallback(
    async (input: CommandInput) => {
      const { client, mediaTransport, toolkit } = createAiDeps();
      const res = await runCommandMode(
        {
          ...input,
          preferFastModel: input.preferFastModel ?? settingsRef.current.preferFastModelForCommands,
        },
        { fs, searchIndex, toolkit, modelClient: client, mediaTransport },
      );
      if (res.status === 'executed') {
        await refreshVault();
        showToast('Command applied');
      } else if (res.status === 'awaiting_confirmation') {
        setPendingPlan(res.plan, res.fallbackUsed);
      }
      return res;
    },
    [createAiDeps, fs, refreshVault, searchIndex, setPendingPlan, showToast],
  );

  const applyActionPlan = useCallback(
    async (plan: ActionPlanPreview) => {
      const toolkit = createVaultToolkit(fs, searchIndex);
      const exec = await executeActionPlan(fs, plan, { searchIndex, toolkit });
      setPendingPlan(null);
      await refreshVault();
      showToast(
        exec.failed.length > 0
          ? `Applied ${exec.appliedCount}, ${exec.failed.length} failed`
          : `Applied ${exec.appliedCount} change${exec.appliedCount === 1 ? '' : 's'}`,
      );
      return exec;
    },
    [fs, refreshVault, searchIndex, setPendingPlan, showToast],
  );

  const value: AppContextValue = {
    ready,
    initError,
    online,
    activeTab,
    setActiveTab,
    settingsOpen,
    setSettingsOpen,
    openNotePath,
    setOpenNotePath,
    settings,
    updateSettings,
    fs,
    searchIndex,
    bundles,
    bundlePreviews,
    allNotes,
    todayNotes,
    allNotesCount,
    enrichedPaths,
    queueState,
    storageStatus,
    pendingPlan,
    pendingPlanFallback,
    setPendingPlan,
    toast,
    showToast,
    refreshVault,
    saveDump,
    retryBundle,
    triggerOrganizeNow,
    askVault,
    runUnified,
    runCommand,
    applyActionPlan,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
