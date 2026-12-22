import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import type { CompanionFrontmatter, CompanionNote, NoteType, UnderstandingPatch } from './types';
import { extractWikilinkTarget } from './path';

export class RawInvariantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RawInvariantError';
  }
}

const VALID_TYPES: readonly NoteType[] = ['note', 'image', 'image+note', 'voice', 'voice+note', 'bundle'];

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((v) => String(v).trim()).filter((v) => v.length > 0);
}

function normalizeNoteType(value: unknown): NoteType {
  if (typeof value === 'string' && (VALID_TYPES as readonly string[]).includes(value)) {
    return value as NoteType;
  }
  return 'note';
}

function defaultFrontmatter(): CompanionFrontmatter {
  return {
    title: '',
    date: '',
    type: 'note',
    folder: 'Notes',
    languages: [],
    tags: [],
    summary: '',
    visual_description: '',
    visible_text: '',
    audio_topics: [],
    key_quotes: [],
    keywords: [],
    entities: [],
    raw_media: [],
  };
}

/**
 * Splits a Markdown document into optional YAML frontmatter block and body.
 */
export function splitFrontmatter(markdown: string): { frontmatterRaw: string | null; body: string } {
  const normalized = markdown.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) {
    return { frontmatterRaw: null, body: normalized };
  }
  const endIdx = normalized.indexOf('\n---', 4);
  if (endIdx === -1) {
    return { frontmatterRaw: null, body: normalized };
  }
  const afterDelimiter = normalized.slice(endIdx + 4);
  if (afterDelimiter.length > 0 && !afterDelimiter.startsWith('\n')) {
    return { frontmatterRaw: null, body: normalized };
  }
  const frontmatterRaw = normalized.slice(4, endIdx);
  const body = afterDelimiter.replace(/^\n+/, '');
  return { frontmatterRaw, body };
}

function extractSections(body: string): {
  embeds: string[];
  rawNote: string;
  aiUnderstanding: string;
  actionItems: string[];
} {
  const lines = body.split('\n');
  const embeds: string[] = [];
  let currentSection: 'preamble' | 'raw' | 'ai' | 'actions' | 'other' = 'preamble';
  const rawLines: string[] = [];
  const aiLines: string[] = [];
  const actionLines: string[] = [];

  for (const line of lines) {
    const headingMatch = line.match(/^##\s+(.+?)\s*$/);
    if (headingMatch) {
      const heading = headingMatch[1]?.toLowerCase() ?? '';
      if (heading === 'raw note') {
        currentSection = 'raw';
      } else if (heading === 'ai understanding') {
        currentSection = 'ai';
      } else if (heading === 'action items') {
        currentSection = 'actions';
      } else {
        currentSection = 'other';
      }
      continue;
    }

    if (currentSection === 'preamble') {
      const trimmed = line.trim();
      if (/^!\[\[[^\]]+\]\]$/.test(trimmed)) {
        embeds.push(trimmed);
      }
    } else if (currentSection === 'raw') {
      rawLines.push(line);
    } else if (currentSection === 'ai') {
      aiLines.push(line);
    } else if (currentSection === 'actions') {
      const trimmed = line.trim();
      if (trimmed.length > 0) {
        actionLines.push(trimmed);
      }
    }
  }

  return {
    embeds,
    rawNote: trimOuterBlankLines(rawLines.join('\n')),
    aiUnderstanding: trimOuterBlankLines(aiLines.join('\n')),
    actionItems: actionLines,
  };
}

function trimOuterBlankLines(text: string): string {
  return text.replace(/^\n+|\n+$/g, '');
}

export function parseCompanionNote(markdown: string): CompanionNote {
  const { frontmatterRaw, body } = splitFrontmatter(markdown);
  const fm = defaultFrontmatter();

  if (frontmatterRaw !== null) {
    try {
      const parsed: unknown = parseYaml(frontmatterRaw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const rec = parsed as Record<string, unknown>;
        fm.title = typeof rec.title === 'string' ? rec.title.trim() : '';
        fm.date = rec.date instanceof Date
          ? rec.date.toISOString().slice(0, 10)
          : typeof rec.date === 'string'
            ? rec.date.trim()
            : '';
        fm.type = normalizeNoteType(rec.type);
        fm.folder = typeof rec.folder === 'string' ? rec.folder.trim() : 'Notes';
        fm.languages = toStringArray(rec.languages);
        fm.tags = toStringArray(rec.tags);
        fm.summary = typeof rec.summary === 'string' ? rec.summary.trim() : '';
        fm.visual_description = typeof rec.visual_description === 'string' ? rec.visual_description.trim() : '';
        fm.visible_text = typeof rec.visible_text === 'string' ? rec.visible_text.trim() : '';
        fm.audio_topics = toStringArray(rec.audio_topics);
        fm.key_quotes = toStringArray(rec.key_quotes);
        fm.keywords = toStringArray(rec.keywords);
        fm.entities = toStringArray(rec.entities);
        fm.raw_media = toStringArray(rec.raw_media);
      }
    } catch {
      // Malformed YAML falls back to defaults while keeping body sections intact.
    }
  }

  const sections = extractSections(body);
  return {
    frontmatter: fm,
    embeds: sections.embeds,
    rawNote: sections.rawNote,
    aiUnderstanding: sections.aiUnderstanding,
    actionItems: sections.actionItems,
  };
}

