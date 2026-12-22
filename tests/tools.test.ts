import { describe, expect, it } from 'vitest';
import {
  InMemoryVirtualFS,
  RawInvariantError,
  SearchIndex,
  VaultPathError,
  appendToDailyRollup,
  createVaultToolkit,
  ensureVaultInitialized,
  serializeCompanionNote,
} from '../src/vault';

describe('7 Virtual-FS tools & Daily Rollup', () => {
  it('enforces sandboxing, raw invariants, archive collisions, and idempotent rules', async () => {
    const fs = new InMemoryVirtualFS();
    const index = new SearchIndex();
    await ensureVaultInitialized(fs);
    const tools = createVaultToolkit(fs, index);

    // Sandbox rejection
    await expect(tools.list_files('../outside')).rejects.toThrow(VaultPathError);
    await expect(tools.read_file('/etc/passwd')).rejects.toThrow(VaultPathError);

    // Write valid companion note
    const noteMd = serializeCompanionNote({
      frontmatter: {
        title: 'Bike Service',
        date: '2026-12-22',
        type: 'voice+note',
        folder: 'Notes',
        languages: ['en', 'hi'],
        tags: ['bike', 'maintenance'],
        summary: 'Get brake pads checked.',
        visual_description: '',
        visible_text: '',
        audio_topics: ['brake pads', 'oil change'],
        key_quotes: ['around 2500 rupees'],
        keywords: ['bike', 'gaadi', 'service', 'brake'],
        entities: ['Honda'],
        raw_media: ['[[assets/2026-12/bike.m4a]]'],
      },
      embeds: ['![[assets/2026-12/bike.m4a]]'],
      rawNote: 'Call mechanic on Saturday.',
      aiUnderstanding: '- Est cost: ₹2,500',
      actionItems: ['Book slot'],
    });

    const created = await tools.write_note('Notes/bike-service.md', noteMd);
    expect(created.created).toBe(true);

    // Raw invariant blocks overwriting ## Raw Note
    await expect(
      tools.write_note('Notes/bike-service.md', noteMd.replace('Saturday.', 'Sunday.')),
    ).rejects.toThrow(RawInvariantError);

    // Search hits English & transliterated Hindi keyword
    expect((await tools.search_text('gaadi')).map((m) => m.path)).toEqual(['Notes/bike-service.md']);
    expect((await tools.search_text('Honda')).map((m) => m.path)).toEqual(['Notes/bike-service.md']);

    // Regex search mode works
    expect((await tools.search_text('2,500|2500', { regex: true })).map((m) => m.path)).toEqual([
      'Notes/bike-service.md',
    ]);

    // Archive hides note from default search, handles collision on second archive
    const arch1 = await tools.archive_file('Notes/bike-service.md');
    expect(arch1.dest).toBe('Archive/Notes/bike-service.md');
    expect(await tools.search_text('gaadi')).toHaveLength(0);
    expect((await tools.search_text('gaadi', { includeArchived: true })).length).toBe(1);

    await tools.write_note('Notes/bike-service.md', noteMd);
    const arch2 = await tools.archive_file('Notes/bike-service.md');
    expect(arch2.dest).not.toBe('Archive/Notes/bike-service.md');
    expect(arch2.dest.startsWith('Archive/Notes/bike-service_')).toBe(true);

    // update_rules appends idempotently
    const r1 = await tools.update_rules('Put recipes in Reference/Recipes.');
    const r2 = await tools.update_rules('Put recipes in Reference/Recipes.');
    expect(r1.appended).toBe(true);
    expect(r2.appended).toBe(false);

    // Daily rollup appends idempotently
    const d1 = await appendToDailyRollup(fs, '2026-12-22', 'Notes/bike-service.md', 'Bike Service', 'voice+note');
    await appendToDailyRollup(fs, '2026-12-22', 'Notes/bike-service.md', 'Bike Service', 'voice+note');
    const dailyText = await fs.readText(d1);
    expect(dailyText.match(/\[\[Notes\/bike-service/g)?.length).toBe(1);
  });
});
