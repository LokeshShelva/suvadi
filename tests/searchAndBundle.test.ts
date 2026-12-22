import { describe, expect, it } from 'vitest';
import { readBlobBytes } from '../src/lib/blob';
import {
  InMemoryVirtualFS,
  SearchIndex,
  saveCaptureBundle,
  serializeCompanionNote,
  tokenizeSearchText,
} from '../src/vault';

describe('CaptureBundle & SearchIndex', () => {
  it('saves text + uncompressed image + audio into one _inbox/<timestamp-id>/ bundle', async () => {
    const fs = new InMemoryVirtualFS();
    const imgBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
    const audioBytes = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]);

    const bundle = await saveCaptureBundle(fs, {
      text: 'Kirana list & bill photo',
      images: [new Blob([imgBytes], { type: 'image/jpeg' })],
      audio: [new Blob([audioBytes], { type: 'audio/mp4' })],
      now: new Date('2026-12-22T14:05:30'),
    });

    expect(bundle.status).toBe('in_inbox');
    expect(bundle.inboxPath).toMatch(/^_inbox\/2026-12-22T14-05-30_[a-z0-9]{4}$/);
    expect(bundle.files).toHaveLength(3);

    const rawText = await fs.readText(`${bundle.inboxPath}/raw_note.txt`);
    expect(rawText).toBe('Kirana list & bill photo');

    const img = await fs.readBinary(`${bundle.inboxPath}/photo_1.jpg`);
    expect(await readBlobBytes(img.blob)).toEqual(imgBytes);

    const aud = await fs.readBinary(`${bundle.inboxPath}/voice_1.m4a`);
    expect(await readBlobBytes(aud.blob)).toEqual(audioBytes);
  });

  it('rejects completely empty Capture Bundles', async () => {
    const fs = new InMemoryVirtualFS();
    await expect(saveCaptureBundle(fs, { text: '   ' })).rejects.toThrow(/empty/i);
  });

  it('preserves Devanagari combining marks when tokenizing and searches 500 notes in <50ms', async () => {
    expect(tokenizeSearchText('बिजली का बिल ₹8,450 inverter')).toEqual(
      expect.arrayContaining(['बिजली', 'का', 'बिल', '8', '450', 'inverter']),
    );

    const index = new SearchIndex();
    for (let i = 0; i < 499; i += 1) {
      const md = serializeCompanionNote({
        frontmatter: {
          title: `Synthetic Note ${i}`,
          date: '2026-12-01',
          type: 'note',
          folder: 'Notes',
          languages: ['en'],
          tags: ['synthetic', `group${i % 5}`],
          summary: `General note number ${i} about errands and planning.`,
          visual_description: '',
          visible_text: '',
          audio_topics: [],
          key_quotes: [],
          keywords: ['errand', 'plan', `item${i}`],
          entities: [],
          raw_media: [],
        },
        embeds: [],
        rawNote: `Raw body ${i}`,
        aiUnderstanding: '',
        actionItems: [],
      });
      await index.indexNote(`Notes/synthetic-${i}.md`, md);
    }

    const bilingualNote = serializeCompanionNote({
      frontmatter: {
        title: 'Electricity Backup Inverter',
        date: '2026-12-22',
        type: 'image+note',
        folder: 'Finance/Receipts',
        languages: ['en', 'hi'],
        tags: ['receipt', 'home'],
        summary: 'Luminous inverter purchased with 24 month warranty.',
        visual_description: 'Receipt photo',
        visible_text: 'Invoice #4821',
        audio_topics: [],
        key_quotes: [],
        keywords: ['bijli', 'बिजली', 'inverter', 'battery'],
        entities: ['Luminous'],
        raw_media: ['[[assets/2026-12/inv.jpg]]'],
      },
      embeds: ['![[assets/2026-12/inv.jpg]]'],
      rawNote: 'Ramesh ko call karna hai',
      aiUnderstanding: '',
      actionItems: [],
    });
    await index.indexNote('Finance/Receipts/inverter.md', bilingualNote);

    const start = performance.now();
    const hindiHits = index.search('बिजली');
    const englishHits = index.search('inverter luminous');
    const rawHits = index.search('Ramesh');
    const elapsed = performance.now() - start;

    expect(hindiHits[0]?.path).toBe('Finance/Receipts/inverter.md');
    expect(englishHits[0]?.path).toBe('Finance/Receipts/inverter.md');
    expect(rawHits[0]?.path).toBe('Finance/Receipts/inverter.md');
    expect(elapsed).toBeLessThan(50);
  });
});
