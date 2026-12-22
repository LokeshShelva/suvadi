import { useEffect, useState } from 'react';
import {
  createVaultToolkit,
  extractWikilinkTarget,
  parseCompanionNote,
  serializeCompanionNote,
  type CompanionNote,
} from '../../vault';
import { useApp } from '../AppContext';
import { VaultMediaBlock } from '../components/VaultMedia';
import { IconArchive, IconClose } from '../components/Icons';

export function NoteDetailModal() {
  const { fs, searchIndex, openNotePath, setOpenNotePath, refreshVault, showToast } = useApp();
  const [note, setNote] = useState<CompanionNote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [confirmArchive, setConfirmArchive] = useState(false);

  useEffect(() => {
    setConfirmArchive(false);
    setError(null);
    if (!openNotePath) {
      setNote(null);
      return;
    }
    let active = true;
    (async () => {
      try {
        const md = await fs.readText(openNotePath);
        if (active) setNote(parseCompanionNote(md));
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      active = false;
    };
  }, [fs, openNotePath]);

  if (!openNotePath) return null;

  const toggleActionItem = async (idx: number) => {
    if (!note) return;
    const nextActions = note.actionItems.map((line, i) => {
      if (i !== idx) return line;
      if (/^-\s*\[x\]\s+/i.test(line)) return line.replace(/^-\s*\[x\]\s+/i, '- [ ] ');
      if (/^-\s*\[\s\]\s+/.test(line)) return line.replace(/^-\s*\[\s\]\s+/, '- [x] ');
      return `- [x] ${line}`;
    });
    const nextNote: CompanionNote = { ...note, actionItems: nextActions };
    const toolkit = createVaultToolkit(fs, searchIndex);
    await toolkit.write_note(openNotePath, serializeCompanionNote(nextNote));
    setNote(nextNote);
    await refreshVault();
  };

  const handleArchive = async () => {
    const toolkit = createVaultToolkit(fs, searchIndex);
    await toolkit.archive_file(openNotePath);
    showToast('Moved to Archive/');
    setOpenNotePath(null);
    await refreshVault();
  };

  const mediaPaths = note?.frontmatter.raw_media.map((m) => extractWikilinkTarget(m)) ?? [];

  return (
    <>
      <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Note details">
        <div className="modal-sheet">
          <div className="modal-header">
            <h2>{note?.frontmatter.title || openNotePath}</h2>
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={() => setOpenNotePath(null)}
              aria-label="Close note"
            >
              <IconClose size={20} />
            </button>
          </div>

          <div className="modal-body">
            {error && <div className="notice notice-danger">{error}</div>}
            {!note && !error && <p className="muted">Loading note…</p>}

            {note && (
              <>
                <div className="row-wrap">
                  <span className="chip-static">{note.frontmatter.folder}</span>
                  <span className="chip-static">{note.frontmatter.type}</span>
                  {note.frontmatter.date && <span className="faint mono">{note.frontmatter.date}</span>}
                </div>

                {note.frontmatter.tags.length > 0 && (
                  <div className="row-wrap">
                    {note.frontmatter.tags.map((t) => (
                      <span key={t} className="chip-static chip-accent">#{t}</span>
                    ))}
                  </div>
                )}

                {mediaPaths.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <p className="detail-section-label">Raw Media</p>
                    {mediaPaths.map((mp) => (
                      <VaultMediaBlock key={mp} fs={fs} path={mp} onOpenImage={setLightboxUrl} />
                    ))}
                  </div>
                )}

                {note.rawNote && (
                  <div>
                    <p className="detail-section-label">Raw Note (Immutable)</p>
                    <pre className="raw-block">{note.rawNote}</pre>
                  </div>
                )}

                {(note.frontmatter.summary || note.aiUnderstanding) && (
                  <div>
                    <p className="detail-section-label">AI Understanding</p>
                    {note.frontmatter.summary && (
                      <p style={{ margin: '0 0 8px', fontSize: '0.92rem' }}>{note.frontmatter.summary}</p>
                    )}
                    {note.aiUnderstanding && <pre className="raw-block">{note.aiUnderstanding}</pre>}
                  </div>
                )}

                {note.actionItems.length > 0 && (
                  <div>
                    <p className="detail-section-label">Action Items</p>
                    {note.actionItems.map((line, idx) => {
                      const done = /^-\s*\[x\]\s+/i.test(line);
                      const clean = line.replace(/^-\s*\[[ xX]\]\s+/, '');
                      return (
                        <label key={`${idx}-${clean}`} className="check-row">
                          <input type="checkbox" checked={done} onChange={() => void toggleActionItem(idx)} />
                          <span className={done ? 'check-done' : ''}>{clean}</span>
                        </label>
                      );
                    })}
                  </div>
                )}

                <hr className="divider" />

                <div>
                  <p className="detail-section-label">Search Metadata</p>
                  <div className="faint mono">Path: {openNotePath}</div>
                  {note.frontmatter.visible_text && (
                    <div className="faint" style={{ marginTop: 4 }}>
                      <strong>Visible text:</strong> {note.frontmatter.visible_text}
                    </div>
                  )}
                  {note.frontmatter.keywords.length > 0 && (
                    <div className="faint" style={{ marginTop: 4 }}>
                      <strong>Keywords:</strong> {note.frontmatter.keywords.join(', ')}
                    </div>
                  )}
                  {note.frontmatter.entities.length > 0 && (
                    <div className="faint" style={{ marginTop: 4 }}>
                      <strong>Entities:</strong> {note.frontmatter.entities.join(', ')}
                    </div>
                  )}
                </div>

                {!openNotePath.startsWith('Archive/') && (
                  <div className="row" style={{ justifyContent: 'flex-end', paddingTop: 4 }}>
                    {!confirmArchive ? (
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => setConfirmArchive(true)}
                      >
                        <IconArchive size={15} /> Archive Note
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => setConfirmArchive(false)}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => void handleArchive()}
                        >
                          Confirm Archive
                        </button>
                      </>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {lightboxUrl && (
        <div className="lightbox" onClick={() => setLightboxUrl(null)} role="dialog" aria-label="Full image">
          <button
            type="button"
            className="btn btn-icon lightbox-close"
            onClick={() => setLightboxUrl(null)}
            aria-label="Close image preview"
          >
            <IconClose size={20} />
          </button>
          <img src={lightboxUrl} alt="Full size capture" />
        </div>
      )}
    </>
  );
}
