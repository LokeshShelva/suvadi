import type { Content, Part } from '@google/genai';

export const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
export const REASONING_MODEL = 'gemini-3.8-flash';

export type AgentMode = 'organize' | 'ask' | 'command';

export interface ToolCallTrace {
  turn: number;
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
  error?: string;
}

export interface HarnessTrace {
  mode: AgentMode;
  turns: number;
  modelUsed: string;
  fallbackUsed: boolean;
  toolCalls: ToolCallTrace[];
  filesCreated: string[];
  filesUpdated: string[];
  filesMoved: Array<{ src: string; dest: string }>;
  filesArchived: Array<{ src: string; dest: string }>;
  filesEnriched: string[];
  newTopLevelFolders: string[];
  rulesUpdated: boolean;
  errors: string[];
}

export interface GenerateResponse {
  text: string;
  functionCalls: Array<{ id?: string; name: string; args: Record<string, unknown> }>;
  rawCandidateParts: Part[];
  modelUsed: string;
  fallbackUsed: boolean;
}

export interface GenerateRequest {
  model: string;
  systemInstruction?: string;
  contents: Content[];
  tools?: unknown[];
  allowFallback?: boolean;
  fallbackModel?: string;
  temperature?: number;
}

/** Minimal interface implemented by GeminiClient and test doubles. */
export interface ModelClient {
  generate(req: GenerateRequest): Promise<GenerateResponse>;
}

/** Minimal interface for uploading/checking large media via Gemini Files API. */
export interface FilesApiClient {
  uploadFile(blob: Blob, mimeType: string, displayName?: string): Promise<{
    name: string;
    uri: string;
    state: string;
    mimeType: string;
  }>;
  getFile(name: string): Promise<{
    name: string;
    uri: string;
    state: string;
    mimeType: string;
  }>;
}
