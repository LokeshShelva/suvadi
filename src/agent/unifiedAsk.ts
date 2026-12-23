import type { Part } from '@google/genai';
import { appendLogEntry, DEFAULT_INDEX_MD, DEFAULT_RULES_MD } from '../vault/bootstrap';
import { isCompanionNotePath, parseCompanionNote } from '../vault/noteFormat';
import { extractWikilinkTarget, isBinaryExtension, isInsideDir } from '../vault/path';
import type { SearchIndex } from '../vault/searchIndex';
import { createVaultToolkit, type VaultToolkit } from '../vault/tools';
import { VAULT_DIRS, VAULT_META_FILES, type VirtualFS } from '../vault/types';
import {
  createDryRunPlanner,
  executeActionPlan,
  type ActionPlanExecutionResult,
  type ActionPlanPreview,
} from './actionPlan';
import type { AskResponse, SourceCard } from './ask';
import { runCommandMode, type CommandRunResult } from './command';
import { runAgentHarness, wrapUntrustedContent, type ToolInterceptor } from './harness';
import type { MediaTransport } from './mediaTransport';
import { UNIFIED_ASK_SYSTEM_PROMPT } from './prompts/unifiedAsk';
import { DEFAULT_MODEL, REASONING_MODEL, type ModelClient } from './types';

export interface UnifiedAskInput {
  text?: string;
  audio?: Blob;
  audioMimeType?: string;
  autoEscalateAsk?: boolean;
  preferFastModelForCommands?: boolean;
}

export type UnifiedAskResult =
  | { kind: 'answer'; response: AskResponse }
  | { kind: 'command'; result: CommandRunResult };

interface UnifiedModelPayload {
  intent?: 'question' | 'command';
  interpretedQuery?: string;
  answer?: string;
  notFound?: boolean;
  sourcePaths?: string[];
  enrichedNotes?: string[];
  summary?: string;
}