export function serializeCompanionNote(note: CompanionNote): string {
  const yamlBody = stringifyYaml(note.frontmatter, { lineWidth: 0 }).trimEnd();
  const parts: string[] = [`---\n${yamlBody}\n---`];

  const embeds = note.embeds.length > 0
    ? note.embeds
    : note.frontmatter.raw_media.map((m) => (m.startsWith('!') ? m : `!${m}`));

  if (embeds.length > 0) {
    parts.push(embeds.join('\n'));
  }

  if (note.rawNote.length > 0) {
    parts.push(`## Raw Note\n${note.rawNote}`);
  }

  if (note.aiUnderstanding.length > 0) {
    parts.push(`## AI Understanding\n${note.aiUnderstanding}`);
  }

  if (note.actionItems.length > 0) {
    const formattedActions = note.actionItems.map((item) =>
      /^-\s*\[[ xX]\]\s+/.test(item) ? item : `- [ ] ${item}`,
    );
    parts.push(`## Action Items\n${formattedActions.join('\n')}`);
  }

  return `${parts.join('\n\n')}\n`;
}

/**
 * Enforces the immutable Raw Capture invariant before overwriting an existing Companion Note:
 * - Verbatim `## Raw Note` content must remain unchanged (or strictly preserved as substring for merges).
 * - Every previously linked `raw_media` target must still be present.
 */
export function assertRawInvariant(
  existingMarkdown: string,
  proposedMarkdown: string,
  options: { allowMergeAppend?: boolean } = {},
): void {
  const existing = parseCompanionNote(existingMarkdown);
  const proposed = parseCompanionNote(proposedMarkdown);

  // Check raw_media targets are preserved (even if renamed cleanly only via explicit move helper)
  const proposedMediaTargets = new Set(
    proposed.frontmatter.raw_media.map((entry) => extractWikilinkTarget(entry)),
  );
  for (const mediaEntry of existing.frontmatter.raw_media) {
    const target = extractWikilinkTarget(mediaEntry);
    if (!proposedMediaTargets.has(target)) {
      throw new RawInvariantError(
        `Raw media link removed or altered: "${target}". Companion notes must preserve all raw_media links.`,
      );
    }
  }

  // Check ## Raw Note verbatim preservation
  if (existing.rawNote.length > 0) {
    if (options.allowMergeAppend) {
      if (!proposed.rawNote.includes(existing.rawNote)) {
        throw new RawInvariantError('Merged note must preserve the original ## Raw Note text verbatim.');
      }
    } else if (proposed.rawNote !== existing.rawNote) {
      throw new RawInvariantError(
        'Cannot modify or delete existing ## Raw Note content. Raw captures are immutable.',
      );
    }
  }
}

function dedupeStrings(base: string[], additions?: string[]): string[] {
  if (!additions || additions.length === 0) return base;
  const seen = new Set(base.map((s) => s.toLowerCase()));
  const next = [...base];
  for (const item of additions) {
    const clean = item.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      next.push(clean);
    }
  }
  return next;
}

function appendTextField(existing: string, addition?: string): string {
  const clean = addition?.trim();
  if (!clean) return existing;
  if (!existing) return clean;
  if (existing.includes(clean)) return existing;
  return `${existing} ${clean}`;
}

/**
 * Safely enriches a Companion Note's AI Metadata / Understanding during Metadata Write-Back.
 * Never modifies `## Raw Note` or `raw_media`.
 */
export function appendUnderstanding(note: CompanionNote, patch: UnderstandingPatch): CompanionNote {
  const nextFm: CompanionFrontmatter = {
    ...note.frontmatter,
    summary: appendTextField(note.frontmatter.summary, patch.summaryAppend),
    visual_description: appendTextField(note.frontmatter.visual_description, patch.visualDescriptionAppend),
    visible_text: appendTextField(note.frontmatter.visible_text, patch.visibleTextAppend),
    audio_topics: dedupeStrings(note.frontmatter.audio_topics, patch.audioTopicsAdd),
    key_quotes: dedupeStrings(note.frontmatter.key_quotes, patch.keyQuotesAdd),
    keywords: dedupeStrings(note.frontmatter.keywords, patch.keywordsAdd),
    entities: dedupeStrings(note.frontmatter.entities, patch.entitiesAdd),
    tags: dedupeStrings(note.frontmatter.tags, patch.tagsAdd),
  };

  let nextAi = note.aiUnderstanding;
  const aiAdd = patch.aiUnderstandingAppend?.trim();
  if (aiAdd && !nextAi.includes(aiAdd)) {
    nextAi = nextAi ? `${nextAi}\n${aiAdd}` : aiAdd;
  }

  return {
    frontmatter: nextFm,
    embeds: [...note.embeds],
    rawNote: note.rawNote, // strictly untouched
    aiUnderstanding: nextAi,
    actionItems: [...note.actionItems],
  };
}

/**
 * Rewrites a media path inside a note's `raw_media` and embeds when an asset is legitimately moved/archived.
 */
export function rewriteMediaPath(markdown: string, oldPath: string, newPath: string): string {
  const note = parseCompanionNote(markdown);
  const oldNorm = extractWikilinkTarget(oldPath);
  const nextRawMedia = note.frontmatter.raw_media.map((entry) =>
    extractWikilinkTarget(entry) === oldNorm ? `[[${newPath}]]` : entry,
  );
  const nextEmbeds = note.embeds.map((entry) =>
    extractWikilinkTarget(entry) === oldNorm ? `![[${newPath}]]` : entry,
  );
  return serializeCompanionNote({
    ...note,
    frontmatter: { ...note.frontmatter, raw_media: nextRawMedia },
    embeds: nextEmbeds,
  });
}

/**
 * Checks whether a path is a Companion Note (Markdown outside `_meta/`, `Daily/`, and `_inbox/`).
 */
export function isCompanionNotePath(path: string): boolean {
  if (!path.toLowerCase().endsWith('.md')) return false;
  if (path.startsWith('_meta/') || path.startsWith('Daily/') || path.startsWith('_inbox/')) {
    return false;
  }
  return true;
}
