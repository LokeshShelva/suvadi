import { formatDateYYYYMMDD } from './path';
import { VAULT_DIRS, type NoteType, type VirtualFS } from './types';

function toWikilinkTarget(notePath: string): string {
  return notePath.replace(/\.md$/i, '');
}

/**
 * Appends a link for a newly filed Companion Note to `Daily/YYYY-MM-DD.md`.
 * Idempotent: skips if the wikilink already exists in that day's rollup.
 */
export async function appendToDailyRollup(
  fs: VirtualFS,
  dateStr: string | Date,
  notePath: string,
  title: string,
  type: NoteType,
): Promise<string> {
  const day = typeof dateStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
    ? dateStr
    : formatDateYYYYMMDD(typeof dateStr === 'string' ? new Date(dateStr) : dateStr);

  const dailyPath = `${VAULT_DIRS.DAILY}/${day}.md`;
  const target = toWikilinkTarget(notePath);
  const label = title.trim() || target;
  const linkLine = `- [[${target}|${label}]] _(${type})_`;

  if (!(await fs.exists(dailyPath))) {
    const content = `# Daily Log — ${day}\n\n## Captures\n${linkLine}\n`;
    await fs.writeText(dailyPath, content);
    return dailyPath;
  }

  const existing = await fs.readText(dailyPath);
  if (existing.includes(`[[${target}`) ) {
    return dailyPath;
  }

  const separator = existing.endsWith('\n') ? '' : '\n';
  await fs.writeText(dailyPath, `${existing}${separator}${linkLine}\n`);
  return dailyPath;
}
