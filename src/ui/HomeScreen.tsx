import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionPlan,
  AnswerCard,
  EmptyState,
  FilterChips,
  InputBar,
  NoteCard,
  Notice,
  type Media,
  type NoteCardProps,
  type Operation,
  type Photo,
} from '../../design-system/components.jsx';
import type { AskResponse, PlannedOperation, SourceCard } from '../agent';
import { formatDateYYYYMMDD, type CaptureBundleRecord, type NoteType, type SearchMatch, type VirtualFS } from '../vault';
import { useApp, type PendingBundlePreview } from './AppContext';
import { useVoiceRecorder } from './useVoiceRecorder';

type TypeFilter = 'All' | 'Notes' | 'Images' | 'Voice';
const FILTER_OPTIONS: TypeFilter[] = ['All', 'Notes', 'Images', 'Voice'];

function isImagePath(path: string): boolean {
  const lower = path.toLowerCase();
  return ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.heif'].some((ext) => lower.endsWith(ext));
}

function isAudioPath(path: string): boolean {
  const lower = path.toLowerCase();
  return ['.m4a', '.mp4', '.webm', '.ogg', '.mp3', '.wav'].some((ext) => lower.endsWith(ext));
}

/**
 * Resolves OPFS/IndexedDB media paths into revocable object URLs for design-system NoteCard.
 */
function useResolvedMedia(fs: VirtualFS, paths: string[]): Media[] {
  const key = paths.join('|');
  const [media, setMedia] = useState<Media[]>([]);

  useEffect(() => {
    if (paths.length === 0) {
      setMedia([]);
      return;
    }
    let active = true;
    const urls: string[] = [];

    (async () => {
      const resolved: Media[] = [];
      for (const p of paths.slice(0, 5)) {
        if (isAudioPath(p)) {
          resolved.push({ type: 'audio' });
        } else if (isImagePath(p)) {
          try {
            const { blob } = await fs.readBinary(p);
            if (!active) return;
            const url = URL.createObjectURL(blob);
            urls.push(url);
            resolved.push({ type: 'image', src: url, alt: '' });
          } catch {
            // Skip unavailable preview thumbnail on list card
          }
        }
      }
      if (active) setMedia(resolved);
    })();

    return () => {
      active = false;
      for (const u of urls) URL.revokeObjectURL(u);
    };
  }, [fs, key]); // eslint-disable-line react-hooks/exhaustive-deps

  return media;
}

/**
 * Resolves source-card thumbnails for AnswerCard sources.
 */
function useResolvedSourceCards(fs: VirtualFS, sources: SourceCard[]): NoteCardProps[] {
  const key = sources.map((s) => `${s.path}:${s.rawMediaPaths.join(',')}`).join('|');
  const [cards, setCards] = useState<NoteCardProps[]>(() =>
    sources.map((s) => ({
      title: s.title,
      folder: s.folder,
      date: s.date || undefined,
      enriched: s.enriched || undefined,
      rawSnippet: s.rawNoteSnippet || undefined,
    })),
  );

  useEffect(() => {
    let active = true;
    const urls: string[] = [];

    (async () => {
      const next: NoteCardProps[] = [];
      for (const s of sources) {
        const media: Media[] = [];
        for (const p of s.rawMediaPaths.slice(0, 5)) {
          if (isAudioPath(p)) {
            media.push({ type: 'audio' });
          } else if (isImagePath(p)) {
            try {
              const { blob } = await fs.readBinary(p);
              if (!active) return;
              const url = URL.createObjectURL(blob);
              urls.push(url);
              media.push({ type: 'image', src: url, alt: '' });
            } catch {
              // Skip missing thumbnail
            }
          }
        }
        next.push({
          title: s.title,
          folder: s.folder,
          date: s.date || undefined,
          enriched: s.enriched || undefined,
          rawSnippet: s.rawNoteSnippet || undefined,
          media,
        });
      }
      if (active) setCards(next);
    })();

    return () => {
      active = false;
      for (const u of urls) URL.revokeObjectURL(u);
    };
  }, [fs, key]); // eslint-disable-line react-hooks/exhaustive-deps

  return cards;
}

function ResolvedNoteCard({
  fs,
  note,
  enriched,
  onOpen,
}: {
  fs: VirtualFS;
  note: SearchMatch;
  enriched: boolean;
  onOpen: () => void;
}) {
  const media = useResolvedMedia(fs, note.rawMediaPaths);
  return (
    <NoteCard
      title={note.title}
      folder={note.folder}
      summary={note.summary || undefined}
      media={media}
      tags={note.tags}
      date={note.date || undefined}
      enriched={enriched || undefined}
      onOpen={onOpen}
    />
  );
}

