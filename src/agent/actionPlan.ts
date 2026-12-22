import { appendLogEntry } from '../vault/bootstrap';
import { isCompanionNotePath } from '../vault/noteFormat';
import { getTopLevelFolder, normalizeVaultPath } from '../vault/path';
import type { SearchIndex } from '../vault/searchIndex';
import { createVaultToolkit, type VaultToolkit } from '../vault/tools';
import { VAULT_DIRS, VAULT_META_FILES, type VirtualFS } from '../vault/types';
import type { ToolInterceptor } from './harness';
import { rebuildVaultIndexMd } from './organize';

export type PlannedOperation =
  | { kind: 'write_note'; path: string; content: string; allowMergeAppend?: boolean; existed: boolean }
  | { kind: 'move_file'; src: string; dest: string }
  | { kind: 'archive_file'; path: string }
  | { kind: 'update_rules'; ruleText: string };

export interface ActionPlanPreview {
  id: string;
  summary: string;
  commandText: string;
  requiresConfirmation: boolean;
  confirmationReasons: string[];
  operations: PlannedOperation[];
  affectedFiles: string[];
  newTopLevelFolders: string[];
  warnings: string[];
  createdAt: string;
}

export interface ActionPlanExecutionResult {
  planId: string;
  appliedCount: number;
  failed: Array<{ op: PlannedOperation; error: string }>;
  filesArchived: Array<{ src: string; dest: string }>;
  filesMoved: Array<{ src: string; dest: string }>;
  filesWritten: string[];
  rulesUpdated: boolean;
}

const RESERVED_TOP_LEVEL_DIRS = new Set<string>([
  VAULT_DIRS.INBOX,
  VAULT_DIRS.META,
  VAULT_DIRS.DAILY,
  VAULT_DIRS.ARCHIVE,
  VAULT_DIRS.ASSETS,
]);

