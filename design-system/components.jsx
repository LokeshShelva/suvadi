// Suvadi components, React 18 or later. Load tokens.css, then components.css, once at the app root.
import React, { useState, useRef, useEffect } from 'react';
const ICONS = {
 "plus": "<path d=\"M5 12h14\" /><path d=\"M12 5v14\" />",
 "sparkles": "<path d=\"M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z\" /><path d=\"M20 3v4\" /><path d=\"M22 5h-4\" /><path d=\"M4 17v2\" /><path d=\"M5 18H3\" />",
 "settings": "<path d=\"M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z\" /><circle cx=\"12\" cy=\"12\" r=\"3\" />",
 "camera": "<path d=\"M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z\" /><circle cx=\"12\" cy=\"13\" r=\"3\" />",
 "images": "<path d=\"M18 22H4a2 2 0 0 1-2-2V6\" /><path d=\"m22 13-1.296-1.296a2.41 2.41 0 0 0-3.408 0L11 18\" /><circle cx=\"12\" cy=\"8\" r=\"2\" /><rect width=\"16\" height=\"16\" x=\"6\" y=\"2\" rx=\"2\" />",
 "mic": "<path d=\"M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z\" /><path d=\"M19 10v2a7 7 0 0 1-14 0v-2\" /><line x1=\"12\" x2=\"12\" y1=\"19\" y2=\"22\" />",
 "square": "<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\" />",
 "play": "<polygon points=\"6 3 20 12 6 21 6 3\" />",
 "pause": "<rect x=\"14\" y=\"4\" width=\"4\" height=\"16\" rx=\"1\" /><rect x=\"6\" y=\"4\" width=\"4\" height=\"16\" rx=\"1\" />",
 "audio-lines": "<path d=\"M2 10v3\" /><path d=\"M6 6v11\" /><path d=\"M10 3v18\" /><path d=\"M14 8v7\" /><path d=\"M18 5v13\" /><path d=\"M22 10v3\" />",
 "x": "<path d=\"M18 6 6 18\" /><path d=\"m6 6 12 12\" />",
 "check": "<path d=\"M20 6 9 17l-5-5\" />",
 "lock": "<rect width=\"18\" height=\"11\" x=\"3\" y=\"11\" rx=\"2\" ry=\"2\" /><path d=\"M7 11V7a5 5 0 0 1 10 0v4\" />",
 "folder": "<path d=\"M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z\" />",
 "archive": "<rect width=\"20\" height=\"5\" x=\"2\" y=\"3\" rx=\"1\" /><path d=\"M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8\" /><path d=\"M10 12h4\" />",
 "download": "<path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\" /><polyline points=\"7 10 12 15 17 10\" /><line x1=\"12\" x2=\"12\" y1=\"15\" y2=\"3\" />",
 "share": "<path d=\"M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8\" /><polyline points=\"16 6 12 2 8 6\" /><line x1=\"12\" x2=\"12\" y1=\"2\" y2=\"15\" />",
 "refresh-cw": "<path d=\"M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8\" /><path d=\"M21 3v5h-5\" /><path d=\"M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16\" /><path d=\"M8 16H3v5\" />",
 "eye": "<path d=\"M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0\" /><circle cx=\"12\" cy=\"12\" r=\"3\" />",
 "chevron-down": "<path d=\"m6 9 6 6 6-6\" />",
 "cloud-off": "<path d=\"m2 2 20 20\" /><path d=\"M5.782 5.782A7 7 0 0 0 9 19h8.5a4.5 4.5 0 0 0 1.307-.193\" /><path d=\"M21.532 16.5A4.5 4.5 0 0 0 17.5 10h-1.79A7.008 7.008 0 0 0 10 5.07\" />",
 "triangle-alert": "<path d=\"m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3\" /><path d=\"M12 9v4\" /><path d=\"M12 17h.01\" />",
 "circle-alert": "<circle cx=\"12\" cy=\"12\" r=\"10\" /><line x1=\"12\" x2=\"12\" y1=\"8\" y2=\"12\" /><line x1=\"12\" x2=\"12.01\" y1=\"16\" y2=\"16\" />",
 "info": "<circle cx=\"12\" cy=\"12\" r=\"10\" /><path d=\"M12 16v-4\" /><path d=\"M12 8h.01\" />"
};

