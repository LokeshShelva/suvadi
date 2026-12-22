import { VAULT_DIRS, VAULT_META_FILES, type VirtualFS } from './types';

export const DEFAULT_RULES_MD = `# Vault Organizing Rules

These plain-English rules guide the multimodal agent when organizing \`_inbox/\` and executing commands. You can edit them anytime in Settings or ask the agent to append a new rule.

## Core Principles
- **Raw captures are sacred:** Never overwrite, shorten, or delete \`## Raw Note\` text or raw media files.
- **Reuse existing folders first:** Check \`_meta/INDEX.md\` before creating a new top-level folder. Only create a new top-level folder when the topic is clearly distinct, and note it in \`_meta/LOG.md\`.
- **Keep assets tidy:** Move raw images and voice memos untouched into \`assets/YYYY-MM/\` with descriptive filenames.
- **Bilingual search keywords:** Write concise English summaries and titles, and always include both English and original-language / transliterated terms (e.g., Hindi/regional words) in \`keywords\` so searching in either language works.
- **Voice memos:** Summarize clearly with \`audio_topics\`, \`key_quotes\`, and bilingual \`keywords\` — do not write full verbatim transcripts unless explicitly asked.
- **Action items:** Extract clear todos as checkboxes under \`## Action Items\`.
- **Archive, never delete:** Move retired or duplicate items to \`Archive/\`.

## Custom User Rules
<!-- New permanent preferences added via Command Mode appear below. -->
`;

export const DEFAULT_INDEX_MD = `# Vault Index

Auto-maintained lightweight map of folders, common tags, and recent notes.

## Folders
- \`Notes/\` — General thoughts and quick ideas
- \`Projects/\` — Active projects (subfolders encouraged)
- \`Finance/\` — Bills, receipts, expenses, and warranties
- \`Reference/\` — Manuals, guides, and saved knowledge

## Common Tags
_(none yet)_

## Recent Notes
_(none yet)_
`;

export const DEFAULT_LOG_MD = `# Vault Activity Log

Chronological log of organize runs, newly created top-level folders, metadata enrichments, and applied commands.
`;

/**
 * Ensures the Obsidian-compatible Vault skeleton and `_meta/*` files exist.
 * Idempotent: never overwrites existing user-edited meta files.
 */
export async function ensureVaultInitialized(
  fs: VirtualFS,
  options: { requestPersist?: boolean } = {},
): Promise<{ persisted: boolean | null }> {
  await Promise.all([
    fs.ensureDir(VAULT_DIRS.INBOX),
    fs.ensureDir(VAULT_DIRS.META),
    fs.ensureDir(VAULT_DIRS.DAILY),
    fs.ensureDir(VAULT_DIRS.ARCHIVE),
    fs.ensureDir(VAULT_DIRS.ASSETS),
    fs.ensureDir('Notes'),
    fs.ensureDir('Projects'),
    fs.ensureDir('Finance'),
    fs.ensureDir('Reference'),
  ]);

  if (!(await fs.exists(VAULT_META_FILES.RULES))) {
    await fs.writeText(VAULT_META_FILES.RULES, DEFAULT_RULES_MD);
  }
  if (!(await fs.exists(VAULT_META_FILES.INDEX))) {
    await fs.writeText(VAULT_META_FILES.INDEX, DEFAULT_INDEX_MD);
  }
  if (!(await fs.exists(VAULT_META_FILES.LOG))) {
    await fs.writeText(VAULT_META_FILES.LOG, DEFAULT_LOG_MD);
  }

  let persisted: boolean | null = null;
  if (
    options.requestPersist &&
    typeof navigator !== 'undefined' &&
    typeof navigator.storage?.persist === 'function'
  ) {
    try {
      persisted = await navigator.storage.persist();
    } catch {
      persisted = null;
    }
  }
  return { persisted };
}

export async function appendLogEntry(fs: VirtualFS, message: string): Promise<void> {
  const ts = new Date().toISOString();
  const line = `- **${ts}** — ${message.trim()}\n`;
  let existing = DEFAULT_LOG_MD;
  if (await fs.exists(VAULT_META_FILES.LOG)) {
    existing = await fs.readText(VAULT_META_FILES.LOG);
  }
  const separator = existing.endsWith('\n') ? '' : '\n';
  await fs.writeText(VAULT_META_FILES.LOG, `${existing}${separator}${line}`);
}