function PendingBundleCard({
  fs,
  bundle,
  preview,
  online,
  hasKey,
  onRetry,
}: {
  fs: VirtualFS;
  bundle: CaptureBundleRecord;
  preview?: PendingBundlePreview;
  online: boolean;
  hasKey: boolean;
  onRetry: () => void;
}) {
  const imageMedia = useResolvedMedia(fs, preview?.imagePaths ?? []);
  const media: Media[] = preview?.hasAudio ? [...imageMedia, { type: 'audio' }] : imageMedia;

  let status: 'organizing' | 'offline' | 'nokey' | 'failed';
  if (bundle.status === 'failed') {
    status = 'failed';
  } else if (bundle.status === 'organizing') {
    status = 'organizing';
  } else if (!online) {
    status = 'offline';
  } else if (!hasKey) {
    status = 'nokey';
  } else {
    status = 'organizing';
  }

  return (
    <NoteCard
      status={status}
      rawSnippet={preview?.rawSnippet || undefined}
      media={media}
      error={status === 'failed' ? bundle.error || 'Saved, but not organized yet.' : undefined}
      onRetry={status === 'failed' ? onRetry : undefined}
    />
  );
}

function mapOperation(op: PlannedOperation): Operation {
  switch (op.kind) {
    case 'write_note':
      return {
        op: op.allowMergeAppend ? 'merge' : op.existed ? 'update' : 'create',
        path: op.path,
      };
    case 'move_file':
      return { op: 'move', path: op.src, to: op.dest };
    case 'archive_file':
      return { op: 'archive', path: op.path, to: 'Archive/' };
    case 'update_rules':
      return { op: 'rule', rule: op.ruleText };
  }
}

function formatDayHeading(dateStr: string, todayStr: string): string {
  if (!dateStr) return 'Earlier';
  if (dateStr === todayStr) return 'Today';
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yStr = formatDateYYYYMMDD(yesterday);
  if (dateStr === yStr) return 'Yesterday';
  return dateStr;
}

interface AskedPayload {
  text: string;
  audio: Blob | null;
}

