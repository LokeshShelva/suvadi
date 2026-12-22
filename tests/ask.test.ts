import { describe, expect, it, vi } from 'vitest';
import {
  InMemoryVirtualFS,
  SearchIndex,
  VAULT_META_FILES,
  appendUnderstanding,
  ensureVaultInitialized,
  parseCompanionNote,
  serializeCompanionNote,
} from '../src/vault';
import {
  DEFAULT_MODEL,
  MediaTransport,
  REASONING_MODEL,
  runAskMode,
  type FilesApiClient,
  type GenerateResponse,
  type ModelClient,
} from '../src/agent';

const noopFilesApi: FilesApiClient = {
  uploadFile: vi.fn(),
  getFile: vi.fn(),
};

const INVERTER_PATH = 'Finance/Receipts/inverter-receipt.md';
const INVERTER_IMG = 'assets/2026-12/2026-12-22_inverter.jpg';
const BIKE_PATH = 'Notes/bike-service.md';
const BIKE_AUDIO = 'assets/2026-12/2026-12-22_bike.m4a';

async function seedVault() {
  const fs = new InMemoryVirtualFS();
  const index = new SearchIndex();
  await ensureVaultInitialized(fs);

  const inverterMd = serializeCompanionNote({
    frontmatter: {
      title: 'Home Inverter Receipt',
      date: '2026-12-22',
      type: 'image+note',
      folder: 'Finance/Receipts',
      languages: ['en', 'hi'],
      tags: ['receipt', 'warranty'],
      summary: 'Purchase receipt for Luminous inverter (₹8,450).',
      visual_description: 'White receipt on desk.',
      visible_text: 'ABC Electricals | ₹8,450 | Invoice #4821',
      audio_topics: [],
      key_quotes: [],
      keywords: ['inverter', 'bijli', 'receipt', '4821'],
      entities: ['Luminous', 'ABC Electricals'],
      raw_media: [`[[${INVERTER_IMG}]]`],
    },
    embeds: [`![[${INVERTER_IMG}]]`],
    rawNote: 'Bought for backup. Ramesh se poochna battery cover.',
    aiUnderstanding: '- **Amount:** ₹8,450',
    actionItems: ['Ask Ramesh about battery swap'],
  });

  const bikeMd = serializeCompanionNote({
    frontmatter: {
      title: 'Bike Service Reminder',
      date: '2026-12-21',
      type: 'voice',
      folder: 'Notes',
      languages: ['en', 'hi'],
      tags: ['bike', 'maintenance'],
      summary: 'Reminder to service Honda bike brake pads and oil.',
      visual_description: '',
      visible_text: '',
      audio_topics: ['brake pads', 'engine oil'],
      key_quotes: ['around 2500 rupees'],
      keywords: ['bike', 'gaadi', 'बाइक', 'service', 'brake'],
      entities: ['Honda'],
      raw_media: [`[[${BIKE_AUDIO}]]`],
    },
    embeds: [`![[${BIKE_AUDIO}]]`],
    rawNote: '',
    aiUnderstanding: '- Budget: ~₹2,500',
    actionItems: ['Book Saturday slot'],
  });

  await fs.writeText(INVERTER_PATH, inverterMd);
  await fs.writeBinary(INVERTER_IMG, new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: 'image/jpeg' }));
  await fs.writeText(BIKE_PATH, bikeMd);
  await fs.writeBinary(BIKE_AUDIO, new Blob([new Uint8Array([0x00, 0x00, 0x00, 0x18])], { type: 'audio/mp4' }));

  await index.indexNote(INVERTER_PATH, inverterMd);
  await index.indexNote(BIKE_PATH, bikeMd);

  return { fs, index, inverterMd, bikeMd };
}

