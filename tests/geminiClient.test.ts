import { describe, expect, it, vi } from 'vitest';
import type { GoogleGenAI } from '@google/genai';
import {
  DEFAULT_MODEL,
  GeminiClient,
  GeminiClientError,
  REASONING_MODEL,
  classifyGeminiError,
} from '../src/agent/geminiClient';

function makeMockSdk(impl: (args: { model: string }) => Promise<unknown>): GoogleGenAI {
  return {
    models: {
      generateContent: vi.fn(impl),
    },
    files: {
      upload: vi.fn(),
      get: vi.fn(),
    },
  } as unknown as GoogleGenAI;
}

describe('GeminiClient', () => {
  it('fails fast without retrying on HTTP 400 API_KEY_INVALID and redacts key', async () => {
    const fakeKey = 'AIzaSySecretTestKey12345';
    const sdk = makeMockSdk(async () => {
      throw new Error(`400 INVALID_ARGUMENT: API key not valid (${fakeKey}) [API_KEY_INVALID]`);
    });
    const client = new GeminiClient({ apiKey: fakeKey, sdkClient: sdk, sleep: async () => {} });

    await expect(
      client.generate({ model: DEFAULT_MODEL, contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }),
    ).rejects.toMatchObject({ kind: 'invalid_key' });

    expect(sdk.models.generateContent).toHaveBeenCalledTimes(1);
    const classified = classifyGeminiError(`400 API_KEY_INVALID ${fakeKey}`, fakeKey);
    expect(classified.kind).toBe('invalid_key');
    expect(classified.message).not.toContain(fakeKey);
    expect(classified.message).toContain('[REDACTED_API_KEY]');
  });

  it('retries transient 503 with exponential backoff and succeeds', async () => {
    const sleeps: number[] = [];
    let calls = 0;
    const sdk = makeMockSdk(async () => {
      calls += 1;
      if (calls === 1) throw Object.assign(new Error('503 Service Unavailable'), { status: 503 });
      return { text: 'ok', candidates: [{ content: { parts: [{ text: 'ok' }] } }] };
    });

    const client = new GeminiClient({
      apiKey: 'test-key',
      sdkClient: sdk,
      maxRetries: 2,
      baseDelayMs: 100,
      random: () => 0,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });

    const res = await client.generate({
      model: DEFAULT_MODEL,
      contents: [{ role: 'user', parts: [{ text: 'ping' }] }],
    });
    expect(res.text).toBe('ok');
    expect(calls).toBe(2);
    expect(sleeps).toEqual([100]);
  });

  it('falls back from gemini-3.8-flash to gemini-3.5-flash-lite on HTTP 429', async () => {
    const seenModels: string[] = [];
    const sdk = makeMockSdk(async ({ model }) => {
      seenModels.push(model);
      if (model === REASONING_MODEL) {
        throw Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 });
      }
      return { text: 'fallback ok', candidates: [{ content: { parts: [{ text: 'fallback ok' }] } }] };
    });

    const client = new GeminiClient({
      apiKey: 'test-key',
      sdkClient: sdk,
      maxRetries: 0,
      sleep: async () => {},
    });

    const res = await client.generate({
      model: REASONING_MODEL,
      contents: [{ role: 'user', parts: [{ text: 'organize' }] }],
    });

    expect(seenModels).toEqual([REASONING_MODEL, DEFAULT_MODEL]);
    expect(res.modelUsed).toBe(DEFAULT_MODEL);
    expect(res.fallbackUsed).toBe(true);
    expect(res.text).toBe('fallback ok');
  });

  it('throws quota_exhausted when both primary and fallback return 429', async () => {
    const sdk = makeMockSdk(async () => {
      throw Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 });
    });
    const client = new GeminiClient({
      apiKey: 'test-key',
      sdkClient: sdk,
      maxRetries: 0,
      sleep: async () => {},
    });

    await expect(
      client.generate({
        model: REASONING_MODEL,
        contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
      }),
    ).rejects.toBeInstanceOf(GeminiClientError);

    try {
      await client.generate({
        model: REASONING_MODEL,
        contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
      });
    } catch (err) {
      expect((err as GeminiClientError).kind).toBe('quota_exhausted');
    }
  });
});
