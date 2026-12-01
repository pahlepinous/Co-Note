export class AiServiceError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'AiServiceError';
    this.status = status;
    this.code = code;
  }
}

export interface GeminiRetryOptions {
  timeoutMs?: number;
  maxRetries?: number;
  baseDelayMs?: number;
  totalTimeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 45_000;
const DEFAULT_PRIMARY_FALLBACK_TIMEOUT_MS = 22_000;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_BASE_DELAY_MS = 450;
// Must stay under Vercel maxDuration (60_000ms) and /api/chat LOCK_TTL_MS.
const DEFAULT_FALLBACK_BUDGET_MS = 52_000;

function extractStatusAndMessage(err: unknown): {
  status?: number;
  name: string;
  message: string;
} {
  if (err && typeof err === 'object') {
    const obj = err as { status?: unknown; code?: unknown; name?: unknown; message?: unknown };
    const status =
      typeof obj.status === 'number'
        ? obj.status
        : typeof obj.code === 'number'
          ? obj.code
          : undefined;
    return {
      status,
      name: typeof obj.name === 'string' ? obj.name : '',
      message: typeof obj.message === 'string' ? obj.message : '',
    };
  }
  return { name: '', message: typeof err === 'string' ? err : '' };
}

function isTimeoutSignalError(name: string, message: string): boolean {
  const lower = message.toLowerCase();
  return (
    name === 'TimeoutError' ||
    name === 'AbortError' ||
    name === 'APIConnectionTimeoutError' ||
    lower.includes('timed out') ||
    lower.includes('timeout')
  );
}

/** Classifies upstream Gemini SDK failures into safe, user-facing Indonesian errors. */
function classifyGeminiError(err: unknown): {
  transient: boolean;
  error: AiServiceError;
} {
  if (err instanceof AiServiceError) {
    const transient =
      err.status === 503 ||
      err.status === 429 ||
      err.status === 504 ||
      err.code === 'AI_UNAVAILABLE' ||
      err.code === 'AI_RATE_LIMITED' ||
      err.code === 'AI_TIMEOUT';
    return { transient, error: err };
  }

  const { status, name, message } = extractStatusAndMessage(err);
  if (isTimeoutSignalError(name, message)) {
    return {
      transient: true,
      error: new AiServiceError(
        'Layanan AI terlalu lama merespons. Silakan coba lagi sebentar.',
        504,
        'AI_TIMEOUT',
      ),
    };
  }

  if (
    status === 503 ||
    status === 502 ||
    message.includes('"code":503') ||
    message.includes('UNAVAILABLE') ||
    message.toLowerCase().includes('high demand')
  ) {
    return {
      transient: true,
      error: new AiServiceError(
        'Layanan AI sedang sibuk. Silakan coba lagi dalam beberapa detik.',
        503,
        'AI_UNAVAILABLE',
      ),
    };
  }

  if (
    status === 429 ||
    message.includes('"code":429') ||
    message.includes('RESOURCE_EXHAUSTED')
  ) {
    return {
      transient: true,
      error: new AiServiceError(
        'Batas permintaan AI sementara tercapai. Tunggu beberapa detik lalu coba lagi.',
        429,
        'AI_RATE_LIMITED',
      ),
    };
  }

  return {
    transient: false,
    error: new AiServiceError(
      'Layanan AI gagal memproses permintaan saat ini. Coba lagi sebentar.',
      502,
      'AI_UPSTREAM_ERROR',
    ),
  };
}

export function normalizeGeminiError(err: unknown): AiServiceError {
  return classifyGeminiError(err).error;
}

/** Returns true for transient Gemini 503/429/timeout spikes worth short retrying. */
export function isTransientGeminiError(err: unknown): boolean {
  return classifyGeminiError(err).transient;
}

/**
 * Executes a Gemini SDK operation with a per-attempt AbortSignal timeout,
 * brief jittered retries on transient 503/429 spikes, and sanitized errors.
 */
export async function callGeminiWithRetry<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  options: GeminiRetryOptions = {},
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const deadlineMs =
    typeof options.totalTimeoutMs === 'number' ? Date.now() + options.totalTimeoutMs : null;

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const remainingMs = deadlineMs !== null ? deadlineMs - Date.now() : timeoutMs;
    if (remainingMs <= 0) {
      lastError ??= new AiServiceError(
        'Layanan AI terlalu lama merespons. Silakan coba lagi sebentar.',
        504,
        'AI_TIMEOUT',
      );
      break;
    }

    const signal = AbortSignal.timeout(Math.min(timeoutMs, remainingMs));
    try {
      return await operation(signal);
    } catch (err) {
      lastError = err;
      if (attempt >= maxRetries || !isTransientGeminiError(err)) {
        break;
      }
      const jitter = Math.floor(Math.random() * Math.max(1, Math.floor(baseDelayMs / 3)));
      const delayMs = baseDelayMs * 2 ** attempt + jitter;
      if (deadlineMs !== null && Date.now() + delayMs >= deadlineMs) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  throw normalizeGeminiError(lastError);
}

/**
 * Executes a Gemini operation across fallback models within a bounded deadline
 * when a primary model hits transient 429 quota or 503 availability errors.
 */
export async function callGeminiWithFallback<T>(
  models: ReadonlyArray<string>,
  operation: (model: string, signal: AbortSignal) => Promise<T>,
  options: GeminiRetryOptions = {},
): Promise<T> {
  const uniqueModels = Array.from(new Set(models.map((m) => m.trim()).filter(Boolean)));
  if (uniqueModels.length === 0) {
    throw new AiServiceError('Model AI belum dikonfigurasi di server.', 500, 'AI_CONFIG_ERROR');
  }

  const deadlineMs = Date.now() + (options.totalTimeoutMs ?? DEFAULT_FALLBACK_BUDGET_MS);
  const requestedRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;

  let lastError: unknown;
  for (let i = 0; i < uniqueModels.length; i++) {
    const remainingMs = deadlineMs - Date.now();
    if (remainingMs <= 0) {
      break;
    }
    const model = uniqueModels[i];
    const hasFallback = i < uniqueModels.length - 1;
    try {
      const effectiveTimeoutMs =
        options.timeoutMs ??
        (hasFallback
          ? Math.min(
              DEFAULT_PRIMARY_FALLBACK_TIMEOUT_MS,
              Math.max(1, Math.floor(remainingMs * 0.45)),
            )
          : DEFAULT_TIMEOUT_MS);
      const effectiveOptions: GeminiRetryOptions = {
        ...options,
        timeoutMs: effectiveTimeoutMs,
        totalTimeoutMs: remainingMs,
        maxRetries: hasFallback ? 0 : Math.min(requestedRetries, 1),
      };
      return await callGeminiWithRetry((signal) => operation(model, signal), effectiveOptions);
    } catch (err) {
      lastError = err;
      const normalized = normalizeGeminiError(err);
      if (
        !hasFallback ||
        (normalized.status !== 429 && normalized.status !== 503 && normalized.status !== 504)
      ) {
        throw normalized;
      }
    }
  }

  throw normalizeGeminiError(lastError);
}