function parseUnifiedPayload(finalText: string): UnifiedModelPayload | null {
  const fenced = finalText.match(/```json\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? finalText.trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1)) as UnifiedModelPayload;
  } catch {
    return null;
  }
}

function makeSnippet(text: string, maxLen = 180): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

export interface UnifiedAskOptions {
  fs: VirtualFS;
  searchIndex?: SearchIndex;
  toolkit?: VaultToolkit;
  modelClient: ModelClient;
  mediaTransport: MediaTransport;
  maxTurns?: number;
  onToolCall?: (name: string, args: Record<string, unknown>, turn: number) => void;
}

/**
 * Single Ask entry point for Suvadi's one-screen InputBar:
 * - Decides question vs command in one harness run (preserving Free-tier quota).
 * - All Vault-mutating command tools are dry-run intercepted by createDryRunPlanner.
 * - Safe Metadata Write-Back on existing non-archived Companion Notes still works for questions.
 * - Respects both Settings toggles:
 *   - autoEscalateAsk -> initial model (3.8 Flash when ON, Flash-Lite when OFF).
 *   - preferFastModelForCommands -> when a command is detected after starting on Flash-Lite,
 *     re-plans on 3.8 Flash if preferFastModelForCommands is OFF (with 429 fallback).
 */
export async function runUnifiedAsk(
  input: UnifiedAskInput,
  options: UnifiedAskOptions,
): Promise<UnifiedAskResult> {
  const text = input.text?.trim() ?? '';
  const hasAudio = Boolean(input.audio && input.audio.size > 0);
  if (!text && !hasAudio) {
    throw new Error('Ask requires a text query or a voice recording.');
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
  if (hasAudio && input.audio) {
    const mimeType = input.audioMimeType ?? (input.audio.type || 'audio/mp4');
    const prepared = await mediaTransport.prepareEphemeralBlob(input.audio, mimeType, 'ask-voice-input');
    initialParts.push({ text: 'The user sent this voice request (listen directly):' });
    initialParts.push(prepared.part);
  }

  initialParts.push({
    text: [
      text
        ? `User request: ${wrapUntrustedContent('user_request', text)}`
        : 'Handle the spoken request in the attached voice memo.',
      '',
      '## Current _meta/RULES.md',
      rulesMd,
      '',
      '## Current _meta/INDEX.md',
      wrapUntrustedContent(VAULT_META_FILES.INDEX, indexMd),
      '',
      'Decide whether this is a question or an organizing command, inspect Vault files/media as needed, and finish with the JSON block.',
    ].join('\n'),
  });

  const planner = await createDryRunPlanner(fs);
  let sawCommandMutation = false;

  const hybridInterceptor: ToolInterceptor = async (name, args, turn) => {
    if (name === 'move_file' || name === 'archive_file' || name === 'update_rules') {
      sawCommandMutation = true;
      return planner.interceptor(name, args, turn);
    }

    if (name === 'write_note') {
      const targetPath = typeof args.path === 'string' ? args.path.trim() : '';
      const allowMergeAppend = args.allowMergeAppend === true;
      const exists = targetPath ? await fs.exists(targetPath) : false;
      const isSafeEnrich =
        exists &&
        !allowMergeAppend &&
        isCompanionNotePath(targetPath) &&
        !isInsideDir(targetPath, VAULT_DIRS.ARCHIVE) &&
        !sawCommandMutation;

      if (isSafeEnrich) {
        // Allow Ask Mode Metadata Write-Back to execute live on existing non-archived Companion Notes
        return { handled: false };
      }
      sawCommandMutation = true;
      return planner.interceptor(name, args, turn);
    }

    return { handled: false };
  };

  const initialModel = input.autoEscalateAsk ? REASONING_MODEL : DEFAULT_MODEL;
  const result = await runAgentHarness(modelClient, {
    mode: 'ask',
    model: initialModel,
    fallbackModel: DEFAULT_MODEL,
    allowFallback: true,
    systemInstruction: UNIFIED_ASK_SYSTEM_PROMPT,
    initialParts,
    maxTurns: options.maxTurns ?? 15,
    fs,
    toolkit,
    mediaTransport,
    interceptToolCall: hybridInterceptor,
    onToolCall: options.onToolCall,
  });

  const payload = parseUnifiedPayload(result.finalText);
  const isCommand = sawCommandMutation || payload?.intent === 'command';

  if (isCommand) {
    // If we started on Flash-Lite and user wants 3.8 Flash for commands, re-plan via runCommandMode
    if (
      initialModel === DEFAULT_MODEL &&
      !input.preferFastModelForCommands &&
      !result.trace.fallbackUsed
    ) {
      const escalated = await runCommandMode(
        {
          textCommand: text || undefined,
          audioCommand: input.audio,
          audioMimeType: input.audioMimeType,
          preferFastModel: false,
        },
        {
          fs,
          searchIndex,
          toolkit,
          modelClient,
          mediaTransport,
          maxTurns: options.maxTurns ?? 15,
          onToolCall: options.onToolCall,
        },
      );
      return { kind: 'command', result: escalated };
    }

    const interpretedCommand = payload?.interpretedQuery?.trim() || text || '(voice command)';
    const summary =
      payload?.summary?.trim() || payload?.answer?.trim() || result.finalText.trim() || 'No organizing changes proposed.';
    const plan: ActionPlanPreview = planner.buildPreview({
      commandText: interpretedCommand,
      summary,
    });

    if (plan.operations.length === 0) {
      return {
        kind: 'command',
        result: {
          status: 'no_changes',
          interpretedCommand,
          summary,
          plan,
          modelUsed: result.trace.modelUsed,
          fallbackUsed: result.trace.fallbackUsed,
          trace: result.trace,
        },
      };
    }

    if (plan.requiresConfirmation) {
      return {
        kind: 'command',
        result: {
          status: 'awaiting_confirmation',
          interpretedCommand,
          summary,
          plan,
          modelUsed: result.trace.modelUsed,
          fallbackUsed: result.trace.fallbackUsed,
          trace: result.trace,
        },
      };
    }

    const execution: ActionPlanExecutionResult = await executeActionPlan(fs, plan, { searchIndex, toolkit });
    return {
      kind: 'command',
      result: {
        status: 'executed',
        interpretedCommand,
        summary,
        plan,
        execution,
        modelUsed: result.trace.modelUsed,
        fallbackUsed: result.trace.fallbackUsed,
        trace: result.trace,
      },
    };
  }

  // Question response
  const reInspectedSet = new Set<string>();
  for (const tc of result.trace.toolCalls) {
    if (tc.name === 'read_file' && tc.ok && typeof tc.args.path === 'string' && isBinaryExtension(tc.args.path)) {
      reInspectedSet.add(tc.args.path);
    }
  }
  const reInspectedPaths = [...reInspectedSet];
  const enrichedPaths = [...result.trace.filesEnriched];
  const enrichedSet = new Set(enrichedPaths);

  const notFound = payload?.notFound ?? false;
  const candidatePaths = notFound
    ? []
    : [...new Set((payload?.sourcePaths ?? []).filter((p) => typeof p === 'string' && p.trim().length > 0))];

  const sources: SourceCard[] = [];
  for (const notePath of candidatePaths) {
    if (!(await fs.exists(notePath)) || !isCompanionNotePath(notePath)) continue;
    const md = await fs.readText(notePath);
    const parsed = parseCompanionNote(md);
    const fm = parsed.frontmatter;
    const rawMediaPaths = fm.raw_media.map((m) => extractWikilinkTarget(m));
    sources.push({
      path: notePath,
      title: fm.title || notePath.split('/').pop()?.replace(/\.md$/i, '') || notePath,
      date: fm.date,
      type: fm.type,
      folder: fm.folder,
      tags: fm.tags,
      summary: fm.summary,
      rawNoteSnippet: makeSnippet(parsed.rawNote),
      rawMediaPaths,
      reInspected: rawMediaPaths.some((mp) => reInspectedSet.has(mp)),
      enriched: enrichedSet.has(notePath),
    });
  }

  if (enrichedPaths.length > 0) {
    await appendLogEntry(
      fs,
      `ask (${result.trace.modelUsed}${result.trace.fallbackUsed ? ', fallback' : ''}) enriched metadata: ${enrichedPaths.join(', ')}`,
    );
  }

  const answer = payload?.answer?.trim() || result.finalText.trim() || 'No matching information was found in your Vault.';
  const interpretedQuery = payload?.interpretedQuery?.trim() || text || '(voice query)';

  return {
    kind: 'answer',
    response: {
      interpretedQuery,
      answer,
      notFound,
      sources,
      reInspectedPaths,
      enrichedPaths,
      modelUsed: result.trace.modelUsed,
      fallbackUsed: result.trace.fallbackUsed,
      trace: result.trace,
    },
  };
}