const SOLID = { play: 1, pause: 1, square: 1 };
function Icon({ name, size = 18, title }) {
  return <svg className="sv-icon" width={size} height={size} viewBox="0 0 24 24" fill={SOLID[name] ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"
    role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true} dangerouslySetInnerHTML={{ __html: ICONS[name] || '' }} />;
}

function BrandMark({ size = 32, wordmark = false }) {
  return <span className="sv-brand" role="img" aria-label="Suvadi">
    <svg className="sv-brand-tile" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="14" fill="var(--mark)" />
      <path d="M19 17A7.5 7.5 0 0 0 19 32M45 32A7.5 7.5 0 0 1 45 47" fill="none" stroke="var(--mark-leaf)" strokeWidth="3" />
      <path d="M19 12.5H53V21.5H19ZM19 27.5H45V36.5H19ZM11 42.5H45V51.5H11Z" fill="var(--mark-leaf)" />
      <path d="M47.5 17h.01M16.5 47h.01" stroke="var(--mark)" strokeWidth="3.6" strokeLinecap="round" />
    </svg>
    {wordmark && <span className="heading" aria-hidden="true">Suvadi</span>}
  </span>;
}

function Button({ variant = 'secondary', size, icon, busy, full, disabled, children, ...rest }) {
  return <button type="button" className="sv-btn label" data-variant={variant} data-size={size} data-full={full} aria-busy={busy || undefined} disabled={disabled || busy} {...rest}>
    {icon && <Icon name={icon} />}<span>{children}</span>
  </button>;
}
function IconButton({ icon, label, bordered, ...rest }) {
  return <button type="button" className="sv-iconbtn" data-bordered={bordered} aria-label={label} {...rest}><Icon name={icon} size={20} /></button>;
}
function Chip({ tone, icon, children }) {
  return <span className="sv-chip caption" data-tone={tone}>{icon && <Icon name={icon} size={13} />}<span>{children}</span></span>;
}
const NOTICE_ICON = { warning: 'triangle-alert', danger: 'circle-alert', success: 'check', info: 'info' };
function Notice({ tone = 'info', icon, children }) {
  return <div className="sv-notice small" data-tone={tone} role={tone === 'danger' ? 'alert' : 'status'}><Icon name={icon || NOTICE_ICON[tone]} size={18} /><div className="sv-grow sv-wrap">{children}</div></div>;
}
function Toast({ icon = 'check', children }) {
  return <div className="sv-toast small" role="status"><Icon name={icon} size={18} /><span className="sv-wrap">{children}</span></div>;
}
function EmptyState({ title, children, action }) {
  return <div className="sv-empty"><p className="sv-p label">{title}</p>{children && <p className="sv-p small sv-muted">{children}</p>}{action}</div>;
}
function Toggle({ label, hint, checked, onChange }) {
  return <button type="button" role="switch" aria-checked={!!checked} className="sv-switch-row" onClick={() => onChange && onChange(!checked)}>
    <span className="sv-grow"><span className="label" style={{ display: 'block' }}>{label}</span>{hint && <span className="small sv-muted" style={{ display: 'block' }}>{hint}</span>}</span>
    <span className="sv-switch" aria-hidden="true" />
  </button>;
}
function FilterChips({ options, value, onChange, label, mono }) {
  return <div className="sv-seg" role="group" aria-label={label}>{options.map(o =>
    <button type="button" key={o} className="sv-seg-item caption" aria-pressed={o === value} onClick={() => onChange && onChange(o)}>{mono ? o.replace('_meta/', '') : o}</button>)}</div>;
}

function AppHeader({ offline, onSettings }) {
  return <header className="sv-header"><BrandMark size={28} wordmark />{offline && <Chip icon="cloud-off">Offline</Chip>}<IconButton icon="settings" label="Settings & Vault" onClick={onSettings} /></header>;
}
function Sheet({ title, onClose, children }) {
  return <div className="sv-scrim" onClick={e => e.target === e.currentTarget && onClose && onClose()}>
    <section className="sv-sheet" role="dialog" aria-modal="true" aria-label={title}>
      <div className="sv-sheet-head"><h2 className="sv-h title">{title}</h2><IconButton icon="x" label="Close" onClick={onClose} /></div>
      <div className="sv-sheet-body">{children}</div>
    </section></div>;
}
function StartupState({ error }) {
  return <div className="sv-startup">
    <BrandMark size={56} />
    {error ? <Notice tone="danger"><b>Vault failed to initialize:</b> {error}</Notice>
      : <div role="status"><p className="sv-p heading">Opening local Vault…</p><p className="sv-p small sv-muted">Initializing OPFS and IndexedDB.</p></div>}
  </div>;
}

