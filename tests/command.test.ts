import { describe, expect, it, vi } from 'vitest';
import {
  InMemoryVirtualFS,
  SearchIndex,
  VAULT_META_FILES,
  ensureVaultInitialized,
  parseCompanionNote,
  serializeCompanionNote,
} from '../src/vault';
import {
  DEFAULT_MODEL,
  MediaTransport,
  REASONING_MODEL,
  executeActionPlan,
  runCommandMode,
  type FilesApiClient,
  type GenerateResponse,
  type ModelClient,
} from '../src/agent';

const noopFilesApi: FilesApiClient = {
  uploadFile: vi.fn(),
  getFile: vi.fn(),
};

function makeNoteMd(title: string, folder: string, rawNote: string, rawMedia: string[] = []): string {
  return serializeCompanionNote({
    frontmatter: {
      title,
      date: '2026-12-22',
      type: rawMedia.length ? 'image+note' : 'note',
      folder,
      languages: ['en'],
      tags: ['test'],
      summary: `${title} summary`,
      visual_description: '',
      visible_text: '',
      audio_topics: [],
      key_quotes: [],
      keywords: [title.toLowerCase()],
      entities: [],
      raw_media: rawMedia,
    },
    embeds: rawMedia.map((m) => `!${m}`),
    rawNote,
    aiUnderstanding: '',
    actionItems: [],
  });
}

async function seedCommandVault() {
  const fs = new InMemoryVirtualFS();
  const index = new SearchIndex();
  await ensureVaultInitialized(fs);
  await fs.ensureDir('Expenses');

  const files: Array<[string, string]> = [
    ['Notes/n1.md', makeNoteMd('Note 1', 'Notes', 'First raw note')],
    ['Notes/n2.md', makeNoteMd('Note 2', 'Notes', 'Second raw note')],
    ['Notes/n3.md', makeNoteMd('Note 3', 'Notes', 'Third raw note')],
    ['Notes/n4.md', makeNoteMd('Note 4', 'Notes', 'Fourth raw note')],
    ['Expenses/dinner.md', makeNoteMd('Dinner Bill', 'Expenses', '₹1200 dinner', ['[[assets/2026-12/dinner.jpg]]'])],
  ];

  for (const [path, md] of files) {
    await fs.writeText(path, md);
    await index.indexNote(path, md);
  }
  await fs.writeBinary('assets/2026-12/dinner.jpg', new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }));

  return { fs, index };
}

