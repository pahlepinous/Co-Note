import { describe, expect, it, vi } from 'vitest';
import {
  AiServiceError,
  callGeminiWithFallback,
  callGeminiWithRetry,
  normalizeGeminiError,
} from '../gemini-client';

describe('gemini-client retry, timeout, and error normalization', () => {
  it('retries transient 503 error and resolves when subsequent attempt succeeds', async () => {
    const op = vi
      .fn<(signal: AbortSignal) => Promise<string>>()
      .mockRejectedValueOnce(
        Object.assign(
          new Error(
            '{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}',
          ),
          { status: 503 },
        ),
      )
      .mockResolvedValueOnce('Jawaban sukses');

    const result = await callGeminiWithRetry(op, {
      maxRetries: 2,
      baseDelayMs: 1,
      timeoutMs: 5000,
    });

    expect(result).toBe('Jawaban sukses');
    expect(op).toHaveBeenCalledTimes(2);
    expect(op.mock.calls[0][0]).toBeInstanceOf(AbortSignal);
  });

  it('normalizes exhausted 503 into AiServiceError(503) without leaking raw JSON', async () => {
    const rawSdkErr = new Error(
      '{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}',
    );
    const op = vi
      .fn<(signal: AbortSignal) => Promise<string>>()
      .mockRejectedValue(rawSdkErr);

    await expect(
      callGeminiWithRetry(op, { maxRetries: 1, baseDelayMs: 1, timeoutMs: 5000 }),
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof AiServiceError &&
        err.status === 503 &&
        err.code === 'AI_UNAVAILABLE' &&
        !err.message.includes('{') &&
        !err.message.includes('UNAVAILABLE')
      );
    });
    expect(op).toHaveBeenCalledTimes(2);
  });

  it('does not retry non-transient 400 error and aborts cleanly on timeout', async () => {
    const badReq = Object.assign(new Error('Invalid argument'), { status: 400 });
    const opBad = vi.fn().mockRejectedValue(badReq);

    await expect(
      callGeminiWithRetry(opBad, { maxRetries: 2, baseDelayMs: 1, timeoutMs: 5000 }),
    ).rejects.toBeInstanceOf(AiServiceError);
    expect(opBad).toHaveBeenCalledTimes(1);

    const slowOp = vi.fn(
      (signal: AbortSignal) =>
        new Promise<string>((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            reject(signal.reason ?? new DOMException('Timeout', 'TimeoutError'));
          });
        }),
    );

    await expect(
      callGeminiWithRetry(slowOp, { maxRetries: 0, baseDelayMs: 1, timeoutMs: 15 }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof AiServiceError && err.status === 504 && err.code === 'AI_TIMEOUT',
    );
  });

  it('maps 429 rate-limit SDK errors cleanly via normalizeGeminiError', () => {
    const err = normalizeGeminiError({ status: 429, message: 'RESOURCE_EXHAUSTED' });
    expect(err).toBeInstanceOf(AiServiceError);
    expect(err.status).toBe(429);
    expect(err.code).toBe('AI_RATE_LIMITED');
  });

  it('falls back immediately to secondary model on 429/503 without falling back on 400', async () => {
    const op = vi.fn(async (model: string) => {
      if (model === 'gemini-4-hydrogen') {
        throw Object.assign(new Error('RESOURCE_EXHAUSTED'), { status: 429 });
      }
      return `ok:${model}`;
    });

    const out = await callGeminiWithFallback(
      ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
      op,
      { maxRetries: 2, baseDelayMs: 1, timeoutMs: 5000 },
    );

    expect(out).toBe('ok:gemini-3.5-flash-lite');
    expect(op).toHaveBeenCalledTimes(2);
    expect(op.mock.calls[0][0]).toBe('gemini-4-hydrogen');
    expect(op.mock.calls[1][0]).toBe('gemini-3.5-flash-lite');

    const badOp = vi.fn(async () => {
      throw Object.assign(new Error('Bad Request'), { status: 400 });
    });
    await expect(
      callGeminiWithFallback(['gemini-4-hydrogen', 'gemini-3.5-flash-lite'], badOp, {
        maxRetries: 1,
        baseDelayMs: 1,
        timeoutMs: 5000,
      }),
    ).rejects.toMatchObject({ status: 502, code: 'AI_UPSTREAM_ERROR' });
    expect(badOp).toHaveBeenCalledTimes(1);
  });

  it('falls back to secondary model on 504 timeout from primary model', async () => {
    const op = vi.fn(async (model: string, signal: AbortSignal) => {
      if (model === 'gemini-4-hydrogen') {
        return await new Promise<string>((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            reject(signal.reason ?? new DOMException('Timeout', 'TimeoutError'));
          });
        });
      }
      return `ok:${model}`;
    });

    const out = await callGeminiWithFallback(
      ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
      op,
      { timeoutMs: 20, totalTimeoutMs: 200, maxRetries: 1, baseDelayMs: 1 },
    );

    expect(out).toBe('ok:gemini-3.5-flash-lite');
    expect(op).toHaveBeenCalledTimes(2);
    expect(op.mock.calls[0][0]).toBe('gemini-4-hydrogen');
    expect(op.mock.calls[1][0]).toBe('gemini-3.5-flash-lite');
  });

  it('bounds combined primary + fallback execution within totalTimeoutMs budget', async () => {
    const op = vi.fn(
      (_model: string, signal: AbortSignal) =>
        new Promise<string>((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            reject(Object.assign(new Error('This model is UNAVAILABLE'), { status: 503 }));
          });
        }),
    );

    const startedAt = Date.now();
    await expect(
      callGeminiWithFallback(['gemini-4-hydrogen', 'gemini-3.5-flash-lite'], op, {
        timeoutMs: 25,
        totalTimeoutMs: 40,
        maxRetries: 2,
        baseDelayMs: 5,
      }),
    ).rejects.toMatchObject({ status: 503, code: 'AI_UNAVAILABLE' });
    expect(Date.now() - startedAt).toBeLessThan(200);
  });
});
