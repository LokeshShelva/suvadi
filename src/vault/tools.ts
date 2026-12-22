import { formatDateYYYYMMDD, getExtension, isInsideDir, normalizeVaultPath } from './path';
import { assertRawInvariant, isCompanionNotePath, parseCompanionNote } from './noteFormat';
import { VAULT_DIRS, VAULT_META_FILES, type ReadResult, type SearchMatch, type SearchOptions, type VaultEntry, type VirtualFS } from './types';
import type { SearchIndex } from './searchIndex';

export interface WriteNoteOptions {
  allowMergeAppend?: boolean;
}

export interface SearchTextOptions extends SearchOptions {
  regex?: boolean;
}

export interface VaultToolkit {
  list_files(path?: string): Promise<VaultEntry[]>;
  read_file(path: string): Promise<ReadResult>;
  write_note(path: string, content: string, options?: WriteNoteOptions): Promise<{ path: string; created: boolean }>;
  move_file(src: string, dest: string, options?: { overwrite?: boolean }): Promise<{ src: string; dest: string }>;
  search_text(query: string, options?: SearchTextOptions): Promise<SearchMatch[]>;
  archive_file(path: string): Promise<{ src: string; dest: string }>;
  update_rules(ruleText: string): Promise<{ appended: boolean; path: string }>;
}

/**
 * Creates the 7 sandboxed Virtual-FS Tools exposed to the Agent Harness.
 * Enforces path sandboxing, Raw Capture invariants, and archive-only soft deletion.
 */
export function createVaultToolkit(fs: VirtualFS, searchIndex?: SearchIndex): VaultToolkit {
  async function list_files(path = ''): Promise<VaultEntry[]> {
    const norm = normalizeVaultPath(path, { allowRoot: true });
    return fs.list(norm);
  }

  async function read_file(path: string): Promise<ReadResult> {
    const norm = normalizeVaultPath(path);
    return fs.readFile(norm);
  }

  async function write_note(
    path: string,
    content: string,
    options: WriteNoteOptions = {},
  ): Promise<{ path: string; created: boolean }> {
    const norm = normalizeVaultPath(path);
    const exists = await fs.exists(norm);

    if (exists && isCompanionNotePath(norm)) {
      const existingContent = await fs.readText(norm);
      assertRawInvariant(existingContent, content, options);
    }

    await fs.writeText(norm, content);
    if (searchIndex && isCompanionNotePath(norm)) {
      await searchIndex.indexNote(norm, content);
    }
    return { path: norm, created: !exists };
  }

  async function move_file(
    src: string,
    dest: string,
    options: { overwrite?: boolean } = {},
  ): Promise<{ src: string; dest: string }> {
    const normSrc = normalizeVaultPath(src);
    const normDest = normalizeVaultPath(dest);
    await fs.move(normSrc, normDest, options);

    if (searchIndex) {
      if (isCompanionNotePath(normDest)) {
        const text = await fs.readText(normDest);
        await searchIndex.movePath(normSrc, normDest, text);
      } else {
        await searchIndex.removePath(normSrc);
      }
    }
    return { src: normSrc, dest: normDest };
  }

  async function search_text(query: string, options: SearchTextOptions = {}): Promise<SearchMatch[]> {
    // Fast path via SearchIndex when not using regex mode
    if (searchIndex && !options.regex) {
      await searchIndex.hydrate();
      return searchIndex.search(query, options);
    }

    // Fallback linear scan (supports regex mode or no-index unit tests)
    const files = await fs.listAllFiles();
    const limit = options.limit ?? 30;
    const tagFilter = options.tag?.toLowerCase().replace(/^#/, '');
    const folderFilter = options.folder?.toLowerCase();

    let regex: RegExp | null = null;
    if (options.regex && query.trim()) {
      regex = new RegExp(query, 'iu');
    }
    const qLower = query.normalize('NFC').toLowerCase().trim();
    const results: SearchMatch[] = [];

    for (const file of files) {
      if (file.isBinary || !isCompanionNotePath(file.path)) continue;
      if (isInsideDir(file.path, VAULT_DIRS.ARCHIVE) && !options.includeArchived) continue;
      if (folderFilter && !file.path.toLowerCase().startsWith(folderFilter)) continue;

      const content = await fs.readText(file.path);
      const note = parseCompanionNote(content);
      const fm = note.frontmatter;
      if (options.type && fm.type !== options.type) continue;
      if (tagFilter && !fm.tags.some((t) => t.toLowerCase().replace(/^#/, '') === tagFilter)) continue;
      if (options.dateFrom && fm.date && fm.date < options.dateFrom) continue;
      if (options.dateTo && fm.date && fm.date > options.dateTo) continue;

      const hay = `${file.path}\n${content}`.normalize('NFC');
      const matched = regex
        ? regex.test(hay)
        : !qLower || hay.toLowerCase().includes(qLower);

      if (matched) {
        results.push({
          path: file.path,
          title: fm.title || file.name.replace(/\.md$/i, ''),
          date: fm.date,
          type: fm.type,
          folder: fm.folder,
          tags: fm.tags,
          summary: fm.summary,
          rawNoteSnippet: note.rawNote.slice(0, 140),
          rawMediaPaths: fm.raw_media,
          score: 1,
          matchedFields: [regex ? 'regex' : 'text'],
        });
      }
      if (results.length >= limit) break;
    }

    return results;
  }

  async function archive_file(path: string): Promise<{ src: string; dest: string }> {
    const normSrc = normalizeVaultPath(path);
    if (isInsideDir(normSrc, VAULT_DIRS.ARCHIVE)) {
      return { src: normSrc, dest: normSrc };
    }

    let dest = `${VAULT_DIRS.ARCHIVE}/${normSrc}`;
    if (await fs.exists(dest)) {
      const ext = getExtension(dest);
      const suffix = Date.now().toString(36);
      dest = ext
        ? `${dest.slice(0, -(ext.length + 1))}_${suffix}.${ext}`
        : `${dest}_${suffix}`;
    }

    await fs.move(normSrc, dest);
    if (searchIndex) {
      if (isCompanionNotePath(dest)) {
        const text = await fs.readText(dest);
        await searchIndex.movePath(normSrc, dest, text);
      } else {
        await searchIndex.removePath(normSrc);
      }
    }
    return { src: normSrc, dest };
  }

  async function update_rules(ruleText: string): Promise<{ appended: boolean; path: string }> {
    const clean = ruleText.trim();
    if (!clean) {
      return { appended: false, path: VAULT_META_FILES.RULES };
    }
    const existing = (await fs.exists(VAULT_META_FILES.RULES))
      ? await fs.readText(VAULT_META_FILES.RULES)
      : '# Vault Organizing Rules\n\n## Custom User Rules\n';

    if (existing.toLowerCase().includes(clean.toLowerCase())) {
      return { appended: false, path: VAULT_META_FILES.RULES };
    }

    const bullet = `- ${clean} _(added ${formatDateYYYYMMDD()})_`;
    const separator = existing.endsWith('\n') ? '' : '\n';
    await fs.writeText(VAULT_META_FILES.RULES, `${existing}${separator}${bullet}\n`);
    return { appended: true, path: VAULT_META_FILES.RULES };
  }

  return {
    list_files,
    read_file,
    write_note,
    move_file,
    search_text,
    archive_file,
    update_rules,
  };
}
