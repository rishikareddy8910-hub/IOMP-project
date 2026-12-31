import { GoogleGenAI } from '@google/genai';
import type { QaFallbackReason } from '../../src/types/repository.ts';

export const GEMINI_QA_MODEL = 'gemini-helium';

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey = '';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim() ?? '';
  if (!apiKey) return null;

  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
      },
    });
    cachedApiKey = apiKey;
  }

  return cachedClient;
}

export interface GroundedModelAnswer {
  answer: string;
  grounded: boolean;
  citations: Array<{
    filePath: string;
    startLine: number;
    endLine: number;
    label: string;
  }>;
}

export type GeminiQaResult =
  | {
      ok: true;
      model: string;
      data: GroundedModelAnswer;
    }
  | {
      ok: false;
      reason: QaFallbackReason;
      notice: string;
    };

const SYSTEM_INSTRUCTION = [
  'You are CodeCompass, a friendly, plain-English code guide for beginners and students.',
  'Answer the user question ONLY using the repository files, extracted symbols, caller lookup results, import relationships, and static flow context provided in the prompt.',
  'Writing style:',
  '1. Start with a short, 1-sentence direct answer in plain, conversational English.',
  '2. Follow with a blank line and brief, scannable bullet points (each starting with "- ") such as "Defined in", "Imported in", "Used in", or "Shared from" instead of one dense paragraph.',
  '3. Avoid unnecessary jargon like "statically invoked", "via module.exports", "AST", or repeating raw boilerplate code when plain English with a file and line reference is clearer.',
  '4. Keep formatting simple: use plain text, line breaks, and "- " bullets only (no HTML or markdown tables).',
  'Grounding rules:',
  '5. Only mention files, functions, classes, line numbers, or behavior that appear directly in the provided context. Never invent or guess facts.',
  '6. If the answer is not in the provided context, start with "I couldn\'t find that in this repository." and briefly explain what you checked, setting "grounded" to false.',
  '7. For repository-wide questions about dependencies, imports, relationships, or architecture, use the RESOLVED REPOSITORY DEPENDENCIES summary to explain which files depend on which (with exact file paths and line numbers) in plain English—do not limit your answer to the user\'s currently open file.',
  '8. Cite every key claim with exact filePath and 1-based startLine/endLine values copied verbatim from the provided context in the "citations" array.',
  '9. When describing how functions call each other, note briefly that this is based on reading the code, not running it.',
].join('\n');

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    answer: {
      type: 'string',
      description: 'Friendly plain-English answer starting with a 1-sentence direct summary, followed by brief "- " bullet points with file paths and line numbers.',
    },
    grounded: {
      type: 'boolean',
      description: 'True if the provided repository context directly answers the question; false if unverified or missing.',
    },
    citations: {
      type: 'array',
      description: 'Exact file paths and 1-based line ranges copied verbatim from the retrieved context.',
      items: {
        type: 'object',
        properties: {
          filePath: { type: 'string' },
          startLine: { type: 'integer' },
          endLine: { type: 'integer' },
          label: { type: 'string' },
        },
        required: ['filePath', 'startLine', 'endLine', 'label'],
      },
    },
  },
  required: ['answer', 'grounded', 'citations'],
} as const;

function classifyGeminiError(err: unknown): { reason: QaFallbackReason; notice: string } {
  const message = err instanceof Error ? err.message : String(err);
  const lower = message.toLowerCase();
  const status =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : NaN;

  if (
    status === 429 ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate limit')
  ) {
    return {
      reason: 'quota_exceeded',
      notice:
        'AI responses are temporarily unavailable because the API limit was reached. Showing Code Search Results from this repository instead.',
    };
  }

  if (
    status === 401 ||
    status === 403 ||
    lower.includes('permission_denied') ||
    lower.includes('api_key_invalid') ||
    lower.includes('invalid api key')
  ) {
    return {
      reason: 'auth_error',
      notice:
        'AI responses are unavailable because the server API key could not be verified. Showing Code Search Results from this repository instead.',
    };
  }

  return {
    reason: 'api_error',
    notice:
      'Could not reach the AI service right now. Showing Code Search Results from this repository instead.',
  };
}

function parseModelJson(raw: string | undefined): GroundedModelAnswer | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  try {
    const parsed = JSON.parse(trimmed) as Partial<GroundedModelAnswer>;
    if (typeof parsed.answer !== 'string' || !parsed.answer.trim()) {
      return null;
    }

    const citations = Array.isArray(parsed.citations)
      ? parsed.citations
          .filter(
            (c): c is GroundedModelAnswer['citations'][number] =>
              typeof c === 'object' &&
              c !== null &&
              typeof c.filePath === 'string' &&
              typeof c.startLine === 'number' &&
              typeof c.endLine === 'number'
          )
          .map((c) => ({
            filePath: c.filePath.trim(),
            startLine: Math.max(1, Math.floor(c.startLine)),
            endLine: Math.max(Math.max(1, Math.floor(c.startLine)), Math.floor(c.endLine)),
            label: typeof c.label === 'string' && c.label.trim() ? c.label.trim() : c.filePath.trim(),
          }))
      : [];

    return {
      answer: parsed.answer.trim(),
      grounded: Boolean(parsed.grounded),
      citations,
    };
  } catch {
    return {
      answer: trimmed,
      grounded: true,
      citations: [],
    };
  }
}

export async function generateGroundedAnswerWithGemini(params: {
  question: string;
  contextText: string;
}): Promise<GeminiQaResult> {
  const ai = getGeminiClient();
  if (!ai) {
    return {
      ok: false,
      reason: 'missing_api_key',
      notice:
        'No server AI key is configured yet. Showing Code Search Results from this repository instead.',
    };
  }

  const prompt = [
    'USER QUESTION:',
    params.question,
    '',
    'RETRIEVED REPOSITORY CONTEXT:',
    params.contextText,
  ].join('\n');

  let lastError: unknown = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const interaction = await ai.interactions.create({
        model: GEMINI_QA_MODEL,
        system_instruction: SYSTEM_INSTRUCTION,
        input: prompt,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: RESPONSE_SCHEMA,
        },
        generation_config: {
          thinking_level: 'low',
        },
        store: false,
      });

      const parsed = parseModelJson(interaction.output_text);
      if (!parsed) {
        throw new Error('Gemini returned an empty response.');
      }

      return {
        ok: true,
        model: GEMINI_QA_MODEL,
        data: parsed,
      };
    } catch (err) {
      lastError = err;
      const status =
        typeof err === 'object' && err !== null && 'status' in err
          ? Number((err as { status?: unknown }).status)
          : NaN;
      const shouldRetry =
        attempt === 0 && (Number.isNaN(status) || status >= 500 || status === 503);
      if (shouldRetry) {
        await new Promise((resolve) => setTimeout(resolve, 450));
        continue;
      }
      break;
    }
  }

  const classified = classifyGeminiError(lastError);
  return {
    ok: false,
    reason: classified.reason,
    notice: classified.notice,
  };
}
