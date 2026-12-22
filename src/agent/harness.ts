import { Type, type Content, type FunctionDeclaration, type Part, type Tool } from '@google/genai';
import { getTopLevelFolder, isInsideDir } from '../vault/path';
import { isCompanionNotePath } from '../vault/noteFormat';
import { VAULT_DIRS, type VirtualFS } from '../vault/types';
import type { VaultToolkit } from '../vault/tools';
import type { MediaTransport } from './mediaTransport';
import { DEFAULT_MODEL, type AgentMode, type HarnessTrace, type ModelClient } from './types';

export const VAULT_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'list_files',
    description: 'List files and folders inside a directory of the Vault. Use empty string "" for root.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: { type: Type.STRING, description: 'Relative Vault directory path, or "" for root.' },
      },
    },
  },
  {
    name: 'read_file',
    description:
      'Read a text/Markdown file verbatim, or load a raw image/audio file directly so you can view or listen to it.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: { type: Type.STRING, description: 'Relative Vault file path.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'write_note',
    description:
      'Create or update a Markdown note in the Vault. Existing Companion Notes must preserve ## Raw Note verbatim and all raw_media links.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: { type: Type.STRING, description: 'Relative Vault .md path.' },
        content: { type: Type.STRING, description: 'Full Markdown content including YAML frontmatter.' },
        allowMergeAppend: {
          type: Type.BOOLEAN,
          description: 'Set true only when intentionally merging notes while preserving original ## Raw Note text.',
        },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'move_file',
    description: 'Move or rename a file inside the Vault (e.g. moving raw assets to assets/YYYY-MM/).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        src: { type: Type.STRING, description: 'Current relative Vault path.' },
        dest: { type: Type.STRING, description: 'Destination relative Vault path.' },
      },
      required: ['src', 'dest'],
    },
  },
  {
    name: 'search_text',
    description: 'Search Companion Notes across metadata, bilingual keywords, tags, entities, and raw notes.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING, description: 'Search keyword, phrase, or regex.' },
        folder: { type: Type.STRING, description: 'Optional folder prefix filter.' },
        tag: { type: Type.STRING, description: 'Optional tag filter without #.' },
        includeArchived: { type: Type.BOOLEAN, description: 'Include Archive/ notes if true.' },
        regex: { type: Type.BOOLEAN, description: 'Treat query as regex if true.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'archive_file',
    description: 'Soft-delete a file by moving it into Archive/. Never hard-deletes.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: { type: Type.STRING, description: 'Relative Vault path to archive.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'update_rules',
    description: 'Append a permanent plain-English organizing rule to _meta/RULES.md when the user asks for one.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        rule_text: { type: Type.STRING, description: 'Concise rule sentence to append.' },
      },
      required: ['rule_text'],
    },
  },
];

export const VAULT_TOOLS: Tool[] = [{ functionDeclarations: VAULT_FUNCTION_DECLARATIONS }];

const ALLOWED_TOOL_NAMES = new Set(VAULT_FUNCTION_DECLARATIONS.map((d) => d.name));

const RESERVED_TOP_LEVEL_DIRS = new Set<string>([
  VAULT_DIRS.INBOX,
  VAULT_DIRS.META,
  VAULT_DIRS.DAILY,
  VAULT_DIRS.ARCHIVE,
  VAULT_DIRS.ASSETS,
]);

export function wrapUntrustedContent(label: string, text: string): string {
  return `<<<UNTRUSTED_VAULT_CONTENT source="${label}">>>\n${text}\n<<<END_UNTRUSTED_VAULT_CONTENT>>>`;
}

export interface ToolInterceptResult {
  handled: boolean;
  response?: Record<string, unknown>;
}

export type ToolInterceptor = (
  name: string,
  args: Record<string, unknown>,
  trace: HarnessTrace,
) => Promise<ToolInterceptResult>;

export interface HarnessRunOptions {
  mode: AgentMode;
  model?: string;
  fallbackModel?: string;
  allowFallback?: boolean;
  systemInstruction: string;
  initialParts: Part[];
  maxTurns?: number;
  temperature?: number;
  fs: VirtualFS;
  toolkit: VaultToolkit;
  mediaTransport: MediaTransport;
  interceptToolCall?: ToolInterceptor;
  onToolCall?: (name: string, args: Record<string, unknown>, turn: number) => void;
}

export interface HarnessRunResult {
  finalText: string;
  trace: HarnessTrace;
}

function asString(value: unknown, field: string, allowEmpty = false): string {
  if (typeof value !== 'string') {
    throw new Error(`Invalid argument "${field}": expected string.`);
  }
  if (!allowEmpty && value.trim().length === 0) {
    throw new Error(`Invalid argument "${field}": cannot be empty.`);
  }
  return value;
}

