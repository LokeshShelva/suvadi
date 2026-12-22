import { GoogleGenAI, type Content, type Part, type Tool } from '@google/genai';
import {
  DEFAULT_MODEL,
  REASONING_MODEL,
  type FilesApiClient,
  type GenerateRequest,
  type GenerateResponse,
  type ModelClient,
} from './types';

export type GeminiErrorKind =
  | 'invalid_key'
  | 'rate_limited'
  | 'quota_exhausted'
  | 'transient'
  | 'offline'
  | 'not_found'
  | 'bad_request'
  | 'unknown';

export class GeminiClientError extends Error {
  readonly kind: GeminiErrorKind;
  readonly status?: number;
  readonly model?: string;

  constructor(kind: GeminiErrorKind, message: string, options: { status?: number; model?: string } = {}) {
    super(message);
    this.name = 'GeminiClientError';
    this.kind = kind;
    this.status = options.status;
    this.model = options.model;
  }
}

export interface RetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

export interface GeminiClientOptions extends RetryOptions {
  apiKey: string;
  sdkClient?: GoogleGenAI;
  onLog?: (message: string) => void;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sanitizeMessage(msg: string, apiKey: string): string {
  if (!apiKey) return msg;
  return msg.split(apiKey).join('[REDACTED_API_KEY]');
}

/**
 * Classifies Gemini API errors accurately, including the P0-T2 finding that
 * invalid API keys return HTTP 400 (`INVALID_ARGUMENT` / `API_KEY_INVALID`).
 */
export function classifyGeminiError(err: unknown, apiKey = ''): {
  kind: GeminiErrorKind;
  status?: number;
  message: string;
} {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const message = sanitizeMessage(rawMessage, apiKey);
  const status = extractHttpStatus(err, rawMessage);
  const lower = rawMessage.toLowerCase();

  // Offline / network failure
  if (
    (typeof navigator !== 'undefined' && navigator.onLine === false) ||
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('network request failed')
  ) {
    return { kind: 'offline', status, message };
  }

  // Invalid API key — Gemini returns HTTP 400 INVALID_ARGUMENT / API_KEY_INVALID (verified P0-T2)
  if (
    status === 401 ||
    status === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('invalid api key') ||
    lower.includes('permission_denied')
  ) {
    return { kind: 'invalid_key', status, message };
  }

  // Rate limit / quota
  if (status === 429 || lower.includes('resource_exhausted') || lower.includes('quota') || lower.includes('rate limit')) {
    return { kind: 'rate_limited', status: status ?? 429, message };
  }

  if (status === 404 || lower.includes('not_found') || lower.includes('not found')) {
    return { kind: 'not_found', status: status ?? 404, message };
  }

  if (status === 500 || status === 502 || status === 503 || status === 504 || lower.includes('unavailable') || lower.includes('overloaded')) {
    return { kind: 'transient', status, message };
  }

  if (status === 400 || lower.includes('invalid_argument')) {
    return { kind: 'bad_request', status: status ?? 400, message };
  }

  return { kind: 'unknown', status, message };
}

function extractHttpStatus(err: unknown, message: string): number | undefined {
  if (err && typeof err === 'object') {
    const rec = err as Record<string, unknown>;
    if (typeof rec.status === 'number') return rec.status;
    if (typeof rec.code === 'number') return rec.code;
    if (rec.error && typeof rec.error === 'object') {
      const inner = rec.error as Record<string, unknown>;
      if (typeof inner.code === 'number') return inner.code;
    }
  }
  const match = message.match(/\b(400|401|403|404|429|500|502|503|504)\b/);
  return match ? Number(match[1]) : undefined;
}

export class GeminiClient implements ModelClient, FilesApiClient {
  private readonly apiKey: string;
  private readonly sdk: GoogleGenAI;
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;
  private readonly onLog?: (message: string) => void;

  constructor(options: GeminiClientOptions) {
    this.apiKey = options.apiKey.trim();
    if (!this.apiKey && !options.sdkClient) {
      throw new GeminiClientError('invalid_key', 'Gemini API key is missing. Add one in Settings.');
    }
    this.sdk = options.sdkClient ?? new GoogleGenAI({ apiKey: this.apiKey });
    this.maxRetries = options.maxRetries ?? 2;
    this.baseDelayMs = options.baseDelayMs ?? 800;
    this.maxDelayMs = options.maxDelayMs ?? 8000;
    this.sleep = options.sleep ?? defaultSleep;
    this.random = options.random ?? Math.random;
    this.onLog = options.onLog;
  }

