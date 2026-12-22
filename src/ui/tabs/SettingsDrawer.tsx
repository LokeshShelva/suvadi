import { useEffect, useState } from 'react';
import { GeminiClient } from '../../agent';
import { VAULT_META_FILES, downloadVaultZip } from '../../vault';
import { formatBytes, isIosNonStandalone } from '../../lib/settings';
import { useApp } from '../AppContext';
import { IconAlert, IconClose, IconDownload } from '../components/Icons';

export function SettingsDrawer() {
  const {
    fs,
    settings,
    updateSettings,
    storageStatus,
    setSettingsOpen,
    showToast,
  } = useApp();

  const [keyDraft, setKeyDraft] = useState(settings.apiKey);
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState('');

  const [activeMeta, setActiveMeta] = useState<'RULES' | 'INDEX' | 'LOG'>('RULES');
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
  }, [fs]);

  const handleSaveKey = () => {
    updateSettings({ apiKey: keyDraft.trim() });
    setTestResult(null);
    showToast('API key saved locally');
  };

  const handleTestKey = async () => {
    const key = keyDraft.trim();
    if (!key) {
      setTestResult({ ok: false, msg: 'Enter an API key first.' });
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const client = new GeminiClient({ apiKey: key });
      const res = await client.testConnection();
      if (res.ok) {
        updateSettings({ apiKey: key });
        setTestResult({ ok: true, msg: `Connected via ${res.modelUsed}` });
      } else {
        setTestResult({ ok: false, msg: res.error });
      }
    } catch (err) {
      setTestResult({ ok: false, msg: err instanceof Error ? err.message : String(err) });
    } finally {
      setTesting(false);
    }
  };

  const handleSaveRules = async () => {
    await fs.writeText(VAULT_META_FILES.RULES, rulesDraft);
    showToast('Saved _meta/RULES.md');
  };

  const handleExport = async () => {
    setExporting(true);
    setExportProgress('Preparing archive…');
    try {
      const res = await downloadVaultZip(fs, (done, total) => {
        setExportProgress(`Packing ${done}/${total} files…`);
      });
      showToast(`Exported ${res.fileName}`);
      setExportProgress('');
    } catch (err) {
      setExportProgress(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(false);
    }
  };

  const used = storageStatus?.usageBytes ?? 0;
  const quota = storageStatus?.quotaBytes ?? 0;
  const pct = quota > 0 ? Math.min(100, Math.round((used / quota) * 100)) : 0;
  const showIosNudge = isIosNonStandalone() && !settings.iosNudgeDismissed;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Settings">
      <div className="modal-sheet">
        <div className="modal-header">
          <h2>Settings &amp; Vault</h2>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={() => setSettingsOpen(false)}
            aria-label="Close settings"
          >
            <IconClose size={20} />
          </button>
        </div>

        <div className="modal-body">
          {/* Free-tier notice */}
          <div className="notice notice-warn">
            <IconAlert size={18} />
            <span>
              <strong>Free-tier note:</strong> Gemini Free-tier content may be used by Google to improve products and
              has tighter daily caps (~500 RPD Flash-Lite / ~20 RPD 3.8 Flash). Use test data until switching to Paid.
            </span>
          </div>

          {showIosNudge && (
            <div className="notice">
              <div style={{ flex: 1 }}>
                <strong>iPhone tip:</strong> Tap Share → <strong>Add to Home Screen</strong> so iOS keeps your Vault
                storage persistent and enables standalone PWA mode.
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => updateSettings({ iosNudgeDismissed: true })}
              >
                Got it
              </button>
            </div>
          )}

          {/* API Key */}
          <div className="card">
            <div className="detail-section-label" style={{ margin: 0 }}>Gemini API Key (Stored On-Device)</div>
            <div className="row">
              <input
                id="settings-api-key"
                type={showKey ? 'text' : 'password'}
                placeholder="AIza…"
                value={keyDraft}
                onChange={(e) => setKeyDraft(e.target.value)}
                autoComplete="off"
              />
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setShowKey((s) => !s)}
              >
                {showKey ? 'Hide' : 'Show'}
              </button>
            </div>
            <div className="row">
              <button type="button" className="btn btn-primary btn-sm" onClick={handleSaveKey}>
                Save Key
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={testing}
                onClick={() => void handleTestKey()}
              >
                {testing ? 'Testing…' : 'Test Connection'}
              </button>
            </div>
            {testResult && (
              <p className="faint" style={{ color: testResult.ok ? 'var(--success)' : 'var(--danger)' }}>
                {testResult.msg}
              </p>
            )}
          </div>

          {/* Model preferences */}
          <div className="card">
            <div className="detail-section-label" style={{ margin: 0 }}>Model Routing</div>
            <label className="toggle-row">
              <div>
                <div style={{ fontSize: '0.9rem', fontWeight: 600 }}>Use Flash-Lite for Commands</div>
                <div className="faint">Saves Free-tier quota (~500 RPD vs ~20 RPD on 3.8 Flash).</div>
              </div>
              <input
                type="checkbox"
                checked={settings.preferFastModelForCommands}
                onChange={(e) => updateSettings({ preferFastModelForCommands: e.target.checked })}
              />
            </label>
            <label className="toggle-row">
              <div>
                <div style={{ fontSize: '0.9rem', fontWeight: 600 }}>Escalate Ask to 3.8 Flash</div>
                <div className="faint">Auto-falls back to Flash-Lite on HTTP 429.</div>
              </div>
              <input
                type="checkbox"
                checked={settings.autoEscalateAsk}
                onChange={(e) => updateSettings({ autoEscalateAsk: e.target.checked })}
              />
            </label>
          </div>

          {/* Storage & Backup */}
          <div className="card">
            <div className="row-between">
              <div className="detail-section-label" style={{ margin: 0 }}>Storage &amp; Backup</div>
              <span className={`chip-static ${storageStatus?.persisted ? 'chip-success' : 'chip-warn'}`}>
                {storageStatus?.persisted ? 'Persistent' : 'Best-effort'}
              </span>
            </div>
            <div className="faint mono">
              {formatBytes(storageStatus?.usageBytes ?? null)} used of {formatBytes(storageStatus?.quotaBytes ?? null)}
              {quota > 0 ? ` (${pct}%)` : ''}
            </div>
            {quota > 0 && (
              <div className="storage-bar">
                <div className="storage-fill" style={{ width: `${pct}%` }} />
              </div>
            )}
            {pct >= 80 && (
              <p className="faint" style={{ color: 'var(--warn)' }}>
                Storage is above 80% full — export a backup `.zip` and archive older items.
              </p>
            )}
            <button
              id="export-zip-btn"
              type="button"
              className="btn btn-secondary"
              disabled={exporting}
              onClick={() => void handleExport()}
            >
              <IconDownload size={16} />
              {exporting ? exportProgress || 'Exporting…' : 'Export Obsidian Vault (.zip)'}
            </button>
          </div>

          {/* _meta/* Viewer / Editor */}
          <div className="card">
            <div className="row-wrap">
              {(['RULES', 'INDEX', 'LOG'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  className={`chip ${activeMeta === tab ? 'active' : ''}`}
                  onClick={() => setActiveMeta(tab)}
                >
                  _meta/{tab}.md
                </button>
              ))}
            </div>

            {activeMeta === 'RULES' ? (
              <>
                <textarea
                  value={rulesDraft}
                  onChange={(e) => setRulesDraft(e.target.value)}
                  style={{ minHeight: 160, fontFamily: 'var(--font-mono)', fontSize: '0.78rem' }}
                />
                <button type="button" className="btn btn-primary btn-sm" onClick={() => void handleSaveRules()}>
                  Save RULES.md
                </button>
              </>
            ) : activeMeta === 'INDEX' ? (
              <pre className="meta-pre">{indexText || '(empty)'}</pre>
            ) : (
              <pre className="meta-pre">{logText || '(empty)'}</pre>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
