export class VaultPathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VaultPathError';
  }
}

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const ENCODED_TRAVERSAL_RE = /%2e%2e|%2f|%5c/i;
const WINDOWS_DRIVE_RE = /^[a-zA-Z]:/;
const INVALID_SEGMENT_CHARS_RE = /[<>:"|?*]/;

/**
 * Normalizes and sandboxes a logical path inside the Vault root.
 * Rejects traversal, absolute paths, drive prefixes, control characters, and encoded separators.
 */
export function normalizeVaultPath(rawPath: string, options: { allowRoot?: boolean } = {}): string {
  if (typeof rawPath !== 'string') {
    throw new VaultPathError('Vault path must be a string.');
  }
  const trimmed = rawPath.trim();
  if (CONTROL_CHAR_RE.test(trimmed)) {
    throw new VaultPathError(`Invalid control character in path: "${rawPath}".`);
  }
  if (ENCODED_TRAVERSAL_RE.test(trimmed)) {
    throw new VaultPathError(`Encoded path traversal is not allowed: "${rawPath}".`);
  }

  const slashNormalized = trimmed.replace(/\\/g, '/');

  if (slashNormalized === '' || slashNormalized === '.') {
    if (options.allowRoot) return '';
    throw new VaultPathError('Vault path cannot be empty.');
  }

  if (slashNormalized.startsWith('/') || WINDOWS_DRIVE_RE.test(slashNormalized)) {
    throw new VaultPathError(`Absolute paths are not allowed inside the vault: "${rawPath}".`);
  }

  // Collapse repeated slashes and strip trailing slash
  const withoutTrailing = slashNormalized.replace(/\/+/g, '/').replace(/\/$/, '');
  if (withoutTrailing === '') {
    if (options.allowRoot) return '';
    throw new VaultPathError('Vault path cannot be root.');
  }

  const segments = withoutTrailing.split('/');
  const cleanSegments: string[] = [];

  for (const seg of segments) {
    if (seg === '' || seg === '.') {
      throw new VaultPathError(`Invalid path segment "${seg}" in "${rawPath}".`);
    }
    if (seg === '..') {
      throw new VaultPathError(`Path traversal ("..") is not allowed: "${rawPath}".`);
    }
    if (seg !== seg.trim()) {
      throw new VaultPathError(`Leading/trailing whitespace in path segment "${seg}" is not allowed.`);
    }
    if (INVALID_SEGMENT_CHARS_RE.test(seg)) {
      throw new VaultPathError(`Invalid character in path segment "${seg}" of "${rawPath}".`);
    }
    cleanSegments.push(seg);
  }

  return cleanSegments.join('/');
}

export function joinVaultPath(...parts: string[]): string {
  const joined = parts
    .map((p) => p.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''))
    .filter((p) => p.length > 0)
    .join('/');
  return normalizeVaultPath(joined, { allowRoot: true });
}

export function getParentDir(path: string): string {
  const normalized = normalizeVaultPath(path);
  const idx = normalized.lastIndexOf('/');
  return idx === -1 ? '' : normalized.slice(0, idx);
}

export function getBaseName(path: string): string {
  const normalized = normalizeVaultPath(path, { allowRoot: true });
  if (!normalized) return '';
  const idx = normalized.lastIndexOf('/');
  return idx === -1 ? normalized : normalized.slice(idx + 1);
}

export function getExtension(path: string): string {
  const base = getBaseName(path);
  const idx = base.lastIndexOf('.');
  if (idx <= 0) return '';
  return base.slice(idx + 1).toLowerCase();
}

export function getTopLevelFolder(path: string): string {
  const normalized = normalizeVaultPath(path);
  const idx = normalized.indexOf('/');
  return idx === -1 ? '' : normalized.slice(0, idx);
}

export function isInsideDir(path: string, dir: string): boolean {
  const normPath = normalizeVaultPath(path, { allowRoot: true });
  const normDir = normalizeVaultPath(dir, { allowRoot: true });
  if (!normDir) return true;
  return normPath === normDir || normPath.startsWith(`${normDir}/`);
}

export function isBinaryExtension(path: string): boolean {
  const ext = getExtension(path);
  return !['md', 'txt', 'json', 'csv', 'yaml', 'yml'].includes(ext);
}

export function guessMimeType(path: string): string {
  const ext = getExtension(path);
  const map: Record<string, string> = {
    md: 'text/markdown; charset=utf-8',
    txt: 'text/plain; charset=utf-8',
    json: 'application/json; charset=utf-8',
    yaml: 'text/yaml; charset=utf-8',
    yml: 'text/yaml; charset=utf-8',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
    heic: 'image/heic',
    heif: 'image/heif',
    m4a: 'audio/mp4',
    mp4: 'audio/mp4',
    webm: 'audio/webm',
    ogg: 'audio/ogg',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
  };
  return map[ext] ?? 'application/octet-stream';
}

export function extensionFromMime(mimeType: string, fallback: 'bin' | 'jpg' | 'm4a' | 'webm' = 'bin'): string {
  const clean = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  const map: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/heic': 'heic',
    'image/heif': 'heif',
    'audio/mp4': 'm4a',
    'audio/x-m4a': 'm4a',
    'audio/m4a': 'm4a',
    'audio/webm': 'webm',
    'audio/ogg': 'ogg',
    'audio/mpeg': 'mp3',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'text/markdown': 'md',
    'text/plain': 'txt',
  };
  return map[clean] ?? fallback;
}

export function slugifyFilename(input: string, maxLength = 60): string {
  const cleaned = input
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!cleaned) return 'note';
  return cleaned.slice(0, maxLength).replace(/-+$/g, '') || 'note';
}

export function formatDateYYYYMMDD(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function monthBucket(dateStrOrDate: string | Date = new Date()): string {
  if (typeof dateStrOrDate === 'string' && /^\d{4}-\d{2}/.test(dateStrOrDate)) {
    return dateStrOrDate.slice(0, 7);
  }
  const d = typeof dateStrOrDate === 'string' ? new Date(dateStrOrDate) : dateStrOrDate;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function extractWikilinkTarget(raw: string): string {
  const match = raw.match(/!?\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/);
  return (match?.[1] ?? raw).trim();
}
