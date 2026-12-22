import { describe, expect, it } from 'vitest';
import {
  RawInvariantError,
  appendUnderstanding,
  assertRawInvariant,
  parseCompanionNote,
  rewriteMediaPath,
  serializeCompanionNote,
} from '../src/vault/noteFormat';
import type { CompanionNote } from '../src/vault/types';

const SAMPLE_NOTE: CompanionNote = {
  frontmatter: {
    title: 'Home Inverter Receipt & Warranty',
    date: '2026-12-22',
    type: 'image+note',
    folder: 'Finance/Receipts',
    languages: ['en', 'hi'],
    tags: ['receipt', 'warranty', 'home'],
    summary: 'Purchase receipt for Luminous Zelio+ 1100 inverter (₹8,450).',
    visual_description: 'White thermal receipt on wooden desk.',
    visible_text: 'ABC Electricals | ₹8,450 | Invoice #4821',
    audio_topics: [],
    key_quotes: [],
    keywords: ['inverter', 'bijli', 'बिजली', 'receipt', '4821'],
    entities: ['Luminous', 'ABC Electricals'],
    raw_media: ['[[assets/2026-12/receipt.jpg]]'],
  },
  embeds: ['![[assets/2026-12/receipt.jpg]]'],
  rawNote: 'Bought this for backup.\nRamesh se poochna battery swap cover hota hai kya.',
  aiUnderstanding: '- **Amount:** ₹8,450\n- **Invoice:** #4821',
  actionItems: ['Ask Ramesh about battery swap warranty'],
};

describe('noteFormat', () => {
  it('round-trips YAML frontmatter, regional UTF-8 keywords, and multiline Raw Note verbatim', () => {
    const md = serializeCompanionNote(SAMPLE_NOTE);
    const parsed = parseCompanionNote(md);

    expect(parsed.frontmatter).toEqual(SAMPLE_NOTE.frontmatter);
    expect(parsed.embeds).toEqual(['![[assets/2026-12/receipt.jpg]]']);
    expect(parsed.rawNote).toBe(SAMPLE_NOTE.rawNote);
    expect(parsed.aiUnderstanding).toBe(SAMPLE_NOTE.aiUnderstanding);
    expect(parsed.actionItems).toEqual(['- [ ] Ask Ramesh about battery swap warranty']);
  });

  it('handles malformed YAML gracefully without losing body text', () => {
    const broken = `---\ntitle: [unclosed\n---\n\n## Raw Note\nKeep me intact.\n`;
    const parsed = parseCompanionNote(broken);
    expect(parsed.rawNote).toBe('Keep me intact.');
  });

  it('enforces Raw Capture invariants in assertRawInvariant', () => {
    const original = serializeCompanionNote(SAMPLE_NOTE);

    // Allowed: enriching AI understanding & keywords while keeping Raw Note & raw_media untouched
    const enriched = serializeCompanionNote(
      appendUnderstanding(SAMPLE_NOTE, {
        visibleTextAppend: 'Serial: LUM-9921',
        keywordsAdd: ['LUM-9921', 'INVERTER'], // duplicate case-insensitive ignored
        aiUnderstandingAppend: '- **Serial:** LUM-9921',
      }),
    );
    expect(() => assertRawInvariant(original, enriched)).not.toThrow();
    const parsedEnriched = parseCompanionNote(enriched);
    expect(parsedEnriched.frontmatter.keywords.filter((k) => k.toLowerCase() === 'inverter')).toHaveLength(1);
    expect(parsedEnriched.frontmatter.keywords).toContain('LUM-9921');
    expect(parsedEnriched.rawNote).toBe(SAMPLE_NOTE.rawNote);

    // Disallowed: altering Raw Note
    const mutatedRaw = original.replace('backup.', 'backup!');
    expect(() => assertRawInvariant(original, mutatedRaw)).toThrow(RawInvariantError);

    // Disallowed: removing raw_media link
    const droppedMedia = serializeCompanionNote({
      ...SAMPLE_NOTE,
      frontmatter: { ...SAMPLE_NOTE.frontmatter, raw_media: [] },
      embeds: [],
    });
    expect(() => assertRawInvariant(original, droppedMedia)).toThrow(RawInvariantError);

    // Allowed for merges: allowMergeAppend preserves original Raw Note as substring
    const merged = serializeCompanionNote({
      ...SAMPLE_NOTE,
      rawNote: `${SAMPLE_NOTE.rawNote}\n\n---\nExtra note text`,
    });
    expect(() => assertRawInvariant(original, merged, { allowMergeAppend: true })).not.toThrow();
  });

  it('rewrites media path inside raw_media and embeds cleanly', () => {
    const original = serializeCompanionNote(SAMPLE_NOTE);
    const updated = rewriteMediaPath(
      original,
      'assets/2026-12/receipt.jpg',
      'Archive/assets/2026-12/receipt.jpg',
    );
    const parsed = parseCompanionNote(updated);
    expect(parsed.frontmatter.raw_media).toEqual(['[[Archive/assets/2026-12/receipt.jpg]]']);
    expect(parsed.embeds).toEqual(['![[Archive/assets/2026-12/receipt.jpg]]']);
  });
});
