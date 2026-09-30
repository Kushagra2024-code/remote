import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

export const newSessionId = (): string => randomUUID();
export const newToken = (): string => randomBytes(32).toString('hex');

/** Constant-time comparison that tolerates length mismatch without throwing. */
export function tokenEquals(a: string | null | undefined, b: string | null | undefined): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) {
    timingSafeEqual(ba, ba);
    return false;
  }
  return timingSafeEqual(ba, bb);
}
