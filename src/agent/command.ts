import type { Part } from '@google/genai';
import { DEFAULT_INDEX_MD, DEFAULT_RULES_MD } from '../vault/bootstrap';
import type { SearchIndex } from '../vault/searchIndex';
import { createVaultToolkit, type VaultToolkit } from '../vault/tools';
import { VAULT_META_FILES, type VirtualFS } from '../vault/types';
import {
  createDryRunPlanner,
  executeActionPlan,
  type ActionPlanExecutionResult,
  type ActionPlanPreview,
} from './actionPlan';
import { runAgentHarness, wrapUntrustedContent } from './harness';
import type { MediaTransport } from './mediaTransport';
import { COMMAND_SYSTEM_PROMPT, TIDY_FOLDERS_PROMPT } from './prompts/command';
import { DEFAULT_MODEL, REASONING_MODEL, type HarnessTrace, type ModelClient } from './types';

export interface CommandInput {
  textCommand?: string;
  audioCommand?: Blob;
  audioMimeType?: string;
  preset?: 'tidy_folders';
  /** Free-tier U6 option: default Command Mode to gemini-3.5-flash-lite (~500 RPD) instead of gemini-3.8-flash (~20 RPD). */
  preferFastModel?: boolean;
}

export type CommandStatus = 'no_changes' | 'executed' | 'awaiting_confirmation';

export interface CommandRunResult {
  status: CommandStatus;
  interpretedCommand: string;
  summary: string;
  plan: ActionPlanPreview;
  execution?: ActionPlanExecutionResult;
  modelUsed: string;
  fallbackUsed: boolean;
  trace: HarnessTrace;
}

export interface CommandOptions {
  fs: VirtualFS;
  searchIndex?: SearchIndex;
  toolkit?: VaultToolkit;
  modelClient: ModelClient;
  mediaTransport: MediaTransport;
  model?: string;
  maxTurns?: number;
  onToolCall?: (name: string, args: Record<string, unknown>, turn: number) => void;
}

interface CommandModelPayload {
  interpretedCommand?: string;
  summary?: string;
}

function parseCommandPayload(finalText: string): CommandModelPayload | null {
  const fenced = finalText.match(/```json\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? finalText.trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1)) as CommandModelPayload;
  } catch {
    return null;
  }
}

/**
 * Plans and (when below safety thresholds) executes a user organizing command.
 * Bulk/destructive plans (`> 3` files, merge, archive, new/renamed top-level folder, or Tidy Folders)
 * return `awaiting_confirmation` without mutating the Vault.
 */
export async function runCommandMode(input: CommandInput, options: CommandOptions): Promise<CommandRunResult> {
  const isTidyPreset = input.preset === 'tidy_folders';
  const textCommand = isTidyPreset
    ? TIDY_FOLDERS_PROMPT
    : input.textCommand?.trim() ?? '';
  const hasAudio = Boolean(input.audioCommand && input.audioCommand.size > 0);

  if (!textCommand && !hasAudio) {
    throw new Error('Command Mode requires a text command, voice recording, or preset.');
  }

  const { fs, searchIndex, modelClient, mediaTransport } = options;
  const toolkit = options.toolkit ?? createVaultToolkit(fs, searchIndex);

  const rulesMd = (await fs.exists(VAULT_META_FILES.RULES))
    ? await fs.readText(VAULT_META_FILES.RULES)
    : DEFAULT_RULES_MD;
  const indexMd = (await fs.exists(VAULT_META_FILES.INDEX))
    ? await fs.readText(VAULT_META_FILES.INDEX)
    : DEFAULT_INDEX_MD;

  const initialParts: Part[] = [];
  if (hasAudio && input.audioCommand) {
    const mimeType = input.audioMimeType ?? (input.audioCommand.type || 'audio/mp4');
    const prepared = await mediaTransport.prepareEphemeralBlob(input.audioCommand, mimeType, 'command-voice-input');
    initialParts.push({ text: 'The user gave the following organizing command via voice memo (listen directly):' });
    initialParts.push(prepared.part);
  }

  initialParts.push({
    text: [
      textCommand
        ? `User command: ${wrapUntrustedContent('user_command', textCommand)}`
        : 'Plan the organizing command spoken in the attached voice memo.',
      '',
      '## Current _meta/RULES.md',
      rulesMd,
      '',
      '## Current _meta/INDEX.md',
      wrapUntrustedContent(VAULT_META_FILES.INDEX, indexMd),
      '',
      'Inspect matching files first with `list_files`, `search_text`, and `read_file`, then issue your planned mutating tool calls (dry-run intercepted) and end with the JSON summary block.',
    ].join('\n'),
  });

  const planner = await createDryRunPlanner(fs);
  const model =
    options.model ?? (input.preferFastModel ? DEFAULT_MODEL : REASONING_MODEL);

  const result = await runAgentHarness(modelClient, {
    mode: 'command',
    model,
    fallbackModel: DEFAULT_MODEL,
    allowFallback: true,
    systemInstruction: COMMAND_SYSTEM_PROMPT,
    initialParts,
    maxTurns: options.maxTurns ?? 15,
    fs,
    toolkit,
    mediaTransport,
    interceptToolCall: planner.interceptor,
    onToolCall: options.onToolCall,
  });

  const payload = parseCommandPayload(result.finalText);
  const interpretedCommand =
    payload?.interpretedCommand?.trim() || (isTidyPreset ? 'Tidy Folders' : textCommand || '(voice command)');
  const summary =
    payload?.summary?.trim() || result.finalText.trim() || 'No organizing changes proposed.';

  const plan = planner.buildPreview({
    commandText: interpretedCommand,
    summary,
    forceConfirm: isTidyPreset,
  });

  if (plan.operations.length === 0) {
    return {
      status: 'no_changes',
      interpretedCommand,
      summary,
      plan,
      modelUsed: result.trace.modelUsed,
      fallbackUsed: result.trace.fallbackUsed,
      trace: result.trace,
    };
  }

  if (plan.requiresConfirmation) {
    return {
      status: 'awaiting_confirmation',
      interpretedCommand,
      summary,
      plan,
      modelUsed: result.trace.modelUsed,
      fallbackUsed: result.trace.fallbackUsed,
      trace: result.trace,
    };
  }

  // Below threshold (≤ 3 files, no archive/merge/new top-level folder) — apply directly
  const execution = await executeActionPlan(fs, plan, { searchIndex, toolkit });
  return {
    status: 'executed',
    interpretedCommand,
    summary,
    plan,
    execution,
    modelUsed: result.trace.modelUsed,
    fallbackUsed: result.trace.fallbackUsed,
    trace: result.trace,
  };
}