const mmss = s => String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(Math.floor(s % 60)).padStart(2, '0');
function AudioPlayer({ src, duration = 0, label = 'Voice memo' }) {
  const ref = useRef(null);
  const [playing, setPlaying] = useState(false), [t, setT] = useState(0), [len, setLen] = useState(duration);
  const toggle = () => { const a = ref.current; if (!a || !src) return; a.paused ? a.play() : a.pause(); };
  return <div className="sv-audio">
    <audio ref={ref} src={src} preload="metadata" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onTimeUpdate={e => setT(e.target.currentTime)}
      onLoadedMetadata={e => isFinite(e.target.duration) && setLen(e.target.duration)} />
    <button type="button" className="sv-play" aria-label={(playing ? 'Pause ' : 'Play ') + label} onClick={toggle}><Icon name={playing ? 'pause' : 'play'} /></button>
    <input type="range" className="sv-scrub" aria-label={'Position in ' + label} min="0" max={len || 1} step="0.1" value={t} style={{ '--p': (len ? t / len * 100 : 0) + '%' }}
      onChange={e => { const v = +e.target.value; setT(v); if (src && ref.current) ref.current.currentTime = v; }} />
    <span className="mono sv-muted">{mmss(t)} / {mmss(len)}</span>
  </div>;
}
function VoiceRecorder({ state = 'recording', seconds = 0, sizeKb, src, duration, error, onStop, onRemove }) {
  if (state === 'error') return <Notice tone="danger">{error}</Notice>;
  if (state === 'attached') return <div className="sv-voice"><AudioPlayer src={src} duration={duration} label="attached voice memo" /><IconButton icon="x" label={'Remove voice memo, ' + sizeKb + ' KB'} onClick={onRemove} /></div>;
  return <div className="sv-rec"><span className="sv-rec-dot" /><span className="timer" role="timer">{mmss(seconds)}</span><span className="small sv-muted sv-grow">Recording…</span><Button variant="danger" icon="square" onClick={onStop}>Stop</Button></div>;
}
function PhotoStrip({ photos, onRemove }) {
  return <ul className="sv-photos">{photos.map((p, i) => <li className="sv-photo" key={i}><img src={p.src} alt={p.alt || 'Attached photo ' + (i + 1)} />
    <button type="button" className="sv-photo-x" aria-label={'Remove photo ' + (i + 1)} onClick={() => onRemove && onRemove(i)}><span><Icon name="x" size={14} /></span></button></li>)}</ul>;
}
function InputBar({ value = '', onChange, photos = [], onRemovePhoto, voice = {}, onRecord, onCamera, onGallery, onSave, onAsk, busy, canAsk = true, menuOpen = false, error }) {
  const [menu, setMenu] = useState(menuOpen);
  const area = useRef(null);
  useEffect(() => { const a = area.current; if (a) { a.style.height = 'auto'; a.style.height = Math.min(a.scrollHeight, 200) + 'px'; } }, [value]);
  const vs = voice.state || 'idle', rec = vs === 'recording', words = value.trim() || vs === 'attached', any = words || photos.length > 0;
  const pick = f => () => { setMenu(false); f && f(); };
  return <div className="sv-bar-wrap">
    {menu && <div className="sv-menu" role="menu"><button type="button" role="menuitem" className="sv-menu-item label" onClick={pick(onCamera)}><Icon name="camera" />Camera</button><button type="button" role="menuitem" className="sv-menu-item label" onClick={pick(onGallery)}><Icon name="images" />Photos</button></div>}
    {error && <Notice tone="danger">{error}</Notice>}
    <div className="sv-bar" data-open={!!any || rec || undefined}>
      {photos.length > 0 && <PhotoStrip photos={photos} onRemove={onRemovePhoto} />}
      {vs !== 'idle' && <VoiceRecorder {...voice} />}
      {!rec && <div className="sv-bar-row">
        <textarea ref={area} rows={1} className="sv-bare body" aria-label="Note or question" placeholder="Note or question" value={value} onChange={e => onChange && onChange(e.target.value)} />
        <span className="sv-bar-tools">
          <IconButton icon="plus" label="Add a photo" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)} />
          {vs !== 'attached' && <IconButton icon="mic" label="Record voice" onClick={onRecord} />}
        </span>
        {any && <span className="sv-bar-go">{words && <Button variant="quiet" disabled={!canAsk} busy={busy === 'ask'} onClick={onAsk}>{busy === 'ask' ? 'Thinking…' : 'Ask'}</Button>}<Button variant="primary" busy={busy === 'save'} onClick={onSave}>{busy === 'save' ? 'Saving…' : 'Save'}</Button></span>}
      </div>}
    </div></div>;
}
function MediaStrip({ media = [] }) {
  const img = media.filter(m => m.type === 'image');
  return img.length ? <span className="sv-media">{img.slice(0, 4).map((m, i) => <img key={i} src={m.src} alt={m.alt || ''} />)}</span> : null;
}
const PENDING = { organizing: 'Organizing…', offline: 'Saved. Files itself when you are online.', nokey: 'Saved. Add a Gemini key to organize it.', failed: 'Saved, but not organized yet.' };
function NoteCard({ status, title, folder, summary, media = [], tags = [], date, enriched, rawSnippet, error, onOpen, onRetry }) {
  const audio = media.some(m => m.type === 'audio');
  if (status) return <div className="sv-note" data-status={status}>
    {rawSnippet && <span className="sv-quote raw-small sv-wrap">{rawSnippet}</span>}<MediaStrip media={media} />
    <span className="sv-meta small" role="status">{status === 'organizing' && <span className="sv-dot" />}<span className="sv-grow">{error || PENDING[status]}</span>{status === 'failed' && <Button onClick={onRetry}>Retry</Button>}</span></div>;
  return <button type="button" className="sv-note" onClick={onOpen}>
    <span className="heading sv-wrap">{title}</span>
    {summary && <span className="small sv-muted sv-clamp sv-wrap">{summary}</span>}
    {rawSnippet && <span className="sv-quote raw-small sv-wrap">{rawSnippet}</span>}
    <MediaStrip media={media} />
    <span className="sv-meta caption"><span className="sv-wrap">{folder}</span>{audio && <Icon name="audio-lines" size={14} title="Has a voice memo" />}{enriched && <Chip tone="success">Enriched</Chip>}{tags.slice(0, 4).map(t => <span className="sv-wrap" key={t}>#{t}</span>)}{date && <span>{date}</span>}</span>
  </button>;
}
function LeafHead({ children }) {
  return <div className="sv-leaf-head"><h3 className="sv-h caption">{children}</h3><Icon name="lock" size={14} title="Never changed" /></div>;
}
function RawNote({ children }) {
  return <section className="sv-leaf"><LeafHead>Raw Note</LeafHead><p className="sv-raw raw">{children}</p></section>;
}
function RawMedia({ media = [], onOpen }) {
  return <section className="sv-leaf"><LeafHead>Original media</LeafHead><div className="sv-stack">{media.map((m, i) =>
    m.missing ? <p key={i} className="sv-p small sv-muted">Media unavailable: <span className="mono">{m.path}</span></p>
      : m.type === 'audio' ? <AudioPlayer key={i} src={m.src} duration={m.duration} label="original voice memo" />
        : <button type="button" className="sv-raw-img" key={i} aria-label={'Open photo ' + (i + 1) + ' full screen'} onClick={() => onOpen && onOpen(i)}><img src={m.src} alt={m.alt || ''} /></button>)}</div></section>;
}
function AIUnderstanding({ summary, points = [], enriched }) {
  return <section className="sv-ai"><div className="sv-ai-head"><Icon name="sparkles" size={14} /><h3 className="sv-h caption">AI Understanding</h3>{enriched && <Chip tone="success">Enriched</Chip>}</div>
    {summary && <p className="sv-p body">{summary}</p>}{points.length > 0 && <ul className="body">{points.map((p, i) => <li key={i}>{p}</li>)}</ul>}</section>;
}
function ActionItems({ items = [], onToggle }) {
  return <section><h3 className="sv-h caption sv-muted">Action Items</h3>{items.map((it, i) =>
    <button type="button" role="checkbox" aria-checked={!!it.done} className="sv-check" key={i} onClick={() => onToggle && onToggle(i)}><span className="sv-box">{it.done && <Icon name="check" size={16} />}</span><span className="sv-check-text body sv-wrap">{it.text}</span></button>)}</section>;
}
function SearchMetadata({ path, visibleText, keywords = [], entities = [], open }) {
  return <details className="sv-details" open={open}><summary className="sv-details-s caption"><span className="sv-grow">Search Metadata</span><Icon name="chevron-down" /></summary>
    <dl className="sv-dl small"><div><dt className="caption">Vault file</dt><dd className="mono">{path}</dd></div>
      {visibleText && <div><dt className="caption">Visible text</dt><dd>{visibleText}</dd></div>}
      {keywords.length > 0 && <div><dt className="caption">Keywords</dt><dd>{keywords.join(', ')}</dd></div>}
      {entities.length > 0 && <div><dt className="caption">Entities</dt><dd>{entities.join(', ')}</dd></div>}</dl></details>;
}
function ArchiveAction({ onArchive, confirming = false }) {
  const [ask, setAsk] = useState(confirming);
  return ask ? <div className="sv-stack"><p className="sv-p small sv-muted">Moves this note to Archive/ and hides it from default search.</p><div className="sv-two"><Button onClick={() => setAsk(false)}>Cancel</Button><Button variant="danger" onClick={onArchive}>Confirm Archive</Button></div></div>
    : <Button variant="danger-outline" icon="archive" full onClick={() => setAsk(true)}>Archive Note</Button>;
}
function Lightbox({ src, alt = '', path, onClose }) {
  return <div className="sv-lightbox" role="dialog" aria-modal="true" aria-label="Photo"><div className="sv-lightbox-bar"><span className="mono sv-grow sv-wrap">{path}</span><IconButton icon="x" label="Close photo" onClick={onClose} /></div>
    <div className="sv-lightbox-stage" onClick={e => e.target === e.currentTarget && onClose && onClose()}><img src={src} alt={alt} /></div></div>;
}
function AnswerCard({ question, found = true, reinspected, enriched, fallback, sources = [], onOpenSource, onSaveInstead, children }) {
  return <section className="sv-answer" aria-live="polite">
    {question && <p className="sv-p small sv-muted sv-wrap">{question}</p>}
    {!found && <h2 className="sv-h heading">Not Found in Vault</h2>}
    <div className="answer sv-wrap" style={{ whiteSpace: 'pre-line' }}>{children}</div>
    {(reinspected || enriched || fallback) && <div className="sv-row">{reinspected && <Chip tone="accent">Re-inspected media</Chip>}{enriched && <Chip tone="success">Enriched</Chip>}{fallback && <Chip tone="warning">429 fallback</Chip>}</div>}
    {sources.length > 0 && <div className="sv-stack"><h3 className="sv-h caption sv-muted">Sources ({sources.length})</h3>{sources.map((s, i) => <NoteCard key={i} {...s} onOpen={() => onOpenSource && onOpenSource(i)} />)}</div>}
    {onSaveInstead && <div><Button onClick={onSaveInstead}>Save this instead</Button></div>}
  </section>;
}
function ActionPlan({ summary, reasons = [], warnings = [], operations = [], fallback, applying, onCancel, onApply }) {
  return <section className="sv-card sv-plan" aria-label="Action Plan Preview">
    <div className="sv-stack" style={{ gap: 4 }}><h2 className="sv-h caption sv-muted">Action Plan Preview</h2><p className="sv-p heading sv-wrap">{summary}</p><p className="sv-p small sv-muted sv-wrap">{reasons.join('. ')}{reasons.length ? '.' : ''}</p></div>
    <ul className="sv-ops" aria-label="Planned operations">{operations.map((o, i) => <li className="sv-op mono" key={i}><span className="sv-muted">{o.op}</span><span className="sv-wrap">{o.path || o.rule}{o.to && <span className="sv-op-to">→ {o.to}</span>}</span></li>)}</ul>
    <Notice tone="warning"><b>No undo/rollback in v1 — review carefully before applying.</b>{warnings.map(w => <p className="sv-p" key={w}>{w}</p>)}</Notice>
    {fallback && <div><Chip tone="warning">429 fallback</Chip></div>}
    <div className="sv-two"><Button onClick={onCancel} disabled={applying}>Cancel</Button><Button variant="primary" busy={applying} onClick={onApply}>{applying ? 'Applying…' : 'Apply Plan'}</Button></div>
  </section>;
}
function ActivityLog({ lines = [] }) {
  return <section className="sv-stack"><div className="sv-row sv-between"><h3 className="sv-h heading">Recent Activity</h3><span className="mono sv-muted">_meta/LOG.md</span></div>
    {lines.length ? <pre className="sv-mono-area mono" tabIndex={0}>{lines.slice(0, 6).join('\n')}</pre> : <p className="sv-p small sv-muted">No organizing activity logged yet.</p>}</section>;
}
function ApiKeyCard({ value = '', onChange, status, message, onSave, onTest }) {
  const [show, setShow] = useState(false);
  return <section className="sv-stack"><div className="sv-stack"><label className="label" htmlFor="sv-key">Gemini API Key (Stored On-Device)</label>
    <div className="sv-row" style={{ flexWrap: 'nowrap' }}><input id="sv-key" className="sv-field body sv-grow" type={show ? 'text' : 'password'} placeholder="AIza…" autoComplete="off" spellCheck={false} value={value} onChange={e => onChange && onChange(e.target.value)} />
      <Button size="sm" variant="quiet" aria-pressed={show} onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</Button></div></div>
    <div className="sv-two"><Button variant="primary" onClick={onSave}>Save Key</Button><Button busy={status === 'testing'} onClick={onTest}>{status === 'testing' ? 'Testing…' : 'Test Connection'}</Button></div>
    {(status === 'ok' || status === 'error') && <Notice tone={status === 'ok' ? 'success' : 'danger'}>{message}</Notice>}
  </section>;
}
function StorageCard({ persistent = true, used, quota, percent = 0, exporting, onExport }) {
  const high = percent >= 80;
  return <section className="sv-stack"><div className="sv-row sv-between"><h3 className="sv-h heading">Storage &amp; Backup</h3><Chip tone={persistent ? 'success' : 'warning'}>{persistent ? 'Persistent' : 'Best-effort'}</Chip></div>
    <div className="sv-stack"><p className="sv-p mono">{used} used of {quota} ({percent}%)</p><div className="sv-meter" data-high={high} role="meter" aria-label="Storage used" aria-valuemin="0" aria-valuemax="100" aria-valuenow={percent}><span style={{ width: percent + '%' }} /></div>
      {high && <Notice tone="warning">Storage is almost full. Export a backup .zip and archive older items.</Notice>}</div>
    <Button full icon="download" busy={!!exporting} onClick={onExport}>{exporting ? 'Packing ' + exporting + ' files…' : 'Export Obsidian Vault (.zip)'}</Button></section>;
}
const META = ['_meta/RULES.md', '_meta/INDEX.md', '_meta/LOG.md'];
function MetaFiles({ files = {}, active = META[0], onActive, onChangeRules, onSaveRules }) {
  const text = files[active] || '';
  return <section className="sv-stack"><h3 className="sv-h heading">Vault files</h3><FilterChips label="Vault files" mono options={META} value={active} onChange={onActive} />
    {active === META[0] ? <><textarea className="sv-field mono" rows={6} aria-label="RULES.md" value={text} onChange={e => onChangeRules && onChangeRules(e.target.value)} /><Button full onClick={onSaveRules}>Save RULES.md</Button></>
      : <pre className="sv-mono-area mono" tabIndex={0}>{text || '(empty)'}</pre>}</section>;
}

export { BrandMark, Icon, Button, IconButton, Chip, FilterChips, Toggle, Notice, Toast, EmptyState, AppHeader, InputBar, VoiceRecorder, PhotoStrip, Sheet, StartupState, NoteCard, AnswerCard, ActionPlan, MediaStrip, RawNote, RawMedia, AudioPlayer, AIUnderstanding, ActionItems, SearchMetadata, ArchiveAction, Lightbox, ApiKeyCard, StorageCard, MetaFiles, ActivityLog };
