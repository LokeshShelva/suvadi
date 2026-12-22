import { useMemo, useState } from 'react';
import type { AskResponse } from '../../agent';
import type { NoteType } from '../../vault';
import { useApp } from '../AppContext';
import { VoiceRecorder } from '../components/VoiceRecorder';
import { VaultMediaThumbnail } from '../components/VaultMedia';
import { IconAlert, IconSparkle } from '../components/Icons';

type TypeFilter = 'all' | 'note' | 'image' | 'voice';

export function SearchAskTab() {
  const { fs, searchIndex, allNotesCount, online, settings, askVault, setOpenNotePath, setSettingsOpen } = useApp();

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<TypeFilter>('all');
  const [voiceQuery, setVoiceQuery] = useState<Blob | null>(null);
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<AskResponse | null>(null);

  const hasKey = settings.apiKey.trim().length > 0;

  const matches = useMemo(() => {
    const raw = searchIndex.search(query, { limit: 40 });
    if (filter === 'all') return raw;
    if (filter === 'image') return raw.filter((m) => m.type === 'image' || m.type === 'image+note' || m.type === 'bundle');
    if (filter === 'voice') return raw.filter((m) => m.type === 'voice' || m.type === 'voice+note' || m.type === 'bundle');
    return raw.filter((m) => m.type === ('note' satisfies NoteType));
  }, [filter, query, searchIndex, allNotesCount]);

  const handleAsk = async () => {
    if ((!query.trim() && !voiceQuery) || asking) return;
    setAsking(true);
    setAskError(null);
    try {
      const res = await askVault({
        textQuery: query.trim() || undefined,
        audioQuery: voiceQuery ?? undefined,
      });
      setAnswer(res);
    } catch (err) {
      setAskError(err instanceof Error ? err.message : String(err));
    } finally {
      setAsking(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card">
        <div className="row">
          <input
            id="search-ask-input"
            type="search"
            placeholder="Search or ask your Vault…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (query.trim() || voiceQuery) && hasKey && online) {
                void handleAsk();
              }
            }}
          />
          <VoiceRecorder audioBlob={voiceQuery} onChange={setVoiceQuery} compact label="Ask by voice" />
        </div>

        <div className="row-wrap">
          {(['all', 'note', 'image', 'voice'] as const).map((key) => (
            <button
              key={key}
              type="button"
              className={`chip ${filter === key ? 'active' : ''}`}
              onClick={() => setFilter(key)}
            >
              {key === 'all' ? 'All' : key === 'note' ? 'Notes' : key === 'image' ? 'Images' : 'Voice'}
            </button>
          ))}
          <span className="spacer" />
          <button
            id="ask-vault-btn"
            type="button"
            className="btn btn-primary btn-sm"
            disabled={asking || (!query.trim() && !voiceQuery) || !online || !hasKey}
            onClick={() => void handleAsk()}
          >
            <IconSparkle size={14} />
            {asking ? 'Thinking…' : 'Ask Vault'}
          </button>
        </div>

        {!hasKey && (
          <p className="faint">
            Offline search works anytime. Add a Gemini key in{' '}
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--accent)',
                fontWeight: 600,
                cursor: 'pointer',
                padding: 0,
                font: 'inherit',
              }}
            >
              Settings
            </button>{' '}
            for AI answers &amp; Live Re-Inspection.
          </p>
        )}
      </div>

      {askError && (
        <div className="notice notice-danger">
          <IconAlert size={18} />
          <span>{askError}</span>
        </div>
      )}

      {/* Grounded Answer */}
      {answer && (
        <div className="card" style={{ borderColor: 'var(--border-strong)' }}>
          <div className="row-between">
            <span className="detail-section-label" style={{ margin: 0 }}>
              {answer.notFound ? 'Not Found in Vault' : 'Grounded Answer'}
            </span>
            <div className="row-wrap">
              {answer.reInspectedPaths.length > 0 && (
                <span className="chip-static chip-accent">Re-inspected media</span>
              )}
              {answer.enrichedPaths.length > 0 && (
                <span className="chip-static chip-success">Enriched</span>
              )}
              {answer.fallbackUsed && <span className="chip-static chip-warn">429 fallback</span>}
            </div>
          </div>
          <p className="answer-text">{answer.answer}</p>

          {answer.sources.length > 0 && (
            <>
              <hr className="divider" />
              <div className="detail-section-label" style={{ margin: 0 }}>
                Sources ({answer.sources.length})
              </div>
              <div className="note-list">
                {answer.sources.map((src) => (
                  <button
                    key={src.path}
                    type="button"
                    className="note-item"
                    onClick={() => setOpenNotePath(src.path)}
                    style={{ background: 'var(--bg)' }}
                  >
                    <div className="row-between">
                      <p className="note-item-title">{src.title}</p>
                      <div className="row">
                        {src.enriched && <span className="chip-static chip-success">Enriched</span>}
                        <span className="chip-static">{src.folder}</span>
                      </div>
                    </div>
                    {src.rawNoteSnippet && (
                      <p className="note-item-summary">Raw: {src.rawNoteSnippet}</p>
                    )}
                    {src.rawMediaPaths.length > 0 && (
                      <div className="media-strip">
                        {src.rawMediaPaths.slice(0, 4).map((mp) => (
                          <VaultMediaThumbnail key={mp} fs={fs} path={mp} />
                        ))}
                      </div>
                    )}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* Instant Offline Matches */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="section-heading">
          <h2>{query.trim() ? 'Instant Matches' : 'All Notes'}</h2>
          <span className="faint mono">{matches.length}</span>
        </div>

        {matches.length === 0 ? (
          <div className="empty-state">
            <strong>{query.trim() ? 'No instant matches' : 'Your Vault is empty'}</strong>
            <span className="muted">
              {query.trim()
                ? 'Try Ask Vault to re-inspect raw photos and voice notes.'
                : 'Save your first capture on the Dump tab.'}
            </span>
          </div>
        ) : (
          <div className="note-list">
            {matches.map((m) => (
              <button
                key={m.path}
                type="button"
                className="note-item"
                onClick={() => setOpenNotePath(m.path)}
              >
                <div className="row-between">
                  <p className="note-item-title">{m.title}</p>
                  <span className="chip-static">{m.folder}</span>
                </div>
                {m.summary && <p className="note-item-summary">{m.summary}</p>}
                {m.tags.length > 0 && (
                  <div className="row-wrap">
                    {m.tags.slice(0, 4).map((tag) => (
                      <span key={tag} className="faint mono">#{tag}</span>
                    ))}
                    <span className="spacer" />
                    {m.date && <span className="faint mono">{m.date}</span>}
                  </div>
                )}
                {m.rawMediaPaths.length > 0 && (
                  <div className="media-strip">
                    {m.rawMediaPaths.slice(0, 4).map((mp) => (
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
