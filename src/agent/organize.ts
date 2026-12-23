import { appendLogEntry, DEFAULT_INDEX_MD, DEFAULT_RULES_MD } from '../vault/bootstrap';
import { appendToDailyRollup } from '../vault/dailyRollup';
import { isCompanionNotePath, parseCompanionNote } from '../vault/noteFormat';
import { formatDateYYYYMMDD, isInsideDir } from '../vault/path';
import type { SearchIndex } from '../vault/searchIndex';
import { createVaultToolkit, type VaultToolkit } from '../vault/tools';
import { VAULT_DIRS, VAULT_META_FILES, type CaptureBundleRecord, type NoteType, type VirtualFS } from '../vault/types';
import { runAgentHarness, wrapUntrustedContent } from './harness';
import type { MediaTransport } from './mediaTransport';
import { ORGANIZE_SYSTEM_PROMPT } from './prompts/organize';
import { DEFAULT_MODEL, type HarnessTrace, type ModelClient } from './types';

interface ProcessedBundleSummary {
  bundleId: string;
  notePath: string;
  title: string;
  date?: string;
  type?: NoteType;
  tags?: string[];
  newTopLevelFolder?: string | null;
}

interface OrganizeModelSummary {
  processed?: ProcessedBundleSummary[];
  failed?: Array<{ bundleId: string; error: string }>;
}

export interface OrganizeRunResult {
  processedCount: number;
  failedCount: number;
  notesCreated: string[];
  newTopLevelFolders: string[];
  trace: HarnessTrace | null;
  error?: string;
}

export interface OrganizeOptions {
  fs: VirtualFS;
  searchIndex?: SearchIndex;
  toolkit?: VaultToolkit;
  modelClient: ModelClient;
  mediaTransport: MediaTransport;
  model?: string;
  maxTurns?: number;
  bundleId?: string;
  onToolCall?: (name: string, args: Record<string, unknown>, turn: number) => void;
}