  private async runWithRetry<T>(model: string, fn: () => Promise<T>): Promise<T> {
    let attempt = 0;
    while (true) {
      try {
        return await fn();
      } catch (err) {
        const classified = classifyGeminiError(err, this.apiKey);

        // Fail fast on non-retryable errors (including HTTP 400 API_KEY_INVALID)
        if (
          classified.kind === 'invalid_key' ||
          classified.kind === 'bad_request' ||
          classified.kind === 'not_found' ||
          classified.kind === 'offline' ||
          classified.kind === 'unknown'
        ) {
          throw new GeminiClientError(classified.kind, classified.message, {
            status: classified.status,
            model,
          });
        }

        if (attempt >= this.maxRetries) {
          throw new GeminiClientError(classified.kind, classified.message, {
            status: classified.status,
            model,
          });
        }

        const backoff = Math.min(this.maxDelayMs, this.baseDelayMs * Math.pow(2, attempt));
        const jitter = Math.round(backoff * 0.25 * this.random());
        const waitMs = backoff + jitter;
        this.onLog?.(`Gemini ${classified.kind} on ${model} (attempt ${attempt + 1}); retrying in ${waitMs}ms.`);
        await this.sleep(waitMs);
        attempt += 1;
      }
    }
  }

  private async callModel(model: string, req: GenerateRequest): Promise<Omit<GenerateResponse, 'fallbackUsed'>> {
    const resp = await this.runWithRetry(model, () =>
      this.sdk.models.generateContent({
        model,
        contents: req.contents as Content[],
        config: {
          ...(req.systemInstruction ? { systemInstruction: req.systemInstruction } : {}),
          ...(req.tools && req.tools.length > 0 ? { tools: req.tools as Tool[] } : {}),
          ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
        },
      }),
    );

    const candidateParts: Part[] = resp.candidates?.[0]?.content?.parts ?? [];
    const functionCalls = (resp.functionCalls ?? []).map((fc) => ({
      id: fc.id,
      name: fc.name ?? '',
      args: (fc.args && typeof fc.args === 'object' ? fc.args : {}) as Record<string, unknown>,
    })).filter((fc) => fc.name.length > 0);

    return {
      text: resp.text ?? '',
      functionCalls,
      rawCandidateParts: candidateParts,
      modelUsed: model,
    };
  }

  async generate(req: GenerateRequest): Promise<GenerateResponse> {
    const primaryModel = req.model || DEFAULT_MODEL;
    const allowFallback = req.allowFallback ?? true;
    const fallbackModel = req.fallbackModel ?? DEFAULT_MODEL;

    try {
      const res = await this.callModel(primaryModel, req);
      return { ...res, fallbackUsed: false };
    } catch (err) {
      const isRateLimited = err instanceof GeminiClientError && err.kind === 'rate_limited';
      const canFallback = allowFallback && isRateLimited && primaryModel !== fallbackModel;

      if (!canFallback) {
        if (isRateLimited && (!allowFallback || primaryModel === fallbackModel)) {
          throw new GeminiClientError(
            'quota_exhausted',
            `Gemini rate limit or daily quota reached on ${primaryModel}. Wait a moment or upgrade from Free tier.`,
            { status: 429, model: primaryModel },
          );
        }
        throw err;
      }

      this.onLog?.(`Falling back from ${primaryModel} to ${fallbackModel} due to 429/rate limit.`);
      try {
        const res = await this.callModel(fallbackModel, req);
        return { ...res, fallbackUsed: true };
      } catch (fallbackErr) {
        if (fallbackErr instanceof GeminiClientError && fallbackErr.kind === 'rate_limited') {
          throw new GeminiClientError(
            'quota_exhausted',
            `Rate limit reached on both ${primaryModel} and ${fallbackModel}. Please wait and retry.`,
            { status: 429, model: fallbackModel },
          );
        }
        throw fallbackErr;
      }
    }
  }

  async uploadFile(
    blob: Blob,
    mimeType: string,
    displayName?: string,
  ): Promise<{ name: string; uri: string; state: string; mimeType: string }> {
    const uploaded = await this.sdk.files.upload({
      file: blob,
      config: {
        mimeType,
        ...(displayName ? { displayName } : {}),
      },
    });
    return {
      name: uploaded.name ?? '',
      uri: uploaded.uri ?? '',
      state: String(uploaded.state ?? 'PROCESSING'),
      mimeType: uploaded.mimeType ?? mimeType,
    };
  }

  async getFile(name: string): Promise<{ name: string; uri: string; state: string; mimeType: string }> {
    const fetched = await this.sdk.files.get({ name });
    return {
      name: fetched.name ?? name,
      uri: fetched.uri ?? '',
      state: String(fetched.state ?? 'PROCESSING'),
      mimeType: fetched.mimeType ?? 'application/octet-stream',
    };
  }

  /**
   * Quick connectivity probe used by Settings -> Test Connection.
   */
  async testConnection(): Promise<{ ok: true; modelUsed: string } | { ok: false; error: string }> {
    try {
      const res = await this.generate({
        model: DEFAULT_MODEL,
        contents: [{ role: 'user', parts: [{ text: 'Reply with OK.' }] }],
        allowFallback: false,
      });
      return { ok: true, modelUsed: res.modelUsed };
    } catch (err) {
      const message = err instanceof Error ? sanitizeMessage(err.message, this.apiKey) : String(err);
      return { ok: false, error: message };
    }
  }
}

export { DEFAULT_MODEL, REASONING_MODEL };
