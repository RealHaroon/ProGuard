import type { GenerateContentParameters, GenerateContentResponse, GoogleGenAI } from '@google/genai';

export interface ParsedGeminiError {
  status: number;
  message: string;
  retryable: boolean;
}

export const PRIMARY_GEMINI_MODEL = 'gemini-4-hydrogen';
export const FALLBACK_GEMINI_MODEL = 'gemini-3.1-flash-lite';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function extractGeminiErrorInfo(err: unknown): ParsedGeminiError {
  const raw = err instanceof Error ? err.message : String(err || 'Unknown AI service error');
  let code = 500;
  let apiStatus = '';
  let detailMsg = raw;

  // @google/genai often passes JSON strings as err.message
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as {
        error?: { code?: number; message?: string; status?: string };
        code?: number;
        message?: string;
        status?: string;
      };
      const inner = parsed.error || parsed;
      if (typeof inner.code === 'number') code = inner.code;
      if (typeof inner.status === 'string') apiStatus = inner.status;
      if (typeof inner.message === 'string' && inner.message.trim()) {
        detailMsg = inner.message.trim();
      }
    } catch {
      // Keep raw string when non-JSON
    }
  } else {
    const anyErr = err as { status?: number; code?: number } | undefined;
    if (typeof anyErr?.status === 'number') code = anyErr.status;
    else if (typeof anyErr?.code === 'number') code = anyErr.code;
  }

  const lower = `${detailMsg} ${apiStatus} ${raw}`.toLowerCase();
  const is503 =
    code === 503 ||
    apiStatus === 'UNAVAILABLE' ||
    lower.includes('high demand') ||
    lower.includes('unavailable') ||
    lower.includes('503');
  const is429 =
    code === 429 ||
    apiStatus === 'RESOURCE_EXHAUSTED' ||
    lower.includes('rate limit') ||
    lower.includes('quota') ||
    lower.includes('429');
  const isNetworkTransient =
    lower.includes('econnreset') ||
    lower.includes('etimedout') ||
    lower.includes('socket hang up') ||
    lower.includes('fetch failed') ||
    code === 502 ||
    code === 504;

  if (is503) {
    return {
      status: 503,
      message: 'AI model is temporarily experiencing high demand (503). Please wait a few seconds and retry.',
      retryable: true,
    };
  }

  if (is429) {
    return {
      status: 429,
      message: 'AI request rate limit reached (429). Please pause a moment before retrying.',
      retryable: true,
    };
  }

  if (isNetworkTransient) {
    return {
      status: 503,
      message: 'Temporary network interruption reaching the AI service. Please retry.',
      retryable: true,
    };
  }

  if (code === 401 || code === 403 || lower.includes('api key') || lower.includes('permission_denied')) {
    return {
      status: 401,
      message: 'GEMINI_API_KEY is missing or unauthorized on the server.',
      retryable: false,
    };
  }

  return {
    status: code >= 400 && code < 600 ? code : 500,
    message: detailMsg.slice(0, 280),
    retryable: code >= 500,
  };
}

export async function callGeminiWithRetry<T>(
  operation: () => Promise<T>,
  options: { maxAttempts?: number; baseDelayMs?: number; label?: string } = {}
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 750;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      const info = extractGeminiErrorInfo(err);
      if (!info.retryable || attempt >= maxAttempts) {
        throw err;
      }
      const jitterMs = Math.floor(Math.random() * 300);
      const waitMs = Math.round(baseDelayMs * Math.pow(1.85, attempt - 1)) + jitterMs;
      console.warn(
        `[Gemini retry ${attempt}/${maxAttempts}${options.label ? ` · ${options.label}` : ''}] HTTP ${info.status} — waiting ${waitMs}ms`
      );
      await sleep(waitMs);
    }
  }

  throw lastError;
}

export async function generateContentWithFallback(
  ai: GoogleGenAI,
  params: Omit<GenerateContentParameters, 'model'> & { model?: string },
  label?: string
): Promise<GenerateContentResponse> {
  const primaryModel = params.model || PRIMARY_GEMINI_MODEL;
  try {
    return await callGeminiWithRetry(
      () => ai.models.generateContent({ ...params, model: primaryModel }),
      { maxAttempts: 3, baseDelayMs: 700, label: `${label || 'gemini'}:${primaryModel}` }
    );
  } catch (primaryErr) {
    const info = extractGeminiErrorInfo(primaryErr);
    if (!info.retryable || primaryModel === FALLBACK_GEMINI_MODEL) {
      throw primaryErr;
    }
    console.warn(
      `[Gemini failover] ${primaryModel} unavailable (${info.status}) — failing over to ${FALLBACK_GEMINI_MODEL} for ${label || 'request'}`
    );
    return await callGeminiWithRetry(
      () => ai.models.generateContent({ ...params, model: FALLBACK_GEMINI_MODEL }),
      { maxAttempts: 2, baseDelayMs: 700, label: `${label || 'gemini'}:${FALLBACK_GEMINI_MODEL}` }
    );
  }
}
