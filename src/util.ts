import { AbortError, InvalidOptionError, TimeoutError } from './errors';
import type { CommonOptions } from './types';

export const DEFAULT_TIMEOUT = 5000;

export function resolveTimeout(options: CommonOptions): number {
  const t = options.timeout ?? DEFAULT_TIMEOUT;
  if (typeof t !== 'number' || !Number.isFinite(t) || t <= 0) {
    throw new InvalidOptionError(`timeout must be a positive number, got ${String(t)}`);
  }
  return t;
}

export function resolvePort(explicit: number | undefined, fallback: number): number {
  if (explicit === undefined) return fallback;
  if (!Number.isInteger(explicit) || explicit < 1 || explicit > 65535) {
    throw new InvalidOptionError(`port must be an integer from 1 to 65535, got ${String(explicit)}`);
  }
  return explicit;
}

/** Race `promise` against a timeout and an AbortSignal. The promise itself is not cancelled. */
export function raceDeadline<T>(promise: Promise<T>, ms: number, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) return reject(new AbortError({ cause: signal.reason }));
    const onAbort = () => {
      cleanup();
      reject(new AbortError({ cause: signal?.reason }));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new TimeoutError(ms));
    }, ms);
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (v) => {
        cleanup();
        resolve(v);
      },
      (e) => {
        cleanup();
        reject(e);
      },
    );
  });
}

/** Strip Minecraft section-sign formatting codes (`§a`, `§l`, ...). */
export function stripFormatting(text: string): string {
  return text.replace(/§[0-9a-fk-orxA-FK-ORX]/g, '');
}