function parseOrganizeSummary(finalText: string): OrganizeModelSummary | null {
  const fenced = finalText.match(/```json\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? finalText.trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1)) as OrganizeModelSummary;
  } catch {
    return null;
  }
}

/**
 * Rebuilds `_meta/INDEX.md` from actual Vault files so folder reuse stays accurate.
 */
export async function rebuildVaultIndexMd(fs: VirtualFS): Promise<string> {
  const rootEntries = await fs.list('');
  const folderNames = rootEntries
    .filter((e) => e.kind === 'directory' && !e.name.startsWith('_') && e.name !== VAULT_DIRS.DAILY && e.name !== VAULT_DIRS.ARCHIVE && e.name !== VAULT_DIRS.ASSETS)
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b));

  const files = await fs.listAllFiles();
  const tagCounts = new Map<string, number>();
  const recent: Array<{ path: string; title: string; date: string; folder: string }> = [];

  for (const file of files) {
    if (file.isBinary || !isCompanionNotePath(file.path) || isInsideDir(file.path, VAULT_DIRS.ARCHIVE)) {
      continue;
    }
    const md = await fs.readText(file.path);
    const parsed = parseCompanionNote(md);
    for (const tag of parsed.frontmatter.tags) {
      const clean = tag.toLowerCase();
      tagCounts.set(clean, (tagCounts.get(clean) ?? 0) + 1);
    }
    recent.push({
      path: file.path.replace(/\.md$/i, ''),
      title: parsed.frontmatter.title || file.name.replace(/\.md$/i, ''),
      date: parsed.frontmatter.date || '',
      folder: parsed.frontmatter.folder || '',
    });
  }

  recent.sort((a, b) => b.date.localeCompare(a.date));
  const topTags = [...tagCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 25)
    .map(([tag, count]) => `#${tag} (${count})`);

  const foldersSection = folderNames.length
    ? folderNames.map((f) => `- \`${f}/\``).join('\n')
    : '_(none yet)_';
  const tagsSection = topTags.length ? topTags.join(', ') : '_(none yet)_';
  const recentSection = recent.length
    ? recent
        .slice(0, 20)
        .map((r) => `- ${r.date ? `${r.date} — ` : ''}[[${r.path}|${r.title}]] _(${r.folder || 'root'})_`)
        .join('\n')
    : '_(none yet)_';

  const indexMd = `# Vault Index

Auto-maintained lightweight map of folders, common tags, and recent notes.

## Folders
${foldersSection}

## Common Tags
${tagsSection}

## Recent Notes
${recentSection}
`;
  await fs.writeText(VAULT_META_FILES.INDEX, indexMd);
  return indexMd;
}

/**
 * Organizes all pending Capture Bundles (`in_inbox`) in one batched multimodal agent run.
 * Keeps failed bundles intact inside `_inbox/` with status `failed`.
 */
export async function runOrganizeMode(options: OrganizeOptions): Promise<OrganizeRunResult> {
  const { fs, searchIndex, modelClient, mediaTransport } = options;
  const toolkit = options.toolkit ?? createVaultToolkit(fs, searchIndex);

  const allPending = await fs.listBundles('in_inbox');
  const pendingBundles = options.bundleId
    ? allPending.filter((b) => b.id === options.bundleId)
    : allPending;
  if (pendingBundles.length === 0) {
    return {
      processedCount: 0,
      failedCount: 0,
      notesCreated: [],
      newTopLevelFolders: [],
      trace: null,
    };
  }

  // Mark pending bundles as organizing
  const nowIso = new Date().toISOString();
  for (const b of pendingBundles) {
    await fs.putBundle({ ...b, status: 'organizing', updatedAt: nowIso, error: undefined });
  }

  const rulesMd = (await fs.exists(VAULT_META_FILES.RULES))
    ? await fs.readText(VAULT_META_FILES.RULES)
    : DEFAULT_RULES_MD;
  const indexMd = (await fs.exists(VAULT_META_FILES.INDEX))
    ? await fs.readText(VAULT_META_FILES.INDEX)
    : DEFAULT_INDEX_MD;

  const today = formatDateYYYYMMDD();
  const bundleListDescription = pendingBundles
    .map(
      (b) =>
        `- Bundle ID: \`${b.id}\` | Folder: \`${b.inboxPath}\` | Captured: ${b.createdAt} | Files: ${b.files.map((f) => `\`${f}\``).join(', ')}`,
    )
    .join('\n');

  const promptText = [
    `Today's date: ${today}`,
    '',
    '## Current _meta/RULES.md',
    rulesMd,
    '',
    '## Current _meta/INDEX.md',
    indexMd,
    '',
    `## Pending Capture Bundles to Organize (${pendingBundles.length})`,
    bundleListDescription,
    '',
    'Please read every file in each bundle with `read_file`, move raw media untouched to `assets/YYYY-MM/`, write one Companion Note per bundle preserving `## Raw Note` verbatim, and end with the JSON summary block.',
  ].join('\n');

  try {
    const result = await runAgentHarness(modelClient, {
      mode: 'organize',
      model: options.model ?? DEFAULT_MODEL,
      systemInstruction: ORGANIZE_SYSTEM_PROMPT,
      initialParts: [{ text: wrapUntrustedContent('organize_context', promptText) }],
      maxTurns: options.maxTurns ?? Math.max(12, pendingBundles.length * 6),
      fs,
      toolkit,
      mediaTransport,
      onToolCall: options.onToolCall,
    });

    const summary = parseOrganizeSummary(result.trace.errors.length > 0 && !result.finalText ? '' : result.finalText);
    const processedMap = new Map<string, ProcessedBundleSummary>();
    for (const p of summary?.processed ?? []) {
      processedMap.set(p.bundleId, p);
    }
    const failedMap = new Map<string, string>();
    for (const f of summary?.failed ?? []) {
      failedMap.set(f.bundleId, f.error);
    }

    let processedCount = 0;
    let failedCount = 0;
    const notesCreated: string[] = [];

    for (const bundle of pendingBundles) {
      const proc = processedMap.get(bundle.id);
      if (proc && proc.notePath && (await fs.exists(proc.notePath))) {
        const noteDate = proc.date && /^\d{4}-\d{2}-\d{2}$/.test(proc.date)
          ? proc.date
          : bundle.createdAt.slice(0, 10);
        const noteType: NoteType = proc.type ?? 'note';

        await appendToDailyRollup(fs, noteDate, proc.notePath, proc.title || proc.notePath, noteType);
        await fs.deleteEntry(bundle.inboxPath);
        await fs.putBundle({
          ...bundle,
          status: 'filed',
          updatedAt: new Date().toISOString(),
          resultNotePath: proc.notePath,
        });
        processedCount += 1;
        notesCreated.push(proc.notePath);
      } else {
        const reason =
          failedMap.get(bundle.id) ??
          (result.trace.errors.length > 0 ? result.trace.errors.join('; ') : 'Bundle was not finalized into a Companion Note.');
        await markBundleFailed(fs, bundle, reason);
        failedCount += 1;
      }
    }

    await rebuildVaultIndexMd(fs);

    const newFoldersNote =
      result.trace.newTopLevelFolders.length > 0
        ? ` | New top-level folder(s): ${result.trace.newTopLevelFolders.join(', ')}`
        : '';
    await appendLogEntry(
      fs,
      `organize (${result.trace.modelUsed}${result.trace.fallbackUsed ? ', fallback' : ''}): ${processedCount} filed, ${failedCount} failed${newFoldersNote}`,
    );

    return {
      processedCount,
      failedCount,
      notesCreated,
      newTopLevelFolders: result.trace.newTopLevelFolders,
      trace: result.trace,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    for (const bundle of pendingBundles) {
      await markBundleFailed(fs, bundle, message);
    }
    await appendLogEntry(fs, `organize FAILED: ${message}`);
    return {
      processedCount: 0,
      failedCount: pendingBundles.length,
      notesCreated: [],
      newTopLevelFolders: [],
      trace: null,
      error: message,
    };
  }
}

async function markBundleFailed(fs: VirtualFS, bundle: CaptureBundleRecord, error: string): Promise<void> {
  await fs.putBundle({
    ...bundle,
    status: 'failed',
    updatedAt: new Date().toISOString(),
    error,
  });
}