function makePlanId(): string {
  return `plan_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Intercepts mutating tool calls during Command Mode so NO Vault write occurs
 * until confirmation rules are evaluated (and user clicks Apply when required).
 */
export interface DryRunPlanner {
  interceptor: ToolInterceptor;
  buildPreview(params: { commandText: string; summary: string; forceConfirm?: boolean }): ActionPlanPreview;
  getOperationCount(): number;
}

export async function createDryRunPlanner(fs: VirtualFS): Promise<DryRunPlanner> {
  const existingTopDirs = new Set(
    (await fs.list(''))
      .filter((e) => e.kind === 'directory')
      .map((e) => e.name),
  );

  const operations: PlannedOperation[] = [];
  const affectedFiles = new Set<string>();
  const newTopLevelFolders = new Set<string>();
  const renamedTopDirs = new Set<string>();
  let hasMerge = false;
  let hasArchive = false;

  const trackTopDirForPath = (path: string) => {
    const top = getTopLevelFolder(path);
    if (top && !RESERVED_TOP_LEVEL_DIRS.has(top) && !existingTopDirs.has(top)) {
      newTopLevelFolders.add(top);
    }
  };

  const interceptor: ToolInterceptor = async (name, args) => {
    if (name === 'write_note') {
      const path = typeof args.path === 'string' ? normalizeVaultPath(args.path) : '';
      const content = typeof args.content === 'string' ? args.content : '';
      const allowMergeAppend = args.allowMergeAppend === true;
      if (!path || !content) {
        return {
          handled: true,
          response: { ok: false, error: 'write_note requires non-empty path and content.' },
        };
      }
      const existed = await fs.exists(path);
      operations.push({ kind: 'write_note', path, content, allowMergeAppend, existed });
      affectedFiles.add(path);
      if (allowMergeAppend) hasMerge = true;
      trackTopDirForPath(path);
      return {
        handled: true,
        response: { ok: true, dryRun: true, planned: 'write_note', path, existed },
      };
    }

    if (name === 'move_file') {
      const src = typeof args.src === 'string' ? normalizeVaultPath(args.src) : '';
      const dest = typeof args.dest === 'string' ? normalizeVaultPath(args.dest) : '';
      if (!src || !dest) {
        return {
          handled: true,
          response: { ok: false, error: 'move_file requires non-empty src and dest.' },
        };
      }
      const srcExists = await fs.exists(src);
      if (!srcExists) {
        return {
          handled: true,
          response: { ok: false, error: `Source file not found: ${src}` },
        };
      }
      operations.push({ kind: 'move_file', src, dest });
      // Count 1 logical file per move (src) so moving 3 files stays within direct-apply threshold
      affectedFiles.add(src);

      const srcTop = getTopLevelFolder(src);
      const destTop = getTopLevelFolder(dest);
      if (destTop && !RESERVED_TOP_LEVEL_DIRS.has(destTop) && !existingTopDirs.has(destTop)) {
        newTopLevelFolders.add(destTop);
        if (srcTop && !RESERVED_TOP_LEVEL_DIRS.has(srcTop) && srcTop !== destTop) {
          renamedTopDirs.add(`${srcTop}/ → ${destTop}/`);
        }
      }
      return {
        handled: true,
        response: { ok: true, dryRun: true, planned: 'move_file', src, dest },
      };
    }

    if (name === 'archive_file') {
      const path = typeof args.path === 'string' ? normalizeVaultPath(args.path) : '';
      if (!path) {
        return {
          handled: true,
          response: { ok: false, error: 'archive_file requires non-empty path.' },
        };
      }
      const exists = await fs.exists(path);
      if (!exists) {
        return {
          handled: true,
          response: { ok: false, error: `File not found to archive: ${path}` },
        };
      }
      operations.push({ kind: 'archive_file', path });
      affectedFiles.add(path);
      hasArchive = true;
      return {
        handled: true,
        response: { ok: true, dryRun: true, planned: 'archive_file', path },
      };
    }

    if (name === 'update_rules') {
      const ruleText = typeof args.rule_text === 'string' ? args.rule_text.trim() : '';
      if (!ruleText) {
        return {
          handled: true,
          response: { ok: false, error: 'update_rules requires non-empty rule_text.' },
        };
      }
      operations.push({ kind: 'update_rules', ruleText });
      affectedFiles.add(VAULT_META_FILES.RULES);
      return {
        handled: true,
        response: { ok: true, dryRun: true, planned: 'update_rules', path: VAULT_META_FILES.RULES },
      };
    }

    // Read-only tools (`list_files`, `read_file`, `search_text`) run live during planning
    return { handled: false };
  };

  function buildPreview(params: {
    commandText: string;
    summary: string;
    forceConfirm?: boolean;
  }): ActionPlanPreview {
    const reasons: string[] = [];
    const warnings: string[] = [];

    if (affectedFiles.size > 3) {
      reasons.push(`Touches ${affectedFiles.size} files (> 3 threshold)`);
    }
    if (hasMerge) {
      reasons.push('Merges notes');
      warnings.push('Merged notes preserve original ## Raw Note text and raw_media links.');
    }
    if (hasArchive) {
      reasons.push('Archives item(s)');
      warnings.push('Archived files move to Archive/ and are hidden from default search.');
    }
    if (newTopLevelFolders.size > 0) {
      const folders = [...newTopLevelFolders].sort();
      reasons.push(`Creates new top-level folder(s): ${folders.map((f) => `${f}/`).join(', ')}`);
    }
    if (renamedTopDirs.size > 0) {
      reasons.push(`Reorganizes top-level folder(s): ${[...renamedTopDirs].join(', ')}`);
    }
    if (params.forceConfirm && reasons.length === 0 && operations.length > 0) {
      reasons.push('Tidy Folders consolidation preview');
    }

    const requiresConfirmation = reasons.length > 0;
    if (requiresConfirmation) {
      warnings.push('No undo/rollback in v1 — review carefully before applying.');
    }

    return {
      id: makePlanId(),
      summary: params.summary.trim() || `${operations.length} planned operation(s)`,
      commandText: params.commandText,
      requiresConfirmation,
      confirmationReasons: reasons,
      operations: [...operations],
      affectedFiles: [...affectedFiles],
      newTopLevelFolders: [...newTopLevelFolders].sort(),
      warnings,
      createdAt: new Date().toISOString(),
    };
  }

  return {
    interceptor,
    buildPreview,
    getOperationCount: () => operations.length,
  };
}

/**
 * Executes a planned ActionPlanPreview against the live Vault.
 * Re-validates Raw Capture invariants via VaultToolkit on every write.
 */
export async function executeActionPlan(
  fs: VirtualFS,
  plan: ActionPlanPreview,
  options: { searchIndex?: SearchIndex; toolkit?: VaultToolkit } = {},
): Promise<ActionPlanExecutionResult> {
  const toolkit = options.toolkit ?? createVaultToolkit(fs, options.searchIndex);

  const result: ActionPlanExecutionResult = {
    planId: plan.id,
    appliedCount: 0,
    failed: [],
    filesArchived: [],
    filesMoved: [],
    filesWritten: [],
    rulesUpdated: false,
  };

  for (const op of plan.operations) {
    try {
      switch (op.kind) {
        case 'write_note': {
          await toolkit.write_note(op.path, op.content, { allowMergeAppend: op.allowMergeAppend });
          result.filesWritten.push(op.path);
          result.appliedCount += 1;
          break;
        }
        case 'move_file': {
          const moved = await toolkit.move_file(op.src, op.dest);
          result.filesMoved.push(moved);
          result.appliedCount += 1;
          break;
        }
        case 'archive_file': {
          const archived = await toolkit.archive_file(op.path);
          result.filesArchived.push(archived);
          result.appliedCount += 1;
          break;
        }
        case 'update_rules': {
          const updated = await toolkit.update_rules(op.ruleText);
          if (updated.appended) result.rulesUpdated = true;
          result.appliedCount += 1;
          break;
        }
      }
    } catch (err) {
      result.failed.push({
        op,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Rebuild _meta/INDEX.md when notes or folders may have changed
  const touchedStructure =
    result.filesMoved.length > 0 ||
    result.filesArchived.length > 0 ||
    result.filesWritten.some((p) => isCompanionNotePath(p));

  if (touchedStructure) {
    await rebuildVaultIndexMd(fs);
  }

  const failNote = result.failed.length > 0 ? ` (${result.failed.length} failed)` : '';
  const folderNote =
    plan.newTopLevelFolders.length > 0
      ? ` | New top-level folder(s): ${plan.newTopLevelFolders.join(', ')}`
      : '';
  await appendLogEntry(
    fs,
    `command applied (${result.appliedCount} ops${failNote}): ${plan.summary}${folderNote}`,
  );

  return result;
}
