import { AppProvider, useApp } from './ui/AppContext';
import { DumpTab } from './ui/tabs/DumpTab';
import { SearchAskTab } from './ui/tabs/SearchAskTab';
import { CommandTab } from './ui/tabs/CommandTab';
import { SettingsDrawer } from './ui/tabs/SettingsDrawer';
import { NoteDetailModal } from './ui/components/NoteDetailModal';
import { IconCommand, IconDump, IconSearch, IconSettings } from './ui/components/Icons';

function AppShell() {
  const {
    ready,
    initError,
    online,
    activeTab,
    setActiveTab,
    settingsOpen,
    setSettingsOpen,
    bundles,
    queueState,
    toast,
  } = useApp();

  const pendingCount = bundles.filter((b) => b.status === 'in_inbox' || b.status === 'organizing').length;
  const dotClass =
    queueState.phase === 'organizing' ? 'busy' : !online ? 'offline' : '';
  const statusLabel =
    queueState.phase === 'organizing'
      ? 'Organizing'
      : !online
        ? 'Offline'
        : 'Ready';

  return (
    <div className="app-frame">
      <header className="app-header">
        <div className="brand-group">
          <div className="brand-mark" aria-hidden="true">S</div>
          <h1 className="brand-title">Second Brain</h1>
        </div>
        <div className="header-actions">
          <span className="status-dot-pill" aria-live="polite">
            <span className={`status-dot ${dotClass}`} />
            {statusLabel}
          </span>
          <button
            id="open-settings-btn"
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={() => setSettingsOpen(true)}
            aria-label="Open settings"
          >
            <IconSettings size={20} />
          </button>
        </div>
      </header>

      <main className="app-main">
        {initError ? (
          <div className="notice notice-danger">
            <strong>Vault failed to initialize:</strong> {initError}
          </div>
        ) : !ready ? (
          <div className="empty-state">
            <strong>Opening local Vault…</strong>
            <span className="muted">Initializing OPFS and IndexedDB.</span>
          </div>
        ) : (
          <>
            <div hidden={activeTab !== 'dump'}>
              <DumpTab />
            </div>
            <div hidden={activeTab !== 'search'}>
              <SearchAskTab />
            </div>
            <div hidden={activeTab !== 'command'}>
              <CommandTab />
            </div>
          </>
        )}
      </main>

      <nav className="tab-bar" aria-label="Primary">
        <button
          id="tab-dump"
          type="button"
          className={`tab-btn ${activeTab === 'dump' ? 'active' : ''}`}
          aria-current={activeTab === 'dump' ? 'page' : undefined}
          onClick={() => setActiveTab('dump')}
        >
          <IconDump size={20} />
          <span>Dump</span>
          {pendingCount > 0 && <span className="tab-badge">{pendingCount}</span>}
        </button>

        <button
          id="tab-search"
          type="button"
          className={`tab-btn ${activeTab === 'search' ? 'active' : ''}`}
          aria-current={activeTab === 'search' ? 'page' : undefined}
          onClick={() => setActiveTab('search')}
        >
          <IconSearch size={20} />
          <span>Search &amp; Ask</span>
        </button>

        <button
          id="tab-command"
          type="button"
          className={`tab-btn ${activeTab === 'command' ? 'active' : ''}`}
          aria-current={activeTab === 'command' ? 'page' : undefined}
          onClick={() => setActiveTab('command')}
        >
          <IconCommand size={20} />
          <span>Command</span>
        </button>
      </nav>

      {settingsOpen && <SettingsDrawer />}
      <NoteDetailModal />
      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}

export function App() {
  return (
    <AppProvider>
      <AppShell />
    </AppProvider>
  );
}