export function HomeScreen() {
  const {
    fs,
    online,
    settings,
    searchIndex,
    bundles,
    bundlePreviews,
    allNotes,
    allNotesCount,
    enrichedPaths,
    pendingPlan,
    pendingPlanFallback,
    setPendingPlan,
    saveDump,
    retryBundle,
    runUnified,
    applyActionPlan,
    setOpenNotePath,
    showToast,
  } = useApp();

  const [draft, setDraft] = useState('');
  const [filter, setFilter] = useState<TypeFilter>('All');
  const [photos, setPhotos] = useState<Blob[]>([]);
  const [photoPreviews, setPhotoPreviews] = useState<Photo[]>([]);
  const [busy, setBusy] = useState<'save' | 'ask' | undefined>(undefined);
  const [applyingPlan, setApplyingPlan] = useState(false);
  const [inputError, setInputError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<{ tone: 'info' | 'success' | 'danger'; text: string } | null>(null);

  const [answer, setAnswer] = useState<AskResponse | null>(null);
  const [askedPayload, setAskedPayload] = useState<AskedPayload | null>(null);

  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const voice = useVoiceRecorder();

  const hasKey = settings.apiKey.trim().length > 0;
  const query = draft.trim();
  const todayStr = formatDateYYYYMMDD();

  useEffect(() => {
    const urls = photos.map((blob, i) => ({
      src: URL.createObjectURL(blob),
      alt: `Attached photo ${i + 1}`,
    }));
    setPhotoPreviews(urls);
    return () => {
      for (const u of urls) URL.revokeObjectURL(u.src);
    };
  }, [photos]);

  const sourceCards = useResolvedSourceCards(fs, answer?.sources ?? []);

  const addPhotoFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setPhotos((prev) => [...prev, ...Array.from(fileList)]);
    setInputError(null);
  };

  const handleSave = async () => {
    if (busy || (!draft.trim() && photos.length === 0 && !voice.audioBlob)) return;
    setBusy('save');
    setInputError(null);
    setStatusNotice(null);
    try {
      await saveDump({
        text: draft.trim() || undefined,
        images: photos,
        audio: voice.audioBlob ? [voice.audioBlob] : [],
      });
      setDraft('');
      setPhotos([]);
      voice.clear();
      setAnswer(null);
      setAskedPayload(null);
    } catch (err) {
      setInputError(
        err instanceof Error ? err.message : 'Could not save to this device. Your draft is still here.',
      );
    } finally {
      setBusy(undefined);
    }
  };

  const handleAsk = async () => {
    if (busy || (!query && !voice.audioBlob)) return;
    setBusy('ask');
    setInputError(null);
    setStatusNotice(null);
    setAnswer(null);
    const snapshot: AskedPayload = { text: query, audio: voice.audioBlob };

    try {
      const outcome = await runUnified({
        text: snapshot.text || undefined,
        audio: snapshot.audio ?? undefined,
      });

      if (outcome.kind === 'answer') {
        setAnswer(outcome.response);
        setAskedPayload(snapshot);
        setDraft('');
        voice.clear();
      } else {
        const cmd = outcome.result;
        setAskedPayload(null);
        if (cmd.status === 'awaiting_confirmation') {
          setDraft('');
          voice.clear();
        } else if (cmd.status === 'executed') {
          setDraft('');
          voice.clear();
          setStatusNotice({
            tone: 'success',
            text: `Applied ${cmd.execution?.appliedCount ?? 0} change(s): ${cmd.summary}`,
          });
        } else {
          setStatusNotice({ tone: 'info', text: cmd.summary });
          setDraft('');
          voice.clear();
        }
      }
    } catch (err) {
      setInputError(err instanceof Error ? err.message : 'Request failed. Your draft is still here.');
    } finally {
      setBusy(undefined);
    }
  };

  const handleSaveInstead = async () => {
    if (!askedPayload || busy) return;
    setBusy('save');
    setInputError(null);
    try {
      await saveDump({
        text: askedPayload.text || undefined,
        audio: askedPayload.audio ? [askedPayload.audio] : [],
      });
      setAnswer(null);
      setAskedPayload(null);
    } catch (err) {
      setInputError(err instanceof Error ? err.message : 'Could not save note.');
    } finally {
      setBusy(undefined);
    }
  };

  const handleApplyPlan = async () => {
    if (!pendingPlan || applyingPlan) return;
    setApplyingPlan(true);
    setStatusNotice(null);
    try {
      const exec = await applyActionPlan(pendingPlan);
      setStatusNotice({
        tone: exec.failed.length > 0 ? 'danger' : 'success',
        text:
          exec.failed.length > 0
            ? `Applied ${exec.appliedCount} operation(s), ${exec.failed.length} failed.`
            : `Applied ${exec.appliedCount} operation(s).`,
      });
    } catch (err) {
      setStatusNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Could not apply plan.',
      });
    } finally {
      setApplyingPlan(false);
    }
  };

  const handleCancelPlan = () => {
    setPendingPlan(null);
    setStatusNotice({ tone: 'info', text: 'Cancelled. No files were changed.' });
    showToast('Plan cancelled');
  };

  const activeBundles = useMemo(
    () => bundles.filter((b) => b.status !== 'filed'),
    [bundles],
  );

  const matches = useMemo(() => {
    if (!query) return [];
    const raw = searchIndex.search(query, { limit: 60 });
    if (filter === 'All') return raw;
    if (filter === 'Images') return raw.filter((m) => m.type === 'image' || m.type === 'image+note' || m.type === 'bundle');
    if (filter === 'Voice') return raw.filter((m) => m.type === 'voice' || m.type === 'voice+note' || m.type === 'bundle');
    return raw.filter((m) => m.type === ('note' satisfies NoteType));
  }, [filter, query, searchIndex, allNotesCount]);

  const groupedNotes = useMemo(() => {
    const groups: Array<{ label: string; date: string; notes: SearchMatch[] }> = [];
    const map = new Map<string, SearchMatch[]>();
    for (const n of allNotes) {
      const key = n.date || '';
      const arr = map.get(key) ?? [];
      arr.push(n);
      map.set(key, arr);
    }
    const keys = [...map.keys()].sort((a, b) => b.localeCompare(a));
    for (const k of keys) {
      groups.push({ label: formatDayHeading(k, todayStr), date: k, notes: map.get(k) ?? [] });
    }
    return groups;
  }, [allNotes, todayStr]);

  const planWarnings = useMemo(() => {
    if (!pendingPlan) return [];
    // ActionPlan component already renders the fixed "No undo/rollback in v1" heading
    return pendingPlan.warnings.filter((w) => !w.toLowerCase().includes('no undo/rollback'));
  }, [pendingPlan]);

  return (
    <>
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden-input"
        onChange={(e) => {
          addPhotoFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={galleryRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden-input"
        onChange={(e) => {
          addPhotoFiles(e.target.files);
          e.target.value = '';
        }}
      />

      <main className="sv-main">
        {query ? (
          <>
            <p className="sv-p small sv-muted">
              {matches.length} {matches.length === 1 ? 'match' : 'matches'}
            </p>
            <FilterChips
              label="Filter matches by type"
              options={FILTER_OPTIONS}
              value={filter}
              onChange={(v) => setFilter(v as TypeFilter)}
            />
            {matches.length === 0 ? (
              <EmptyState title="No matches yet">
                Ask to re-inspect raw photos and voice notes.
              </EmptyState>
            ) : (
              matches.map((note) => (
                <ResolvedNoteCard
                  key={note.path}
                  fs={fs}
                  note={note}
                  enriched={enrichedPaths.has(note.path)}
                  onOpen={() => setOpenNotePath(note.path)}
                />
              ))
            )}
          </>
        ) : pendingPlan ? (
          <ActionPlan
            summary={pendingPlan.summary}
            reasons={pendingPlan.confirmationReasons}
            warnings={planWarnings}
            operations={pendingPlan.operations.map(mapOperation)}
            fallback={pendingPlanFallback || undefined}
            applying={applyingPlan}
            onCancel={handleCancelPlan}
            onApply={() => void handleApplyPlan()}
          />
        ) : answer ? (
          <AnswerCard
            question={askedPayload?.text || answer.interpretedQuery}
            found={!answer.notFound}
            reinspected={answer.reInspectedPaths.length > 0}
            enriched={answer.enrichedPaths.length > 0}
            fallback={answer.fallbackUsed}
            sources={sourceCards}
            onOpenSource={(idx) => {
              const src = answer.sources[idx];
              if (src) setOpenNotePath(src.path);
            }}
            onSaveInstead={() => void handleSaveInstead()}
          >
            {answer.answer}
          </AnswerCard>
        ) : (
          <>
            {statusNotice && <Notice tone={statusNotice.tone}>{statusNotice.text}</Notice>}

            {activeBundles.length > 0 && (
              <section className="sv-stack" aria-label="Pending captures">
                <h2 className="sv-h caption sv-muted">Today</h2>
                {activeBundles.map((b) => (
                  <PendingBundleCard
                    key={b.id}
                    fs={fs}
                    bundle={b}
                    preview={bundlePreviews[b.id]}
                    online={online}
                    hasKey={hasKey}
                    onRetry={() => void retryBundle(b.id)}
                  />
                ))}
              </section>
            )}

            {groupedNotes.length > 0 ? (
              groupedNotes.map((group, gi) => (
                <section className="sv-stack" key={group.date || 'earlier'} aria-label={group.label}>
                  {!(activeBundles.length > 0 && group.label === 'Today' && gi === 0) && (
                    <h2 className="sv-h caption sv-muted">{group.label}</h2>
                  )}
                  {group.notes.map((note) => (
                    <ResolvedNoteCard
                      key={note.path}
                      fs={fs}
                      note={note}
                      enriched={enrichedPaths.has(note.path)}
                      onOpen={() => setOpenNotePath(note.path)}
                    />
                  ))}
                </section>
              ))
            ) : (
              activeBundles.length === 0 && (
                <EmptyState title="Nothing in Suvadi yet">
                  Save a note, photo, or voice memo below.
                </EmptyState>
              )
            )}
          </>
        )}
      </main>

      <InputBar
        value={draft}
        onChange={(v) => {
          setDraft(v);
          if (inputError) setInputError(null);
        }}
        photos={photoPreviews}
        onRemovePhoto={(idx) => setPhotos((prev) => prev.filter((_, i) => i !== idx))}
        voice={voice.voiceProps}
        onRecord={() => void voice.startRecording()}
        onCamera={() => cameraRef.current?.click()}
        onGallery={() => galleryRef.current?.click()}
        onSave={() => void handleSave()}
        onAsk={() => void handleAsk()}
        busy={busy}
        canAsk={online && hasKey}
        error={inputError ?? undefined}
      />
    </>
  );
}
