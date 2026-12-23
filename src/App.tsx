import { AppHeader, StartupState, Toast } from '../design-system/components.jsx';
import { AppProvider, useApp } from './ui/AppContext';
import { HomeScreen } from './ui/HomeScreen';
import { SettingsDrawer } from './ui/tabs/SettingsDrawer';
import { NoteDetailModal } from './ui/components/NoteDetailModal';

function AppShell() {
  const {
    ready,
    initError,
    online,
    settingsOpen,
    setSettingsOpen,
    toast,
  } = useApp();

  if (initError) {
    return (
      <div className="sv-app">
        <StartupState error={initError} />
      </div>
    );
  }

  if (!ready) {
    return (
      <div className="sv-app">
        <StartupState />
      </div>
    );
  }

  return (
    <div className="sv-app">
      <AppHeader offline={!online} onSettings={() => setSettingsOpen(true)} />
      <HomeScreen />
      {settingsOpen && <SettingsDrawer />}
      <NoteDetailModal />
      {toast && <Toast>{toast}</Toast>}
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
