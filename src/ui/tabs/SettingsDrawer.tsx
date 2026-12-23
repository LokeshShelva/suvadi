import { useEffect, useState } from 'react';
import {
  ActivityLog,
  ApiKeyCard,
  Button,
  MetaFiles,
  Notice,
  Sheet,
  StorageCard,
  Toggle,
} from '../../../design-system/components.jsx';
import { GeminiClient } from '../../agent';
import { VAULT_META_FILES, downloadVaultZip } from '../../vault';
import { formatBytes, isIosNonStandalone } from '../../lib/settings';
import { useApp } from '../AppContext';
import { useDialogA11y } from '../useDialogA11y';

export function SettingsDrawer() {
  const {
    fs,
    online,
    settings,
    updateSettings,
    storageStatus,
    allNotesCount,
    runCommand,
    setSettingsOpen,
    showToast,
  } = useApp();

  const sheetRef = useDialogA11y(true, () => setSettingsOpen(false));

  const [keyDraft, setKeyDraft] = useState(settings.apiKey);
  const [keyStatus, setKeyStatus] = useState<'testing' | 'ok' | 'error' | undefined>(undefined);
  const [keyMessage, setKeyMessage] = useState<string | undefined>(undefined);
  const [exportProgress, setExportProgress] = useState<string | undefined>(undefined);
  const [exportError, setExportError] = useState<string | null>(null);

  const [tidying, setTidying] = useState(false);
  const [tidyNotice, setTidyNotice] = useState<{ tone: 'info' | 'success' | 'danger'; text: string } | null>(null);

  const [activeMeta, setActiveMeta] = useState<string>(VAULT_META_FILES.RULES);
  const [rulesDraft, setRulesDraft] = useState('');
  const [indexText, setIndexText] = useState('');
  const [logText, setLogText] = useState('');

  useEffect(() => {
    void (async () => {
      const [r, i, l] = await Promise.all([
        (await fs.exists(VAULT_META_FILES.RULES)) ? fs.readText(VAULT_META_FILES.RULES) : '',
        (await fs.exists(VAULT_META_FILES.INDEX)) ? fs.readText(VAULT_META_FILES.INDEX) : '',
        (await fs.exists(VAULT_META_FILES.LOG)) ? fs.readText(VAULT_META_FILES.LOG) : '',
      ]);
      setRulesDraft(r);
      setIndexText(i);
      setLogText(l);
    })();
  }, [fs, allNotesCount]);

  const handleSaveKey = () => {
    updateSettings({ apiKey: keyDraft.trim() });
    setKeyStatus(undefined);
    setKeyMessage(undefined);
    showToast('API key saved locally');
  };

  const handleTestKey = async () => {
    const key = keyDraft.trim();
    if (!key) {
      setKeyStatus('error');
      setKeyMessage('Enter an API key first.');
      return;
    }
    setKeyStatus('testing');
    setKeyMessage(undefined);
    try {
      const client = new GeminiClient({ apiKey: key });
      const res = await client.testConnection();
      if (res.ok) {
        updateSettings({ apiKey: key });
        setKeyStatus('ok');
        setKeyMessage(`Connected via ${res.modelUsed}`);
      } else {
        setKeyStatus('error');
        setKeyMessage(res.error);
      }
    } catch (err) {
      setKeyStatus('error');
      setKeyMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveRules = async () => {
    await fs.writeText(VAULT_META_FILES.RULES, rulesDraft);
    showToast('Saved _meta/RULES.md');
  };

  const handleExport = async () => {
    setExportError(null);
    setExportProgress('0/0');
    try {
      const res = await downloadVaultZip(fs, (done, total) => {
        setExportProgress(`${done}/${total}`);
      });
      showToast(`Exported ${res.fileName}`);
      setExportProgress(undefined);
    } catch (err) {
      setExportProgress(undefined);
      setExportError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleTidyFolders = async () => {
    if (tidying) return;
    setTidying(true);
    setTidyNotice(null);
    try {
      const res = await runCommand({ preset: 'tidy_folders' });
      if (res.status === 'awaiting_confirmation') {
        setSettingsOpen(false);
      } else if (res.status === 'no_changes') {
        setTidyNotice({ tone: 'info', text: res.summary || 'Folders are already tidy.' });
      } else {
        setTidyNotice({ tone: 'success', text: res.summary || 'Tidy pass applied.' });
      }
    } catch (err) {
      setTidyNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Tidy Folders failed.',
      });
    } finally {
      setTidying(false);
    }
  };

  const used = storageStatus?.usageBytes ?? 0;
  const quota = storageStatus?.quotaBytes ?? 0;
  const pct = quota > 0 ? Math.min(100, Math.round((used / quota) * 100)) : 0;
  const showIosNudge = isIosNonStandalone() && !settings.iosNudgeDismissed;
  const hasKey = settings.apiKey.trim().length > 0;

  const logLines = logText
    .split('\n')
    .filter((l) => l.startsWith('- '))
    .map((l) => l.slice(2))
    .reverse();

  return (
    <div ref={sheetRef}>
      <Sheet title="Settings & Vault" onClose={() => setSettingsOpen(false)}>
        <Notice tone="warning">
          <b>You are on Gemini&apos;s Free tier.</b> Google may use what you send to improve its products.
          Limits are about 500 requests a day on Flash-Lite and 20 on 3.8 Flash. Use test data until you upgrade to Paid.
        </Notice>

        {showIosNudge && (
          <Notice tone="info">
            <div className="sv-stack">
              <span>
                <b>iPhone tip:</b> Tap Share → <b>Add to Home Screen</b> so iOS keeps your Vault storage
                persistent and enables standalone PWA mode.
              </span>
              <div>
                <Button variant="quiet" onClick={() => updateSettings({ iosNudgeDismissed: true })}>
                  Got it
                </Button>
              </div>
            </div>
          </Notice>
        )}

        <ApiKeyCard
          value={keyDraft}
          onChange={setKeyDraft}
          status={keyStatus}
          message={keyMessage}
          onSave={handleSaveKey}
          onTest={() => void handleTestKey()}
        />

        <hr className="sv-divider" />

        <div className="sv-stack">
          <Toggle
            label="Use Flash-Lite for Commands"
            hint="Saves Free-tier quota (~500 RPD vs ~20 RPD on 3.8 Flash)."
            checked={settings.preferFastModelForCommands}
            onChange={(checked) => updateSettings({ preferFastModelForCommands: checked })}
          />
          <Toggle
            label="Escalate Ask to 3.8 Flash"
            hint="Auto-falls back to Flash-Lite on HTTP 429."
            checked={settings.autoEscalateAsk}
            onChange={(checked) => updateSettings({ autoEscalateAsk: checked })}
          />
        </div>

        <hr className="sv-divider" />

        <div className="sv-stack">
          <StorageCard
            persistent={Boolean(storageStatus?.persisted)}
            used={formatBytes(storageStatus?.usageBytes ?? null)}
            quota={formatBytes(storageStatus?.quotaBytes ?? null)}
            percent={pct}
            exporting={exportProgress}
            onExport={() => void handleExport()}
          />
          {exportError && <Notice tone="danger">{exportError}</Notice>}
        </div>

        <hr className="sv-divider" />

        <section className="sv-stack">
          <h3 className="sv-h heading">Tidy Folders</h3>
          <p className="sv-p small sv-muted">
            Finds near-duplicate folders and tags. You approve the plan first.
          </p>
          <Button
            full
            busy={tidying}
            disabled={!online || !hasKey}
            onClick={() => void handleTidyFolders()}
          >
            {tidying ? 'Checking folders…' : 'Tidy Folders'}
          </Button>
          {tidyNotice && <Notice tone={tidyNotice.tone}>{tidyNotice.text}</Notice>}
        </section>

        <hr className="sv-divider" />

        <MetaFiles
          files={{
            [VAULT_META_FILES.RULES]: rulesDraft,
            [VAULT_META_FILES.INDEX]: indexText,
            [VAULT_META_FILES.LOG]: logText,
          }}
          active={activeMeta}
          onActive={setActiveMeta}
          onChangeRules={setRulesDraft}
          onSaveRules={() => void handleSaveRules()}
        />

        <ActivityLog lines={logLines} />
      </Sheet>
    </div>
  );
}
