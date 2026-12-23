import * as React from 'react';
type Tone = 'accent' | 'success' | 'warning' | 'danger';
export type IconName = 'plus'|'sparkles'|'settings'|'camera'|'images'|'mic'|'square'|'play'|'pause'|'audio-lines'|'x'|'check'|'lock'|'folder'|'archive'|'download'|'share'|'refresh-cw'|'eye'|'chevron-down'|'cloud-off'|'triangle-alert'|'circle-alert'|'info';
export interface Photo { src: string; alt?: string }
export type Media = { type: 'image'; src: string; alt?: string } | { type: 'audio'; src?: string; duration?: number } | { missing: true; path: string };
export interface BrandMarkProps { size?: number; wordmark?: boolean }
export interface IconProps { name: IconName; size?: number; title?: string }
export interface AppHeaderProps { offline?: boolean; onSettings?: () => void }
export interface SheetProps { title: string; onClose?: () => void; children?: React.ReactNode }
export interface StartupStateProps { error?: string }
export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> { variant?: 'primary' | 'secondary' | 'quiet' | 'danger-outline' | 'danger'; icon?: IconName; busy?: boolean; full?: boolean }
export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> { icon: IconName; label: string; bordered?: boolean }
export interface ChipProps { tone?: Tone; icon?: IconName; children?: React.ReactNode }
export interface FilterChipsProps { options: string[]; value: string; onChange?: (value: string) => void; label: string; mono?: boolean }
export interface ToggleProps { label: string; hint?: string; checked?: boolean; onChange?: (checked: boolean) => void }
export interface NoticeProps { tone?: 'info' | 'success' | 'warning' | 'danger'; icon?: IconName; children?: React.ReactNode }
export interface ToastProps { icon?: IconName; children?: React.ReactNode }
export interface EmptyStateProps { title: string; children?: React.ReactNode; action?: React.ReactNode }
export interface VoiceRecorderProps { state?: 'idle' | 'recording' | 'attached' | 'error'; seconds?: number; sizeKb?: number; src?: string; duration?: number; error?: string; onStop?: () => void; onRemove?: () => void }
export interface InputBarProps { value?: string; onChange?: (value: string) => void; photos?: Photo[]; onRemovePhoto?: (index: number) => void; voice?: VoiceRecorderProps; onRecord?: () => void; onCamera?: () => void; onGallery?: () => void; onSave?: () => void; onAsk?: () => void; busy?: 'save' | 'ask'; canAsk?: boolean; menuOpen?: boolean; error?: string }
export interface PhotoStripProps { photos: Photo[]; onRemove?: (index: number) => void }
export interface NoteCardProps { title?: string; folder?: string; summary?: string; media?: Media[]; tags?: string[]; date?: string; enriched?: boolean; rawSnippet?: string; status?: 'organizing' | 'offline' | 'nokey' | 'failed'; error?: string; onOpen?: () => void; onRetry?: () => void }
export interface RawNoteProps { children?: React.ReactNode }
export interface RawMediaProps { media: Media[]; onOpen?: (index: number) => void }
export interface AudioPlayerProps { src?: string; duration?: number; label?: string }
export interface AIUnderstandingProps { summary?: string; points?: string[]; enriched?: boolean }
export interface ActionItemsProps { items: { text: string; done?: boolean }[]; onToggle?: (index: number) => void }
export interface SearchMetadataProps { path: string; visibleText?: string; keywords?: string[]; entities?: string[]; open?: boolean }
export interface ArchiveActionProps { onArchive?: () => void; confirming?: boolean }
export interface LightboxProps { src: string; alt?: string; path?: string; onClose?: () => void }
export interface AnswerCardProps { question?: string; onSaveInstead?: () => void; found?: boolean; reinspected?: boolean; enriched?: boolean; fallback?: boolean; sources?: NoteCardProps[]; onOpenSource?: (index: number) => void; children?: React.ReactNode }
export interface Operation { op: 'create' | 'update' | 'merge' | 'move' | 'archive' | 'rule'; path?: string; to?: string; rule?: string }
export interface ActionPlanProps { summary: string; reasons?: string[]; warnings?: string[]; operations: Operation[]; fallback?: boolean; applying?: boolean; onCancel?: () => void; onApply?: () => void }
export interface ActivityLogProps { lines?: string[] }
export interface ApiKeyCardProps { value?: string; onChange?: (value: string) => void; status?: 'testing' | 'ok' | 'error'; message?: string; onSave?: () => void; onTest?: () => void }
export interface StorageCardProps { persistent?: boolean; used: string; quota: string; percent?: number; exporting?: string; onExport?: () => void }
export interface MetaFilesProps { files?: Record<string, string>; active?: string; onActive?: (path: string) => void; onChangeRules?: (text: string) => void; onSaveRules?: () => void }
export function BrandMark(props: BrandMarkProps): React.JSX.Element;
export function Icon(props: IconProps): React.JSX.Element;
export function AppHeader(props: AppHeaderProps): React.JSX.Element;
export function Sheet(props: SheetProps): React.JSX.Element;
export function StartupState(props: StartupStateProps): React.JSX.Element;
export function Button(props: ButtonProps): React.JSX.Element;
export function IconButton(props: IconButtonProps): React.JSX.Element;
export function Chip(props: ChipProps): React.JSX.Element;
export function FilterChips(props: FilterChipsProps): React.JSX.Element;
export function Toggle(props: ToggleProps): React.JSX.Element;
export function Notice(props: NoticeProps): React.JSX.Element;
export function Toast(props: ToastProps): React.JSX.Element;
export function EmptyState(props: EmptyStateProps): React.JSX.Element;
export function VoiceRecorder(props: VoiceRecorderProps): React.JSX.Element;
export function InputBar(props: InputBarProps): React.JSX.Element;
export function PhotoStrip(props: PhotoStripProps): React.JSX.Element;
export function NoteCard(props: NoteCardProps): React.JSX.Element;
export function RawNote(props: RawNoteProps): React.JSX.Element;
export function RawMedia(props: RawMediaProps): React.JSX.Element;
export function AudioPlayer(props: AudioPlayerProps): React.JSX.Element;
export function AIUnderstanding(props: AIUnderstandingProps): React.JSX.Element;
export function ActionItems(props: ActionItemsProps): React.JSX.Element;
export function SearchMetadata(props: SearchMetadataProps): React.JSX.Element;
export function ArchiveAction(props: ArchiveActionProps): React.JSX.Element;
export function Lightbox(props: LightboxProps): React.JSX.Element;
export function AnswerCard(props: AnswerCardProps): React.JSX.Element;
export function ActionPlan(props: ActionPlanProps): React.JSX.Element;
export function ActivityLog(props: ActivityLogProps): React.JSX.Element;
export function ApiKeyCard(props: ApiKeyCardProps): React.JSX.Element;
export function StorageCard(props: StorageCardProps): React.JSX.Element;
export function MetaFiles(props: MetaFilesProps): React.JSX.Element;