describe('Command Mode & ActionPlanPreview (P4-T1, P4-T2)', () => {
  it('executes single rule update directly without confirmation gate and routes to gemini-3.8-flash', async () => {
    const { fs, index } = await seedCommandVault();
    const seenModels: string[] = [];
    let turn = 0;

    const model: ModelClient = {
      generate: vi.fn(async (req): Promise<GenerateResponse> => {
        seenModels.push(req.model);
        turn += 1;
        if (turn === 1) {
          return {
            text: '',
            functionCalls: [{ name: 'update_rules', args: { rule_text: 'Put recipes in Reference/Recipes.' } }],
            rawCandidateParts: [],
            modelUsed: REASONING_MODEL,
            fallbackUsed: false,
          };
        }
        return {
          text: '```json\n{"interpretedCommand":"Put recipes in Reference/Recipes","summary":"Added rule to _meta/RULES.md."}\n```',
          functionCalls: [],
          rawCandidateParts: [],
          modelUsed: REASONING_MODEL,
          fallbackUsed: false,
        };
      }),
    };

    const res = await runCommandMode(
      { textCommand: 'From now on, put recipes in Reference/Recipes' },
      { fs, searchIndex: index, modelClient: model, mediaTransport: new MediaTransport(fs, noopFilesApi) },
    );

    expect(seenModels[0]).toBe(REASONING_MODEL);
    expect(res.status).toBe('executed');
    expect(res.plan.requiresConfirmation).toBe(false);
    expect(res.execution?.rulesUpdated).toBe(true);
    expect(await fs.readText(VAULT_META_FILES.RULES)).toContain('Put recipes in Reference/Recipes.');
  });

  it('pauses for ActionPlanPreview on >3 files and mutates nothing until Apply is called', async () => {
    const { fs, index } = await seedCommandVault();
    let turn = 0;

    const model: ModelClient = {
      generate: vi.fn(async (): Promise<GenerateResponse> => {
        turn += 1;
        if (turn === 1) {
          return {
            text: '',
            functionCalls: [
              { name: 'move_file', args: { src: 'Notes/n1.md', dest: 'Projects/n1.md' } },
              { name: 'move_file', args: { src: 'Notes/n2.md', dest: 'Projects/n2.md' } },
              { name: 'move_file', args: { src: 'Notes/n3.md', dest: 'Projects/n3.md' } },
              { name: 'move_file', args: { src: 'Notes/n4.md', dest: 'Projects/n4.md' } },
            ],
            rawCandidateParts: [],
            modelUsed: DEFAULT_MODEL,
            fallbackUsed: true,
          };
        }
        return {
          text: '```json\n{"interpretedCommand":"Move 4 notes to Projects","summary":"Move n1-n4 to Projects/"}\n```',
          functionCalls: [],
          rawCandidateParts: [],
          modelUsed: DEFAULT_MODEL,
          fallbackUsed: false,
        };
      }),
    };

    const res = await runCommandMode(
      { textCommand: 'Move notes 1 through 4 into Projects' },
      { fs, searchIndex: index, modelClient: model, mediaTransport: new MediaTransport(fs, noopFilesApi) },
    );

    expect(res.status).toBe('awaiting_confirmation');
    expect(res.fallbackUsed).toBe(true);
    expect(res.plan.requiresConfirmation).toBe(true);
    expect(res.plan.affectedFiles).toHaveLength(4);
    expect(res.plan.confirmationReasons.some((r) => r.includes('> 3'))).toBe(true);
    expect(res.plan.warnings.some((w) => w.toLowerCase().includes('no undo'))).toBe(true);

    // Zero mutations before explicit Apply (Cancel path)
    expect(await fs.exists('Notes/n1.md')).toBe(true);
    expect(await fs.exists('Projects/n1.md')).toBe(false);

    // Apply plan now
    const exec = await executeActionPlan(fs, res.plan, { searchIndex: index });
    expect(exec.appliedCount).toBe(4);
    expect(exec.failed).toEqual([]);
    expect(await fs.exists('Notes/n1.md')).toBe(false);
    expect(await fs.exists('Projects/n4.md')).toBe(true);
    expect(await fs.readText(VAULT_META_FILES.LOG)).toContain('command applied (4 ops)');
  });

  it('requires preview for new top-level folder, merge, archive, and Tidy Folders preset; preserves Raw Note on merge', async () => {
    const { fs, index } = await seedCommandVault();
    const n1 = parseCompanionNote(await fs.readText('Notes/n1.md'));
    const n2 = parseCompanionNote(await fs.readText('Notes/n2.md'));
    const mergedMd = serializeCompanionNote({
      ...n1,
      frontmatter: { ...n1.frontmatter, title: 'Combined Notes', folder: 'Trips' },
      rawNote: `${n1.rawNote}\n\n---\n${n2.rawNote}`,
    });

    let turn = 0;
    const mergeModel: ModelClient = {
      generate: vi.fn(async (): Promise<GenerateResponse> => {
        turn += 1;
        if (turn === 1) {
          return {
            text: '',
            functionCalls: [
              { name: 'write_note', args: { path: 'Trips/combined.md', content: mergedMd, allowMergeAppend: true } },
              { name: 'archive_file', args: { path: 'Notes/n1.md' } },
              { name: 'archive_file', args: { path: 'Notes/n2.md' } },
            ],
            rawCandidateParts: [],
            modelUsed: REASONING_MODEL,
            fallbackUsed: false,
          };
        }
        return {
          text: '```json\n{"interpretedCommand":"Merge n1 and n2 into Trips","summary":"Create Trips/combined.md and archive originals."}\n```',
          functionCalls: [],
          rawCandidateParts: [],
          modelUsed: REASONING_MODEL,
          fallbackUsed: false,
        };
      }),
    };

    const mergeRes = await runCommandMode(
      { textCommand: 'Merge note 1 and 2 into a new Trips folder' },
      { fs, searchIndex: index, modelClient: mergeModel, mediaTransport: new MediaTransport(fs, noopFilesApi) },
    );

    expect(mergeRes.status).toBe('awaiting_confirmation');
    expect(mergeRes.plan.newTopLevelFolders).toEqual(['Trips']);
    expect(mergeRes.plan.confirmationReasons.some((r) => r.includes('Merges'))).toBe(true);
    expect(mergeRes.plan.confirmationReasons.some((r) => r.includes('Archives'))).toBe(true);
    expect(mergeRes.plan.confirmationReasons.some((r) => r.includes('Trips/'))).toBe(true);

    // Nothing mutated before Apply
    expect(await fs.exists('Trips/combined.md')).toBe(false);
    expect(await fs.exists('Notes/n1.md')).toBe(true);

    const exec = await executeActionPlan(fs, mergeRes.plan, { searchIndex: index });
    expect(exec.failed).toEqual([]);
    const savedMerged = parseCompanionNote(await fs.readText('Trips/combined.md'));
    expect(savedMerged.rawNote).toContain('First raw note');
    expect(savedMerged.rawNote).toContain('Second raw note');
    expect(await fs.exists('Archive/Notes/n1.md')).toBe(true);

    // Tidy Folders preset forces preview even for 1 move inside existing folders + supports voice/preferFastModel
    let tidyTurn = 0;
    const seenTidyModels: string[] = [];
    const tidyModel: ModelClient = {
      generate: vi.fn(async (req): Promise<GenerateResponse> => {
        seenTidyModels.push(req.model);
        tidyTurn += 1;
        if (tidyTurn === 1) {
          return {
            text: '',
            functionCalls: [{ name: 'move_file', args: { src: 'Expenses/dinner.md', dest: 'Finance/dinner.md' } }],
            rawCandidateParts: [],
            modelUsed: DEFAULT_MODEL,
            fallbackUsed: false,
          };
        }
        return {
          text: '```json\n{"interpretedCommand":"Tidy Folders","summary":"Consolidate Expenses/ into Finance/."}\n```',
          functionCalls: [],
          rawCandidateParts: [],
          modelUsed: DEFAULT_MODEL,
          fallbackUsed: false,
        };
      }),
    };

    const tidyRes = await runCommandMode(
      { preset: 'tidy_folders', preferFastModel: true },
      { fs, searchIndex: index, modelClient: tidyModel, mediaTransport: new MediaTransport(fs, noopFilesApi) },
    );
    expect(seenTidyModels[0]).toBe(DEFAULT_MODEL);
    expect(tidyRes.status).toBe('awaiting_confirmation');
    expect(tidyRes.plan.confirmationReasons).toContain('Tidy Folders consolidation preview');
    expect(await fs.exists('Expenses/dinner.md')).toBe(true);
  });

  it('accepts voice command audio natively via inlineData', async () => {
    const { fs, index } = await seedCommandVault();
    const seenParts: string[] = [];
    const model: ModelClient = {
      generate: vi.fn(async (req): Promise<GenerateResponse> => {
        seenParts.push(JSON.stringify(req.contents[0]));
        return {
          text: '```json\n{"interpretedCommand":"List folders","summary":"No changes needed."}\n```',
          functionCalls: [],
          rawCandidateParts: [],
          modelUsed: REASONING_MODEL,
          fallbackUsed: false,
        };
      }),
    };

    const res = await runCommandMode(
      { audioCommand: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/mp4' }) },
      { fs, searchIndex: index, modelClient: model, mediaTransport: new MediaTransport(fs, noopFilesApi) },
    );
    expect(seenParts[0]).toContain('"inlineData"');
    expect(seenParts[0]).toContain('audio/mp4');
    expect(res.status).toBe('no_changes');
  });
});
