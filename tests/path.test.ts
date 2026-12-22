import { describe, expect, it } from 'vitest';
import {
  VaultPathError,
  extensionFromMime,
  extractWikilinkTarget,
  getBaseName,
  getExtension,
  getParentDir,
  getTopLevelFolder,
  isInsideDir,
  joinVaultPath,
  monthBucket,
  normalizeVaultPath,
  slugifyFilename,
} from '../src/vault/path';

describe('normalizeVaultPath', () => {
  it('normalizes valid relative paths and backslashes', () => {
    expect(normalizeVaultPath('Notes/hello.md')).toBe('Notes/hello.md');
    expect(normalizeVaultPath('Projects\\Goa\\plan.md')).toBe('Projects/Goa/plan.md');
    expect(normalizeVaultPath('assets//2026-12/photo.jpg/')).toBe('assets/2026-12/photo.jpg');
    expect(normalizeVaultPath('Notes/हिन्दी-नोट.md')).toBe('Notes/हिन्दी-नोट.md');
  });

  it('allows root only when allowRoot is true', () => {
    expect(normalizeVaultPath('', { allowRoot: true })).toBe('');
    expect(normalizeVaultPath('.', { allowRoot: true })).toBe('');
    expect(() => normalizeVaultPath('')).toThrow(VaultPathError);
    expect(() => normalizeVaultPath('.')).toThrow(VaultPathError);
  });

  it.each([
    '../secret.md',
    'Notes/../../etc/passwd',
    'a/./b.md',
    '/absolute/path.md',
    'C:/Windows/file.md',
    'Notes/%2e%2e/secret.md',
    'Notes/foo%2fbar.md',
    'Notes/bad\u0000name.md',
    'Notes/bad<name>.md',
    'Notes/ leading.md',
    'Notes/trailing /file.md',
  ])('rejects unsafe path: %s', (badPath) => {
    expect(() => normalizeVaultPath(badPath)).toThrow(VaultPathError);
  });
});

describe('path helpers', () => {
  it('computes parent, base, extension, top-level, and containment', () => {
    expect(joinVaultPath('Finance', 'Receipts/', 'bill.md')).toBe('Finance/Receipts/bill.md');
    expect(getParentDir('Finance/Receipts/bill.md')).toBe('Finance/Receipts');
    expect(getParentDir('README.md')).toBe('');
    expect(getBaseName('Finance/Receipts/bill.md')).toBe('bill.md');
    expect(getExtension('Finance/Receipts/bill.md')).toBe('md');
    expect(getTopLevelFolder('Finance/Receipts/bill.md')).toBe('Finance');
    expect(isInsideDir('Archive/Notes/a.md', 'Archive')).toBe(true);
    expect(isInsideDir('Notes/Archive.md', 'Archive')).toBe(false);
  });

  it('extracts wikilinks, MIME extensions, month buckets, and slugs', () => {
    expect(extractWikilinkTarget('![[assets/2026-12/a.jpg]]')).toBe('assets/2026-12/a.jpg');
    expect(extractWikilinkTarget('[[Notes/Foo|My Label]]')).toBe('Notes/Foo');
    expect(extensionFromMime('audio/mp4; codecs=mp4a.40.2')).toBe('m4a');
    expect(extensionFromMime('audio/webm;codecs=opus')).toBe('webm');
    expect(extensionFromMime('image/jpeg')).toBe('jpg');
    expect(monthBucket('2026-12-22')).toBe('2026-12');
    expect(slugifyFilename('Home Inverter Receipt #4821!')).toBe('home-inverter-receipt-#4821!');
  });
});
