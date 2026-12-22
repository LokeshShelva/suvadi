import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  GeminiClient,
  MediaTransport,
  OrganizeQueue,
  runAskMode,
  runCommandMode,
  runOrganizeMode,
  executeActionPlan,
  type ActionPlanExecutionResult,
  type ActionPlanPreview,
  type AskInput,
  type AskResponse,
  type CommandInput,
  type CommandRunResult,
  type OrganizeQueueState,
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
import { loadSettings, saveSettings, type AppSettings } from '../lib/settings';

export type AppTab = 'dump' | 'search' | 'command';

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
  todayNotes: SearchMatch[];
  allNotesCount: number;
  queueState: OrganizeQueueState;
  storageStatus: StorageStatus | null;
  toast: string | null;
  showToast: (msg: string) => void;
  refreshVault: () => Promise<void>;
  saveDump: (input: { text?: string; images?: Blob[]; audio?: Blob[] }) => Promise<CaptureBundleRecord>;
  retryBundle: (bundleId: string) => Promise<void>;
  triggerOrganizeNow: () => Promise<void>;
  askVault: (input: AskInput) => Promise<AskResponse>;
  runCommand: (input: CommandInput) => Promise<CommandRunResult>;
  applyActionPlan: (plan: ActionPlanPreview) => Promise<ActionPlanExecutionResult>;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children, customFs }: { children: React.ReactNode; customFs?: VirtualFS }) {
  const [ready, setReady] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const [activeTab, setActiveTab] = useState<AppTab>('dump');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [openNotePath, setOpenNotePath] = useState<string | null>(null);
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [bundles, setBundles] = useState<CaptureBundleRecord[]>([]);
  const [todayNotes, setTodayNotes] = useState<SearchMatch[]>([]);
  const [allNotesCount, setAllNotesCount] = useState(0);
  const [queueState, setQueueState] = useState<OrganizeQueueState>({ phase: 'idle', secondsRemaining: 0 });
  const [storageStatus, setStorageStatus] = useState<StorageStatus | null>(null);
  const [toast, setToast] = useState<string | null>(null);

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

  const refreshVault = useCallback(async () => {
    await searchIndex.hydrate();
    const [allBundles, status] = await Promise.all([fs.listBundles(), fs.getStorageStatus()]);
    setBundles([...allBundles].reverse());
    setStorageStatus(status);
    const today = formatDateYYYYMMDD();
    setTodayNotes(searchIndex.search('', { dateFrom: today, dateTo: today, limit: 30 }));
    setAllNotesCount(searchIndex.size());
  }, [fs, searchIndex]);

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
        debounceMs: 15_000,
        isOnline: () => (typeof navigator === 'undefined' ? true : navigator.onLine),
        hasApiKey: () => settingsRef.current.apiKey.trim().length > 0,
        runOrganize: async () => {
          const { client, mediaTransport, toolkit } = createAiDeps();
          const res = await runOrganizeMode({
            fs,
            searchIndex,
            toolkit,
            modelClient: client,
            mediaTransport,
          });
          await refreshVault();
          if (res.processedCount > 0) {
            showToast(`Organized ${res.processedCount} capture${res.processedCount === 1 ? '' : 's'}`);
          } else if (res.error) {
            showToast('Organize paused — check inbox error');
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
  }, [fs, refreshVault, searchIndex]);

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

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      return next;
    });
  }, []);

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
        await refreshVault();
        showToast(`Enriched ${res.enrichedPaths.length} note${res.enrichedPaths.length === 1 ? '' : 's'}`);
      }
      return res;
    },
    [createAiDeps, fs, refreshVault, searchIndex, showToast],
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
      }
      return res;
    },
    [createAiDeps, fs, refreshVault, searchIndex, showToast],
  );

  const applyActionPlan = useCallback(
    async (plan: ActionPlanPreview) => {
      const toolkit = createVaultToolkit(fs, searchIndex);
      const exec = await executeActionPlan(fs, plan, { searchIndex, toolkit });
      await refreshVault();
      showToast(
        exec.failed.length > 0
          ? `Applied ${exec.appliedCount}, ${exec.failed.length} failed`
          : `Applied ${exec.appliedCount} change${exec.appliedCount === 1 ? '' : 's'}`,
      );
      return exec;
    },
    [fs, refreshVault, searchIndex, showToast],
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
    todayNotes,
    allNotesCount,
    queueState,
    storageStatus,
    toast,
    showToast,
    refreshVault,
    saveDump,
    retryBundle,
    triggerOrganizeNow,
    askVault,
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