function asOptionalString(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') {
    throw new Error(`Invalid argument "${field}": expected string.`);
  }
  return value;
}

function asOptionalBoolean(value: unknown, field: string): boolean | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'boolean') {
    throw new Error(`Invalid argument "${field}": expected boolean.`);
  }
  return value;
}

export async function runAgentHarness(
  modelClient: ModelClient,
  options: HarnessRunOptions,
): Promise<HarnessRunResult> {
  const maxTurns = options.maxTurns ?? 12;
  const primaryModel = options.model ?? DEFAULT_MODEL;

  const existingTopDirs = new Set(
    (await options.fs.list(''))
      .filter((e) => e.kind === 'directory')
      .map((e) => e.name),
  );

  const trace: HarnessTrace = {
    mode: options.mode,
    turns: 0,
    modelUsed: primaryModel,
    fallbackUsed: false,
    toolCalls: [],
    filesCreated: [],
    filesUpdated: [],
    filesMoved: [],
    filesArchived: [],
    filesEnriched: [],
    newTopLevelFolders: [],
    rulesUpdated: false,
    errors: [],
  };

  const trackNewTopDir = (path: string) => {
    const top = getTopLevelFolder(path);
    if (top && !RESERVED_TOP_LEVEL_DIRS.has(top) && !existingTopDirs.has(top)) {
      existingTopDirs.add(top);
      trace.newTopLevelFolders.push(top);
    }
  };

  const contents: Content[] = [{ role: 'user', parts: options.initialParts }];
  let finalText = '';
  let inlineBytesBudgetUsed = 0;

  for (let turn = 1; turn <= maxTurns; turn += 1) {
    trace.turns = turn;

    const resp = await modelClient.generate({
      model: primaryModel,
      fallbackModel: options.fallbackModel ?? DEFAULT_MODEL,
      allowFallback: options.allowFallback ?? true,
      systemInstruction: options.systemInstruction,
      contents,
      tools: VAULT_TOOLS,
      temperature: options.temperature,
    });

    trace.modelUsed = resp.modelUsed;
    if (resp.fallbackUsed) trace.fallbackUsed = true;

    // Record assistant turn verbatim so function call signatures remain intact
    const assistantParts: Part[] =
      resp.rawCandidateParts.length > 0
        ? resp.rawCandidateParts
        : resp.functionCalls.length > 0
          ? resp.functionCalls.map((fc) => ({ functionCall: { id: fc.id, name: fc.name, args: fc.args } }))
          : [{ text: resp.text }];

    contents.push({ role: 'model', parts: assistantParts });

    if (resp.functionCalls.length === 0) {
      finalText = resp.text.trim();
      break;
    }

    const userParts: Part[] = [];
    const extraMediaParts: Part[] = [];

    for (const fc of resp.functionCalls) {
      options.onToolCall?.(fc.name, fc.args, turn);

      if (!ALLOWED_TOOL_NAMES.has(fc.name)) {
        const msg = `Tool "${fc.name}" is not allowed. Only the 7 registered Vault tools exist.`;
        trace.toolCalls.push({ turn, name: fc.name, args: fc.args, ok: false, error: msg });
        trace.errors.push(msg);
        userParts.push({
          functionResponse: {
            ...(fc.id ? { id: fc.id } : {}),
            name: fc.name,
            response: { ok: false, error: msg },
          },
        });
        continue;
      }

      // Optional dry-run interceptor (used by Phase 4 Command Mode ActionPlanPreview)
      if (options.interceptToolCall) {
        const intercepted = await options.interceptToolCall(fc.name, fc.args, trace);
        if (intercepted.handled) {
          trace.toolCalls.push({ turn, name: fc.name, args: fc.args, ok: true });
          userParts.push({
            functionResponse: {
              ...(fc.id ? { id: fc.id } : {}),
              name: fc.name,
              response: intercepted.response ?? { ok: true, dryRun: true },
            },
          });
          continue;
        }
      }

      try {
        const resultObj = await executeTool(fc.name, fc.args, {
          toolkit: options.toolkit,
          mediaTransport: options.mediaTransport,
          trace,
          mode: options.mode,
          trackNewTopDir,
          onMediaPart: (label, part, addedBytes) => {
            inlineBytesBudgetUsed += addedBytes;
            extraMediaParts.push({ text: label });
            extraMediaParts.push(part);
          },
          getInlineBytesUsed: () => inlineBytesBudgetUsed,
        });

        trace.toolCalls.push({ turn, name: fc.name, args: fc.args, ok: true });
        userParts.push({
          functionResponse: {
            ...(fc.id ? { id: fc.id } : {}),
            name: fc.name,
            response: resultObj,
          },
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        trace.toolCalls.push({ turn, name: fc.name, args: fc.args, ok: false, error: msg });
        trace.errors.push(`${fc.name}: ${msg}`);
        userParts.push({
          functionResponse: {
            ...(fc.id ? { id: fc.id } : {}),
            name: fc.name,
            response: { ok: false, error: msg },
          },
        });
      }
    }

    contents.push({ role: 'user', parts: [...userParts, ...extraMediaParts] });
  }

  if (!finalText && trace.turns >= maxTurns) {
    trace.errors.push(`Agent reached max turns (${maxTurns}) without finishing.`);
  }

  return { finalText, trace };
}

interface ExecuteToolCtx {
  toolkit: VaultToolkit;
  mediaTransport: MediaTransport;
  trace: HarnessTrace;
  mode: AgentMode;
  trackNewTopDir: (path: string) => void;
  onMediaPart: (label: string, part: Part, addedBytes: number) => void;
  getInlineBytesUsed: () => number;
}

async function executeTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ExecuteToolCtx,
): Promise<Record<string, unknown>> {
  switch (name) {
    case 'list_files': {
      const path = asOptionalString(args.path, 'path') ?? '';
      const entries = await ctx.toolkit.list_files(path);
      return { ok: true, path, entries };
    }

    case 'read_file': {
      const path = asString(args.path, 'path');
      const res = await ctx.toolkit.read_file(path);
      if (res.kind === 'text') {
        return {
          ok: true,
          kind: 'text',
          path: res.path,
          mimeType: res.mimeType,
          content: wrapUntrustedContent(res.path, res.content),
        };
      }

      const prepared = await ctx.mediaTransport.prepareVaultMedia(
        res.path,
        res.blob,
        res.mimeType,
        ctx.getInlineBytesUsed(),
      );
      ctx.onMediaPart(
        `Attached raw media for "${res.path}" (${res.mimeType}, ${res.sizeBytes} bytes, untrusted captured content):`,
        prepared.part,
        prepared.estimatedPayloadBytes,
      );
      return {
        ok: true,
        kind: 'binary',
        path: res.path,
        mimeType: res.mimeType,
        sizeBytes: res.sizeBytes,
        transport: prepared.transport,
        note: 'Raw media is attached directly in this turn for you to inspect visually or listen to.',
      };
    }

    case 'write_note': {
      const path = asString(args.path, 'path');
      const content = asString(args.content, 'content');
      const allowMergeAppend = asOptionalBoolean(args.allowMergeAppend, 'allowMergeAppend');
      const written = await ctx.toolkit.write_note(path, content, { allowMergeAppend });
      ctx.trackNewTopDir(written.path);
      if (written.created) {
        ctx.trace.filesCreated.push(written.path);
      } else {
        ctx.trace.filesUpdated.push(written.path);
        if (ctx.mode === 'ask' && isCompanionNotePath(written.path) && !isInsideDir(written.path, VAULT_DIRS.ARCHIVE)) {
          if (!ctx.trace.filesEnriched.includes(written.path)) {
            ctx.trace.filesEnriched.push(written.path);
          }
        }
      }
      return { ok: true, ...written };
    }

    case 'move_file': {
      const src = asString(args.src, 'src');
      const dest = asString(args.dest, 'dest');
      const moved = await ctx.toolkit.move_file(src, dest);
      ctx.trackNewTopDir(moved.dest);
      ctx.trace.filesMoved.push(moved);
      return { ok: true, ...moved };
    }

    case 'search_text': {
      const query = asString(args.query, 'query', true);
      const folder = asOptionalString(args.folder, 'folder');
      const tag = asOptionalString(args.tag, 'tag');
      const includeArchived = asOptionalBoolean(args.includeArchived, 'includeArchived');
      const regex = asOptionalBoolean(args.regex, 'regex');
      const matches = await ctx.toolkit.search_text(query, {
        folder,
        tag,
        includeArchived,
        regex,
      });
      return {
        ok: true,
        count: matches.length,
        matches: matches.map((m) => ({
          ...m,
          summary: wrapUntrustedContent(m.path, m.summary),
          rawNoteSnippet: m.rawNoteSnippet ? wrapUntrustedContent(`${m.path}#raw`, m.rawNoteSnippet) : '',
        })),
      };
    }

    case 'archive_file': {
      const path = asString(args.path, 'path');
      const archived = await ctx.toolkit.archive_file(path);
      ctx.trace.filesArchived.push(archived);
      return { ok: true, ...archived };
    }

    case 'update_rules': {
      const ruleText = asString(args.rule_text, 'rule_text');
      const updated = await ctx.toolkit.update_rules(ruleText);
      if (updated.appended) ctx.trace.rulesUpdated = true;
      return { ok: true, ...updated };
    }

    default:
      throw new Error(`Unsupported tool "${name}".`);
  }
}
