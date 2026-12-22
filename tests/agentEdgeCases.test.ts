import { describe, expect, it, vi } from 'vitest';
import type { GoogleGenAI } from '@google/genai';
import {
  InMemoryVirtualFS,
  SearchIndex,
  VAULT_META_FILES,
  ensureVaultInitialized,
  saveCaptureBundle,
  serializeCompanionNote,
} from '../src/vault';
import {
  DEFAULT_MODEL,
  GeminiClient,
  MediaTransport,
  bytesToBase64,
  computeBlobFingerprint,
  executeActionPlan,
  rebuildVaultIndexMd,
  runAgentHarness,
  runAskMode,
  runCommandMode,
  runOrganizeMode,
  type FilesApiClient,
  type GenerateResponse,
  type ModelClient,
} from '../src/agent';
import { createVaultToolkit } from '../src/vault/tools';

const noopFilesApi: FilesApiClient = { uploadFile: vi.fn(), getFile: vi.fn() };

function mockSdk(impl: (args: { model: string }) => Promise<unknown>): GoogleGenAI {
  return {
    models: { generateContent: vi.fn(impl) },
    files: { upload: vi.fn(), get: vi.fn() },
  } as unknown as GoogleGenAI;
}

describe('Agent edge cases', () => {
  it('GeminiClient covers missing key, offline/bad_request/not_found fail-fast, allowFallback=false, and testConnection', async () => {
    expect(() => new GeminiClient({ apiKey: '   ' })).toThrow(/missing/i);

    const offlineClient = new GeminiClient({
      apiKey: 'k',
      sdkClient: mockSdk(async () => {
        throw new Error('Failed to fetch');
      }),
      sleep: async () => {},
    });
    await expect(
      offlineClient.generate({ model: DEFAULT_MODEL, contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }),
    ).rejects.toMatchObject({ kind: 'offline' });

    const badReqClient = new GeminiClient({
      apiKey: 'k',
      sdkClient: mockSdk(async () => {
        throw Object.assign(new Error('400 malformed schema'), { status: 400 });
      }),
      sleep: async () => {},
    });
    await expect(
      badReqClient.generate({ model: DEFAULT_MODEL, contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }),
    ).rejects.toMatchObject({ kind: 'bad_request' });

    const notFoundClient = new GeminiClient({
      apiKey: 'k',
      sdkClient: mockSdk(async () => {
        throw Object.assign(new Error('404 model not found'), { status: 404 });
      }),
      sleep: async () => {},
    });
    await expect(
      notFoundClient.generate({ model: DEFAULT_MODEL, contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }),
    ).rejects.toMatchObject({ kind: 'not_found' });

    const rateClient = new GeminiClient({
      apiKey: 'k',
      sdkClient: mockSdk(async () => {
        throw Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 });
      }),
      maxRetries: 0,
      sleep: async () => {},
    });
    await expect(
      rateClient.generate({
        model: DEFAULT_MODEL,
        contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
        allowFallback: false,
      }),
    ).rejects.toMatchObject({ kind: 'quota_exhausted' });
    expect((await rateClient.testConnection()).ok).toBe(false);

    const okClient = new GeminiClient({
      apiKey: 'k',
      sdkClient: mockSdk(async () => ({ text: 'OK', candidates: [] })),
    });
    expect(await okClient.testConnection()).toEqual({ ok: true, modelUsed: DEFAULT_MODEL });
  });

  it('MediaTransport handles multi-chunk base64, SHA/fingerprint, ephemeral upload, FAILED state, and expired URI', async () => {
    const big = new Uint8Array(70_000).map((_, i) => i % 256);
    expect(bytesToBase64(big).length).toBeGreaterThan(90_000);

    const blob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/mp4' });
    const fp1 = await computeBlobFingerprint(blob);
    const fp2 = await computeBlobFingerprint(blob);
    expect(fp1).toBe(fp2);

    const fs = new InMemoryVirtualFS();
    await fs.putCachedFileUri({
      vaultPath: 'assets/exp.m4a',
      fileHash: fp1,
      fileName: 'files/old',
      fileUri: 'u-old',
      mimeType: 'audio/mp4',
      expiresAt: '2020-01-01T00:00:00Z', // expired
    });

    const filesApi: FilesApiClient = {
      uploadFile: vi.fn(async (_b, mime) => ({
        name: 'files/fresh',
        uri: 'https://example.com/files/fresh',
        state: 'ACTIVE',
        mimeType: mime,
      })),
      getFile: vi.fn(),
    };

    const transport = new MediaTransport(fs, filesApi, { inlineLimitBytes: 1 });
    const res = await transport.prepareVaultMedia('assets/exp.m4a', blob, 'audio/mp4');
    expect(res.cacheHit).toBe(false);
    expect(res.part.fileData?.fileUri).toContain('files/fresh');

    const eph = await transport.prepareEphemeralBlob(blob, 'audio/mp4');
    expect(eph.transport).toBe('files_api');

    const failingApi: FilesApiClient = {
      uploadFile: vi.fn(async () => ({ name: 'files/bad', uri: '', state: 'FAILED', mimeType: 'audio/mp4' })),
      getFile: vi.fn(),
    };
    await expect(
      new MediaTransport(fs, failingApi, { inlineLimitBytes: 1 }).prepareEphemeralBlob(blob, 'audio/mp4'),
    ).rejects.toThrow(/failed/i);

    const timeoutApi: FilesApiClient = {
      uploadFile: vi.fn(async () => ({ name: 'files/slow', uri: '', state: 'PROCESSING', mimeType: 'audio/mp4' })),
      getFile: vi.fn(async () => ({ name: 'files/slow', uri: '', state: 'PROCESSING', mimeType: 'audio/mp4' })),
    };
    await expect(
      new MediaTransport(fs, timeoutApi, {
        inlineLimitBytes: 1,
        maxPollAttempts: 2,
        pollIntervalMs: 0,
        sleep: async () => {},
      }).prepareEphemeralBlob(blob, 'audio/mp4'),
    ).rejects.toThrow(/timed out/i);
  });

  it('harness stops cleanly at maxTurns and organize handles empty inbox & thrown API errors', async () => {
    const fs = new InMemoryVirtualFS();
    await ensureVaultInitialized(fs);

    const loopingModel: ModelClient = {
      generate: vi.fn(async (): Promise<GenerateResponse> => ({
        text: '',
        functionCalls: [{ name: 'list_files', args: { path: '' } }],
        rawCandidateParts: [],
        modelUsed: DEFAULT_MODEL,
        fallbackUsed: false,
      })),
    };

    const loopRes = await runAgentHarness(loopingModel, {
      mode: 'ask',
      maxTurns: 2,
      systemInstruction: 'test',
      initialParts: [{ text: 'loop' }],
      fs,
      toolkit: createVaultToolkit(fs),
      mediaTransport: new MediaTransport(fs, noopFilesApi),
    });
    expect(loopRes.trace.turns).toBe(2);
    expect(loopRes.trace.errors.some((e) => e.includes('max turns'))).toBe(true);

    // Empty inbox early return
    const emptyOrg = await runOrganizeMode({
      fs,
      modelClient: loopingModel,
      mediaTransport: new MediaTransport(fs, noopFilesApi),
    });
    expect(emptyOrg.processedCount).toBe(0);
    expect(emptyOrg.trace).toBeNull();

    // Thrown API error marks pending bundle failed and keeps it intact
    const b = await saveCaptureBundle(fs, { text: 'Stay safe' });
    const failingModel: ModelClient = {
      generate: vi.fn(async () => {
        throw new Error('Boom network');
      }),
    };
    const errOrg = await runOrganizeMode({
      fs,
      modelClient: failingModel,
      mediaTransport: new MediaTransport(fs, noopFilesApi),
    });
    expect(errOrg.failedCount).toBe(1);
    expect(errOrg.error).toContain('Boom network');
    expect((await fs.getBundle(b.id))?.status).toBe('failed');
    expect(await fs.exists(b.inboxPath)).toBe(true);
    expect(await fs.readText(VAULT_META_FILES.LOG)).toContain('organize FAILED');

    // rebuildVaultIndexMd handles empty vault cleanly
    const idx = await rebuildVaultIndexMd(fs);
    expect(idx).toContain('# Vault Index');
  });

  it('Ask & Command cover empty inputs, direct 3-file move threshold, partial execution failure, and hallucinated sources', async () => {
    const fs = new InMemoryVirtualFS();
    const index = new SearchIndex();
    await ensureVaultInitialized(fs);

    await expect(
      runAskMode({}, { fs, searchIndex: index, modelClient: { generate: vi.fn() }, mediaTransport: new MediaTransport(fs, noopFilesApi) }),
    ).rejects.toThrow(/requires/i);

    await expect(
      runCommandMode({}, { fs, searchIndex: index, modelClient: { generate: vi.fn() }, mediaTransport: new MediaTransport(fs, noopFilesApi) }),
    ).rejects.toThrow(/requires/i);

    // Ask non-JSON free-text fallback + hallucinated source path filtered out
    const freeAsk = await runAskMode(
      { textQuery: 'anything' },
      {
        fs,
        searchIndex: index,
        modelClient: {
          generate: vi.fn(async () => ({
            text: 'Plain answer text without JSON.',
            functionCalls: [],
            rawCandidateParts: [],
            modelUsed: DEFAULT_MODEL,
            fallbackUsed: false,
          })),
        },
        mediaTransport: new MediaTransport(fs, noopFilesApi),
      },
    );
    expect(freeAsk.answer).toBe('Plain answer text without JSON.');
    expect(freeAsk.sources).toEqual([]);

    // Moving EXACTLY 3 files inside existing folders runs directly (no preview required!)
    const md = serializeCompanionNote({
      frontmatter: {
        title: 'T',
        date: '2026-12-22',
        type: 'note',
        folder: 'Notes',
        languages: ['en'],
        tags: [],
        summary: 's',
        visual_description: '',
        visible_text: '',
        audio_topics: [],
        key_quotes: [],
        keywords: [],
        entities: [],
        raw_media: [],
      },
      embeds: [],
      rawNote: 'r',
      aiUnderstanding: '',
      actionItems: [],
    });
    await fs.writeText('Notes/1.md', md);
    await fs.writeText('Notes/2.md', md);
    await fs.writeText('Notes/3.md', md);

    let turn = 0;
    const threeMoveRes = await runCommandMode(
      { textCommand: 'Move 3 notes to Projects' },
      {
        fs,
        searchIndex: index,
        modelClient: {
          generate: vi.fn(async () => {
            turn += 1;
            if (turn === 1) {
              return {
                text: '',
                functionCalls: [
                  { name: 'move_file', args: { src: 'Notes/1.md', dest: 'Projects/1.md' } },
                  { name: 'move_file', args: { src: 'Notes/2.md', dest: 'Projects/2.md' } },
                  { name: 'move_file', args: { src: 'Notes/3.md', dest: 'Projects/3.md' } },
                ],
                rawCandidateParts: [],
                modelUsed: DEFAULT_MODEL,
                fallbackUsed: false,
              };
            }
            return {
              text: '```json\n{"interpretedCommand":"Move 3","summary":"Moved 3 files."}\n```',
              functionCalls: [],
              rawCandidateParts: [],
              modelUsed: DEFAULT_MODEL,
              fallbackUsed: false,
            };
          }),
        },
        mediaTransport: new MediaTransport(fs, noopFilesApi),
      },
    );
    expect(threeMoveRes.status).toBe('executed');
    expect(threeMoveRes.execution?.appliedCount).toBe(3);

    // Partial failure reporting in executeActionPlan
    const partial = await executeActionPlan(fs, {
      id: 'p_partial',
      summary: 'Partial test',
      commandText: 'test',
      requiresConfirmation: true,
      confirmationReasons: [],
      operations: [
        { kind: 'move_file', src: 'Notes/missing.md', dest: 'Projects/missing.md' },
        { kind: 'update_rules', ruleText: 'Valid rule survives partial fail.' },
      ],
      affectedFiles: ['Notes/missing.md', VAULT_META_FILES.RULES],
      newTopLevelFolders: [],
      warnings: [],
      createdAt: new Date().toISOString(),
    });
    expect(partial.appliedCount).toBe(1);
    expect(partial.failed).toHaveLength(1);
    expect(partial.rulesUpdated).toBe(true);
  });
});
