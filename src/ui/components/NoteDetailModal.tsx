import { useEffect, useMemo, useState } from 'react';
import {
  ActionItems,
  AIUnderstanding,
  ArchiveAction,
  Lightbox,
  Notice,
  RawMedia,
  RawNote,
  SearchMetadata,
  Sheet,
  type Media,
} from '../../../design-system/components.jsx';
import {
  createVaultToolkit,
  extractWikilinkTarget,
  parseCompanionNote,
  serializeCompanionNote,
  type CompanionNote,
} from '../../vault';
import { getExtension } from '../../vault/path';
import { useApp } from '../AppContext';
import { useDialogA11y } from '../useDialogA11y';

function isImagePath(path: string): boolean {
  return ['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'heif'].includes(getExtension(path));
}

function isAudioPath(path: string): boolean {
  return ['m4a', 'mp4', 'webm', 'ogg', 'mp3', 'wav'].includes(getExtension(path));
}

function parseBulletPoints(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.replace(/^[-*•]\s+/, '').trim())
    .filter((line) => line.length > 0);
}

interface ResolvedMediaEntry {
  path: string;
  media: Media;
}

export function NoteDetailModal() {
  const { fs, searchIndex, enrichedPaths, openNotePath, setOpenNotePath, refreshVault, showToast } = useApp();
  const [note, setNote] = useState<CompanionNote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resolvedMedia, setResolvedMedia] = useState<ResolvedMediaEntry[]>([]);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  const sheetRef = useDialogA11y(Boolean(openNotePath) && lightboxIdx === null, () => {
    setOpenNotePath(null);
  });
  const lightboxRef = useDialogA11y(lightboxIdx !== null, () => {
    setLightboxIdx(null);
  });

  useEffect(() => {
    setLightboxIdx(null);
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

  const mediaPaths = useMemo(
    () => note?.frontmatter.raw_media.map((m) => extractWikilinkTarget(m)) ?? [],
    [note],
  );
  const mediaKey = mediaPaths.join('|');

  useEffect(() => {
    if (mediaPaths.length === 0) {
      setResolvedMedia([]);
      return;
    }
    let active = true;
    const urls: string[] = [];

    (async () => {
      const next: ResolvedMediaEntry[] = [];
      for (const mp of mediaPaths) {
        if (!isImagePath(mp) && !isAudioPath(mp)) {
          next.push({ path: mp, media: { missing: true, path: mp } });
          continue;
        }
        try {
          const { blob } = await fs.readBinary(mp);
          if (!active) return;
          const url = URL.createObjectURL(blob);
          urls.push(url);
          if (isImagePath(mp)) {
            next.push({ path: mp, media: { type: 'image', src: url, alt: mp } });
          } else {
            next.push({ path: mp, media: { type: 'audio', src: url } });
          }
        } catch {
          next.push({ path: mp, media: { missing: true, path: mp } });
        }
      }
      if (active) setResolvedMedia(next);
    })();

    return () => {
      active = false;
      for (const u of urls) URL.revokeObjectURL(u);
    };
  }, [fs, mediaKey]); // eslint-disable-line react-hooks/exhaustive-deps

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

  const title = note?.frontmatter.title || openNotePath;
  const metaParts: string[] = [];
  if (note?.frontmatter.folder) metaParts.push(note.frontmatter.folder);
  if (note?.frontmatter.date) metaParts.push(note.frontmatter.date);
  const tagLine = note?.frontmatter.tags.map((t) => `#${t}`).join(' ') ?? '';
  const fullMetaLine = [metaParts.join(' · '), tagLine].filter(Boolean).join(' · ');

  const aiPoints = note?.aiUnderstanding ? parseBulletPoints(note.aiUnderstanding) : [];
  const actionItems =
    note?.actionItems.map((line) => ({
      done: /^-\s*\[x\]\s+/i.test(line),
      text: line.replace(/^-\s*\[[ xX]\]\s+/, ''),
    })) ?? [];

  const lightboxEntry = lightboxIdx !== null ? resolvedMedia[lightboxIdx] : undefined;
  const lightboxImgSrc =
    lightboxEntry && 'type' in lightboxEntry.media && lightboxEntry.media.type === 'image'
      ? lightboxEntry.media.src
      : null;

  return (
    <>
      <div ref={sheetRef}>
        <Sheet title={title} onClose={() => setOpenNotePath(null)}>
          {error && <Notice tone="danger">{error}</Notice>}
          {!note && !error && <p className="sv-p small sv-muted">Loading note…</p>}

          {note && (
            <>
              {fullMetaLine && <p className="sv-p caption sv-muted sv-wrap">{fullMetaLine}</p>}

              {resolvedMedia.length > 0 && (
                <RawMedia
                  media={resolvedMedia.map((r) => r.media)}
                  onOpen={(idx) => {
                    const entry = resolvedMedia[idx];
                    if (entry && 'type' in entry.media && entry.media.type === 'image') {
                      setLightboxIdx(idx);
                    }
                  }}
                />
              )}

              {note.rawNote && <RawNote>{note.rawNote}</RawNote>}

              {(note.frontmatter.summary || aiPoints.length > 0) && (
                <AIUnderstanding
                  summary={note.frontmatter.summary || undefined}
                  points={aiPoints}
                  enriched={enrichedPaths.has(openNotePath) || undefined}
                />
              )}

              {actionItems.length > 0 && (
                <ActionItems items={actionItems} onToggle={(idx) => void toggleActionItem(idx)} />
              )}

              <SearchMetadata
                path={openNotePath}
                visibleText={note.frontmatter.visible_text || undefined}
                keywords={note.frontmatter.keywords}
                entities={note.frontmatter.entities}
              />

              {!openNotePath.startsWith('Archive/') && (
                <ArchiveAction onArchive={() => void handleArchive()} />
              )}
            </>
          )}
        </Sheet>
      </div>

      {lightboxImgSrc && lightboxEntry && (
        <div ref={lightboxRef}>
          <Lightbox
            src={lightboxImgSrc}
            alt={title}
            path={lightboxEntry.path}
            onClose={() => setLightboxIdx(null)}
          />
        </div>
      )}
    </>
  );
}
