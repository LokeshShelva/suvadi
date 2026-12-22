import type { Part } from '@google/genai';
import { appendLogEntry, DEFAULT_INDEX_MD } from '../vault/bootstrap';
import { isCompanionNotePath, parseCompanionNote } from '../vault/noteFormat';
import { extractWikilinkTarget, isBinaryExtension, isInsideDir } from '../vault/path';
import type { SearchIndex } from '../vault/searchIndex';
import { createVaultToolkit, type VaultToolkit } from '../vault/tools';
import { VAULT_DIRS, VAULT_META_FILES, type NoteType, type VirtualFS } from '../vault/types';
import { runAgentHarness, wrapUntrustedContent, type ToolInterceptor } from './harness';
import type { MediaTransport } from './mediaTransport';
import { ASK_SYSTEM_PROMPT } from './prompts/ask';
import { DEFAULT_MODEL, REASONING_MODEL, type HarnessTrace, type ModelClient } from './types';

export interface SourceCard {
  path: string;
  title: string;
  date: string;
  type: NoteType;
  folder: string;
  tags: string[];
  summary: string;
  rawNoteSnippet: string;
  rawMediaPaths: string[];
  reInspected: boolean;
  enriched: boolean;
}

export interface AskInput {
  textQuery?: string;
  audioQuery?: Blob;
  audioMimeType?: string;
  escalateToReasoningModel?: boolean;
}

export interface AskResponse {
  interpretedQuery: string;
  answer: string;
  notFound: boolean;
  sources: SourceCard[];
  reInspectedPaths: string[];
  enrichedPaths: string[];
  modelUsed: string;
  fallbackUsed: boolean;
  trace: HarnessTrace;
}

export interface AskOptions {
  fs: VirtualFS;
  searchIndex?: SearchIndex;
  toolkit?: VaultToolkit;
  modelClient: ModelClient;
  mediaTransport: MediaTransport;
  model?: string;
  maxTurns?: number;
  onToolCall?: (name: string, args: Record<string, unknown>, turn: number) => void;
}

interface AskModelPayload {
  interpretedQuery?: string;
  answer?: string;
  notFound?: boolean;
  sourcePaths?: string[];
  enrichedNotes?: string[];
}

function parseAskPayload(finalText: string): AskModelPayload | null {
  const fenced = finalText.match(/```json\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? finalText.trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1)) as AskModelPayload;
  } catch {
    return null;
  }
}

function makeSnippet(text: string, maxLen = 180): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

/**
 * Restricts Ask Mode to read/search + enriching existing Companion Notes only.
 * Blocks moving, archiving, rule edits, or creating brand-new files.
 */
function createAskModeInterceptor(fs: VirtualFS): ToolInterceptor {
  return async (name, args) => {
    if (name === 'move_file' || name === 'archive_file' || name === 'update_rules') {
      return {
        handled: true,
        response: {
          ok: false,
          error: `Tool "${name}" is disabled in Ask Mode. Use Command Mode to move, archive, or update rules.`,
        },
      };
    }

    if (name === 'write_note') {
      const targetPath = typeof args.path === 'string' ? args.path.trim() : '';
      if (!targetPath || !isCompanionNotePath(targetPath) || isInsideDir(targetPath, VAULT_DIRS.ARCHIVE)) {
        return {
          handled: true,
          response: {
            ok: false,
            error: 'Ask Mode may only enrich existing non-archived Companion Notes (.md).',
          },
        };
      }
      const exists = await fs.exists(targetPath);
      if (!exists) {
        return {
          handled: true,
          response: {
            ok: false,
            error: `Cannot create new note "${targetPath}" in Ask Mode. Only existing Companion Notes may be enriched.`,
          },
        };
      }
    }

    return { handled: false };
  };
}

/**
 * Runs Ask Mode across the Vault (text or voice query) with Live Re-Inspection
 * of raw images/audio and safe Metadata Write-Back.
 */
export async function runAskMode(input: AskInput, options: AskOptions): Promise<AskResponse> {
  const textQuery = input.textQuery?.trim() ?? '';
  const hasAudio = Boolean(input.audioQuery && input.audioQuery.size > 0);

  if (!textQuery && !hasAudio) {
    throw new Error('Ask Mode requires a text query or a voice recording.');
  }

  const { fs, searchIndex, modelClient, mediaTransport } = options;
  const toolkit = options.toolkit ?? createVaultToolkit(fs, searchIndex);

  const indexMd = (await fs.exists(VAULT_META_FILES.INDEX))
    ? await fs.readText(VAULT_META_FILES.INDEX)
    : DEFAULT_INDEX_MD;

  const initialParts: Part[] = [];
  if (hasAudio && input.audioQuery) {
    const mimeType = input.audioMimeType ?? (input.audioQuery.type || 'audio/mp4');
    const prepared = await mediaTransport.prepareEphemeralBlob(input.audioQuery, mimeType, 'ask-voice-query');
    initialParts.push({ text: 'The user asked the following question via voice memo (listen directly):' });
    initialParts.push(prepared.part);
  }

  const promptLines = [
    textQuery ? `User question: ${wrapUntrustedContent('user_query', textQuery)}` : 'Answer the spoken question in the attached voice memo.',
    '',
    '## Current _meta/INDEX.md',
    wrapUntrustedContent(VAULT_META_FILES.INDEX, indexMd),
    '',
    'Search the Vault, read candidate Companion Notes, re-inspect raw media via `read_file` if any asked detail is missing from metadata, enrich the Companion Note safely if you find a new useful fact, and finish with the JSON response block.',
  ];
  initialParts.push({ text: promptLines.join('\n') });

  const model =
    options.model ?? (input.escalateToReasoningModel ? REASONING_MODEL : DEFAULT_MODEL);

  const result = await runAgentHarness(modelClient, {
    mode: 'ask',
    model,
    fallbackModel: DEFAULT_MODEL,
    allowFallback: true,
    systemInstruction: ASK_SYSTEM_PROMPT,
    initialParts,
    maxTurns: options.maxTurns ?? 12,
    fs,
    toolkit,
    mediaTransport,
    interceptToolCall: createAskModeInterceptor(fs),
    onToolCall: options.onToolCall,
  });

  const payload = parseAskPayload(result.finalText);

  // Collect every raw binary media path successfully re-inspected via read_file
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
    const wasReInspected = rawMediaPaths.some((mp) => reInspectedSet.has(mp));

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
      reInspected: wasReInspected,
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
  const interpretedQuery = payload?.interpretedQuery?.trim() || textQuery || '(voice query)';

  return {
    interpretedQuery,
    answer,
    notFound,
    sources,
    reInspectedPaths,
    enrichedPaths,
    modelUsed: result.trace.modelUsed,
    fallbackUsed: result.trace.fallbackUsed,
    trace: result.trace,
  };
}
