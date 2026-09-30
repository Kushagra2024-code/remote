import { randomInt } from 'node:crypto';

/** Crockford-style base32 minus I, L, O, U to avoid transcription errors. */
export const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const CODE_LENGTH = 6;

export function newPairingCode(): string {
  let out = '';
  for (let i = 0; i < CODE_LENGTH; i++) out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return out;
}

export function isValidCodeFormat(code: unknown): code is string {
  return typeof code === 'string'
    && code.length === CODE_LENGTH
    && [...code].every((c) => CODE_ALPHABET.includes(c));
}