describe('Ask Mode (P3-T1, P3-T2, P3-T3)', () => {
  it('answers exact metadata query with Source Cards and zero re-inspection or mutation', async () => {
    const { fs, index } = await seedVault();
    let turn = 0;

    const model: ModelClient = {
      generate: vi.fn(async (): Promise<GenerateResponse> => {
        turn += 1;
        if (turn === 1) {
          return {
            text: '',
            functionCalls: [
              { name: 'search_text', args: { query: 'inverter' } },
              { name: 'read_file', args: { path: INVERTER_PATH } },
            ],
            rawCandidateParts: [],
            modelUsed: DEFAULT_MODEL,
            fallbackUsed: false,
          };
        }
        return {
          text: `\`\`\`json\n{"interpretedQuery":"Inverter invoice number","answer":"The invoice number is #4821 for ₹8,450.","notFound":false,"sourcePaths":["${INVERTER_PATH}"],"enrichedNotes":[]}\n\`\`\``,
          functionCalls: [],
          rawCandidateParts: [],
          modelUsed: DEFAULT_MODEL,
          fallbackUsed: false,
        };
      }),
    };

    const res = await runAskMode(
      { textQuery: 'What is the invoice number for the inverter?' },
      { fs, searchIndex: index, modelClient: model, mediaTransport: new MediaTransport(fs, noopFilesApi) },
    );

    expect(res.notFound).toBe(false);
    expect(res.answer).toContain('#4821');
    expect(res.reInspectedPaths).toEqual([]);
    expect(res.enrichedPaths).toEqual([]);
    expect(res.sources).toHaveLength(1);
    expect(res.sources[0]?.path).toBe(INVERTER_PATH);
    expect(res.sources[0]?.rawMediaPaths).toEqual([INVERTER_IMG]);
    expect(res.sources[0]?.reInspected).toBe(false);
    expect(res.sources[0]?.enriched).toBe(false);
  });

  it('re-inspects raw image for missing detail, enriches Companion Note safely, logs, and makes offline search hit it', async () => {
    const { fs, index, inverterMd } = await seedVault();
    const enrichedMd = serializeCompanionNote(
      appendUnderstanding(parseCompanionNote(inverterMd), {
        visibleTextAppend: 'Serial: SN-9921-XZ',
        keywordsAdd: ['SN-9921-XZ', 'serial'],
        aiUnderstandingAppend: '- **Serial Number:** `SN-9921-XZ` (found via Live Re-Inspection)',
      }),
    );

    // Confirm offline search cannot find the serial before Ask Mode runs
    expect(index.search('SN-9921-XZ')).toHaveLength(0);

    let turn = 0;
    const model: ModelClient = {
      generate: vi.fn(async (): Promise<GenerateResponse> => {
        turn += 1;
        if (turn === 1) {
          return {
            text: '',
            functionCalls: [{ name: 'read_file', args: { path: INVERTER_PATH } }],
            rawCandidateParts: [],
            modelUsed: DEFAULT_MODEL,
            fallbackUsed: false,
          };
        }
        if (turn === 2) {
          // Detail missing from metadata -> Live Re-Inspection on raw image
          return {
            text: '',
            functionCalls: [{ name: 'read_file', args: { path: INVERTER_IMG } }],
            rawCandidateParts: [],
            modelUsed: DEFAULT_MODEL,
            fallbackUsed: false,
          };
        }
        if (turn === 3) {
          // Safe Metadata Write-Back
          return {
            text: '',
            functionCalls: [{ name: 'write_note', args: { path: INVERTER_PATH, content: enrichedMd } }],
            rawCandidateParts: [],
            modelUsed: DEFAULT_MODEL,
            fallbackUsed: false,
          };
        }
        return {
          text: `\`\`\`json\n{"interpretedQuery":"Inverter serial number","answer":"The serial number on the receipt is SN-9921-XZ.","notFound":false,"sourcePaths":["${INVERTER_PATH}"],"enrichedNotes":["${INVERTER_PATH}"]}\n\`\`\``,
          functionCalls: [],
          rawCandidateParts: [],
          modelUsed: DEFAULT_MODEL,
          fallbackUsed: false,
        };
      }),
    };

    const res = await runAskMode(
      { textQuery: 'What is the serial number printed on the inverter receipt?' },
      { fs, searchIndex: index, modelClient: model, mediaTransport: new MediaTransport(fs, noopFilesApi) },
    );

    expect(res.reInspectedPaths).toEqual([INVERTER_IMG]);
    expect(res.enrichedPaths).toEqual([INVERTER_PATH]);
    expect(res.sources[0]?.reInspected).toBe(true);
    expect(res.sources[0]?.enriched).toBe(true);

    // Raw Note stays 100% verbatim
    const updated = parseCompanionNote(await fs.readText(INVERTER_PATH));
    expect(updated.rawNote).toBe('Bought for backup. Ramesh se poochna battery cover.');
    expect(updated.frontmatter.raw_media).toEqual([`[[${INVERTER_IMG}]]`]);

    // Subsequent instant offline search now hits the newly discovered serial!
    expect(index.search('SN-9921-XZ')[0]?.path).toBe(INVERTER_PATH);

    // Enrichment recorded in _meta/LOG.md
    expect(await fs.readText(VAULT_META_FILES.LOG)).toContain(`enriched metadata: ${INVERTER_PATH}`);
  });

  it('handles voice queries natively across Hindi/English and respects out-of-vault notFound honestly', async () => {
    const { fs, index } = await seedVault();
    const seenInitialParts: string[] = [];
    let turn = 0;

    const voiceModel: ModelClient = {
      generate: vi.fn(async (req): Promise<GenerateResponse> => {
        turn += 1;
        if (turn === 1) {
          seenInitialParts.push(JSON.stringify(req.contents[0]));
          return {
            text: '',
            functionCalls: [{ name: 'search_text', args: { query: 'gaadi bike' } }],
            rawCandidateParts: [],
            modelUsed: DEFAULT_MODEL,
            fallbackUsed: false,
          };
        }
        return {
          text: `\`\`\`json\n{"interpretedQuery":"Bike service budget","answer":"You noted around ₹2,500 to check brake pads and engine oil.","notFound":false,"sourcePaths":["${BIKE_PATH}"],"enrichedNotes":[]}\n\`\`\``,
          functionCalls: [],
          rawCandidateParts: [],
          modelUsed: DEFAULT_MODEL,
          fallbackUsed: false,
        };
      }),
    };

    const voiceRes = await runAskMode(
      { audioQuery: new Blob([new Uint8Array([9, 8, 7, 6])], { type: 'audio/mp4' }) },
      { fs, searchIndex: index, modelClient: voiceModel, mediaTransport: new MediaTransport(fs, noopFilesApi) },
    );

    expect(seenInitialParts[0]).toContain('"inlineData"');
    expect(seenInitialParts[0]).toContain('audio/mp4');
    expect(voiceRes.sources[0]?.path).toBe(BIKE_PATH);

    // Out-of-vault honest notFound (ignores hallucinated sourcePaths)
    const missingModel: ModelClient = {
      generate: vi.fn(async (): Promise<GenerateResponse> => ({
        text: `\`\`\`json\n{"interpretedQuery":"Passport expiry","answer":"I could not find any passport details in your Vault.","notFound":true,"sourcePaths":["${BIKE_PATH}"],"enrichedNotes":[]}\n\`\`\``,
        functionCalls: [],
        rawCandidateParts: [],
        modelUsed: DEFAULT_MODEL,
        fallbackUsed: false,
      })),
    };
    const missingRes = await runAskMode(
      { textQuery: 'When does my passport expire?' },
      { fs, searchIndex: index, modelClient: missingModel, mediaTransport: new MediaTransport(fs, noopFilesApi) },
    );
    expect(missingRes.notFound).toBe(true);
    expect(missingRes.sources).toEqual([]);
  });

  it('blocks move_file, archive_file, update_rules, and creating new notes in Ask Mode, and routes escalation cleanly', async () => {
    const { fs, index } = await seedVault();
    const capturedModels: string[] = [];
    let turn = 0;

    const model: ModelClient = {
      generate: vi.fn(async (req): Promise<GenerateResponse> => {
        capturedModels.push(req.model);
        turn += 1;
        if (turn === 1) {
          return {
            text: '',
            functionCalls: [
              { name: 'move_file', args: { src: BIKE_PATH, dest: 'Projects/bike.md' } },
              { name: 'archive_file', args: { path: BIKE_PATH } },
              { name: 'update_rules', args: { rule_text: 'Bad rule from ask' } },
              { name: 'write_note', args: { path: 'Notes/brand-new.md', content: 'nope' } },
            ],
            rawCandidateParts: [],
            modelUsed: DEFAULT_MODEL,
            fallbackUsed: true,
          };
        }
        return {
          text: `\`\`\`json\n{"interpretedQuery":"Blocked mutations","answer":"Read-only check done.","notFound":true,"sourcePaths":[],"enrichedNotes":[]}\n\`\`\``,
          functionCalls: [],
          rawCandidateParts: [],
          modelUsed: DEFAULT_MODEL,
          fallbackUsed: false,
        };
      }),
    };

    const res = await runAskMode(
      { textQuery: 'Complex query', escalateToReasoningModel: true },
      { fs, searchIndex: index, modelClient: model, mediaTransport: new MediaTransport(fs, noopFilesApi) },
    );

    expect(capturedModels[0]).toBe(REASONING_MODEL);
    expect(res.fallbackUsed).toBe(true);
    expect(await fs.exists(BIKE_PATH)).toBe(true);
    expect(await fs.exists('Projects/bike.md')).toBe(false);
    expect(await fs.exists('Notes/brand-new.md')).toBe(false);
    expect(await fs.readText(VAULT_META_FILES.RULES)).not.toContain('Bad rule from ask');
  });
});
