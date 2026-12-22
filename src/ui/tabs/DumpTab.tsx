import { useState } from 'react';
import { useApp } from '../AppContext';
import { PhotoPicker } from '../components/PhotoPicker';
import { VoiceRecorder } from '../components/VoiceRecorder';
import { VaultMediaThumbnail } from '../components/VaultMedia';
import { IconAlert, IconRefresh, IconSparkle } from '../components/Icons';

export function DumpTab() {
  const {
    fs,
    online,
    settings,
    bundles,
    todayNotes,
    queueState,
    saveDump,
    retryBundle,
    triggerOrganizeNow,
    setOpenNotePath,
    setSettingsOpen,
  } = useApp();

  const [text, setText] = useState('');
  const [photos, setPhotos] = useState<Blob[]>([]);
  const [voiceBlob, setVoiceBlob] = useState<Blob | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canSave = text.trim().length > 0 || photos.length > 0 || voiceBlob !== null;
  const activeBundles = bundles.filter((b) => b.status !== 'filed');
  const pendingCount = bundles.filter((b) => b.status === 'in_inbox').length;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave || saving) return;
    setSaving(true);
    setError(null);
    try {
      await saveDump({
        text: text.trim() || undefined,
        images: photos,
        audio: voiceBlob ? [voiceBlob] : [],
      });
      setText('');
      setPhotos([]);
      setVoiceBlob(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const hasKey = settings.apiKey.trim().length > 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {!hasKey && (
        <div className="notice notice-warn">
          <IconAlert size={18} />
          <div style={{ flex: 1 }}>
            <strong>Offline capture works right now.</strong> Add your Gemini API key in{' '}
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              style={{
                background: 'none',
                border: 'none',
                color: 'inherit',
                fontWeight: 700,
                textDecoration: 'underline',
                cursor: 'pointer',
                padding: 0,
                font: 'inherit',
              }}
            >
              Settings
            </button>{' '}
            to auto-organize captures.
          </div>
        </div>
      )}

      {!online && (
        <div className="notice notice-warn">
          <IconAlert size={18} />
          <span>You’re offline. New captures stay safely queued in <code>_inbox/</code>.</span>
        </div>
      )}

      <form className="card" onSubmit={(e) => void handleSave(e)}>
        <textarea
          id="dump-text-input"
          className="composer-textarea"
          placeholder="Dump a thought, receipt note, reminder, or mixed Hindi/English note…"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />

        <PhotoPicker photos={photos} onChange={setPhotos} />
        <VoiceRecorder audioBlob={voiceBlob} onChange={setVoiceBlob} label="Record voice note" />

        {error && <div className="notice notice-danger">{error}</div>}

        <div className="row-between" style={{ paddingTop: 4 }}>
          <span className="faint">Raw media stays uncompressed in OPFS</span>
          <button
            id="dump-save-btn"
            type="submit"
            className="btn btn-primary"
            disabled={!canSave || saving}
          >
            {saving ? 'Saving…' : 'Save to Inbox'}
          </button>
        </div>
      </form>

      {/* Queue Status Bar */}
      <div className="card" style={{ gap: 10 }}>
        <div className="row-between">
          <div>
            <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>Inbox Queue</div>
            <p className="faint">
              {queueState.phase === 'organizing' && 'Organizing captures with Gemini…'}
              {queueState.phase === 'waiting' && `Auto-organizing in ${queueState.secondsRemaining}s…`}
              {queueState.phase === 'error' && (queueState.lastError || 'Last organize run failed.')}
              {queueState.phase === 'idle' &&
                (pendingCount > 0 ? `${pendingCount} waiting in _inbox/` : 'Inbox is clear')}
            </p>
          </div>
          <button
            id="organize-now-btn"
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={queueState.phase === 'organizing' || pendingCount === 0 || !online || !hasKey}
            onClick={() => void triggerOrganizeNow()}
          >
            <IconSparkle size={15} />
            {queueState.phase === 'organizing' ? 'Working…' : 'Organize Now'}
          </button>
        </div>

        {activeBundles.length > 0 && (
          <div className="note-list">
            {activeBundles.slice(0, 8).map((b) => (
              <div key={b.id} className="op-row" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ minWidth: 0 }}>
                  <div className="mono" style={{ fontWeight: 600 }}>
                    {b.files.length} file{b.files.length === 1 ? '' : 's'} · {b.createdAt.slice(11, 16)}
                  </div>
                  {b.error && (
                    <div className="faint" style={{ color: 'var(--danger)' }}>
                      {b.error}
                    </div>
                  )}
                </div>
                <div className="row">
                  <span
                    className={`chip-static ${
                      b.status === 'organizing'
                        ? 'chip-accent'
                        : b.status === 'failed'
                          ? 'chip-danger'
                          : 'chip-warn'
                    }`}
                  >
                    {b.status === 'in_inbox' ? 'In Inbox' : b.status === 'organizing' ? 'Organizing' : 'Failed'}
                  </span>
                  {b.status === 'failed' && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => void retryBundle(b.id)}
                      aria-label="Retry organizing bundle"
                    >
                      <IconRefresh size={14} /> Retry
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Today Rollup */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="section-heading">
          <h2>Today</h2>
          <span className="faint mono">{todayNotes.length} filed</span>
        </div>

        {todayNotes.length === 0 ? (
          <div className="empty-state">
            <strong>Nothing filed today yet</strong>
            <span className="muted">Dumps you save above land here once organized.</span>
          </div>
        ) : (
          <div className="note-list">
            {todayNotes.map((note) => (
              <button
                key={note.path}
                type="button"
                className="note-item"
                onClick={() => setOpenNotePath(note.path)}
              >
                <div className="row-between">
                  <p className="note-item-title">{note.title}</p>
                  <span className="chip-static">{note.folder}</span>
                </div>
                {note.summary && <p className="note-item-summary">{note.summary}</p>}
                {note.rawMediaPaths.length > 0 && (
                  <div className="media-strip">
                    {note.rawMediaPaths.slice(0, 4).map((mp) => (
                      <VaultMediaThumbnail key={mp} fs={fs} path={mp} />
                    ))}
                  </div>
                )}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
