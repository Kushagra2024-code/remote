import { z } from 'zod';
import { ALLOWED_KEYS, LIMITS, PROTOCOL_VERSION } from './protocol.js';
import { config } from '../config.js';

const keyEnum = z.enum(ALLOWED_KEYS as [string, ...string[]]);
const button = z.enum(['left', 'right', 'middle']);

/** Control characters other than \n and \t cannot be typed and are stripped. */
export function sanitizeText(text: string): string {
  return [...text].filter((ch) => {
    const c = ch.codePointAt(0)!;
    return c === 0x0a || c === 0x09 || c >= 0x20;
  }).join('');
}

export const inputPayload = z.discriminatedUnion('action', [
  z.object({ action: z.literal('mouse_move'), x: z.number().min(0).max(1), y: z.number().min(0).max(1) }),
  z.object({ action: z.literal('mouse_down'), button, x: z.number().min(0).max(1).optional(), y: z.number().min(0).max(1).optional() }),
  z.object({ action: z.literal('mouse_up'), button, x: z.number().min(0).max(1).optional(), y: z.number().min(0).max(1).optional() }),
  z.object({ action: z.literal('click'), button, count: z.union([z.literal(1), z.literal(2)]).default(1) }),
  z.object({ action: z.literal('scroll'), dx: z.number().min(-10).max(10).default(0), dy: z.number().min(-10).max(10).default(0) }),
  z.object({ action: z.literal('key_down'), key: keyEnum }),
  z.object({ action: z.literal('key_up'), key: keyEnum }),
  z.object({ action: z.literal('key_tap'), key: keyEnum, modifiers: z.array(keyEnum).max(4).default([]) }),
  z.object({ action: z.literal('type_text'), text: z.string().min(1).max(LIMITS.MAX_TYPE_TEXT_LENGTH).transform(sanitizeText).pipe(z.string().min(1)) }),
]);

export const autoTypePayload = z.object({
  text: z.string().min(1).max(config.maxTextLength).transform(sanitizeText).pipe(z.string().min(1)),
  charsPerSecond: z.number().int().min(1).max(config.maxCps),
  extraDelayMs: z.number().int().min(0).max(LIMITS.MAX_EXTRA_DELAY_MS).default(0),
  startIndex: z.number().int().min(0).default(0),
});

export const autoTypeControlPayload = z.object({
  action: z.enum(['pause', 'resume', 'stop']),
});

export const agentHelloPayload = z.object({
  agentVersion: z.string().max(32),
  hostname: z.string().min(1).max(128),
  os: z.string().min(1).max(128),
  screen: z.object({ width: z.number().int().positive(), height: z.number().int().positive() }),
  capabilities: z.array(z.string().max(32)).max(16).default([]),
});

export const agentResumePayload = z.object({
  sessionId: z.string().uuid(),
  agentToken: z.string().length(64),
});

export const operatorHelloPayload = z.object({
  sessionId: z.string().uuid(),
  operatorToken: z.string().length(64),
});

export const statePayload = z.object({
  state: z.enum(['IDLE', 'CONNECTING', 'READY', 'ACTIVE', 'PAUSED', 'STOPPED', 'EXPIRED']),
  reason: z.string().max(64).optional(),
  remainingMs: z.number().int().min(0).optional(),
});

export const ackPayload = z.object({
  ok: z.boolean(),
  code: z.string().max(40).optional(),
  message: z.string().max(200).optional(),
  executedAt: z.string().optional(),
});

export const autoTypeProgressPayload = z.object({
  typed: z.number().int().min(0),
  total: z.number().int().min(0),
  skipped: z.number().int().min(0).default(0),
  status: z.enum(['typing', 'paused', 'stopped', 'completed', 'aborted']),
  reason: z.string().max(64).optional(),
});

export const heartbeatPayload = z.object({
  remainingMs: z.number().int().min(0).optional(),
  echoTs: z.string().optional(),
}).default({});

const empty = z.object({}).passthrough().default({});

export const screencastStartPayload = z.object({
  fps: z.number().int().min(1).max(30).default(4),
  quality: z.number().int().min(1).max(95).default(40),
  maxWidth: z.number().int().min(160).max(1920).default(960),
  maxHeight: z.number().int().min(120).max(1080).default(540),
}).default({});

export const screenFramePayload = z.object({
  data: z.string().max(LIMITS.MAX_FRAME_BYTES - 4096),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
}).passthrough();

/** Envelope + per-type payload. Unknown types are rejected by the lookup itself. */
export const envelopeSchema = z.object({
  v: z.literal(PROTOCOL_VERSION),
  type: z.string().max(40),
  sessionId: z.string().uuid().optional(),
  requestId: z.string().max(64).optional(),
  ts: z.string().max(40).optional(),
  payload: z.unknown().optional(),
});

export const PAYLOADS: Record<string, z.ZodTypeAny> = {
  agent_hello: agentHelloPayload,
  agent_resume: agentResumePayload,
  operator_hello: operatorHelloPayload,
  heartbeat: heartbeatPayload,
  session_start: empty,
  session_pause: empty,
  session_resume: empty,
  session_stop: empty,
  auto_type: autoTypePayload,
  auto_type_control: autoTypeControlPayload,
  auto_type_progress: autoTypeProgressPayload,
  input: inputPayload,
  state: statePayload,
  ack: ackPayload,
  screencast_start: screencastStartPayload,
  screencast_stop: empty,
  screen_frame: screenFramePayload,
};

/** Messages an operator socket is permitted to send. */
export const OPERATOR_TYPES = new Set([
  'operator_hello',
  'heartbeat', 'session_start', 'session_pause', 'session_resume', 'session_stop',
  'auto_type', 'auto_type_control', 'input',
  'screencast_start', 'screencast_stop',
]);

/** Messages an agent socket is permitted to send. */
export const AGENT_TYPES = new Set([
  'agent_hello', 'agent_resume', 'heartbeat', 'state', 'ack', 'auto_type_progress', 'screen_frame',
]);

export type ParseResult =
  | { ok: true; type: string; sessionId?: string; requestId?: string; ts?: string; payload: unknown }
  | { ok: false; code: 'INVALID_PAYLOAD' | 'UNKNOWN_TYPE' | 'VERSION_MISMATCH'; message: string; requestId?: string };

export function parseMessage(raw: unknown, allowed: ReadonlySet<string>): ParseResult {
  const env = envelopeSchema.safeParse(raw);
  if (!env.success) {
    const versionIssue = env.error.issues.some((i) => i.path[0] === 'v');
    return {
      ok: false,
      code: versionIssue ? 'VERSION_MISMATCH' : 'INVALID_PAYLOAD',
      message: env.error.issues[0]?.message ?? 'malformed envelope',
    };
  }
  const { type, sessionId, requestId, ts } = env.data;
  if (!allowed.has(type)) {
    return { ok: false, code: 'UNKNOWN_TYPE', message: `type not permitted on this socket: ${type}`, requestId };
  }
  const schema = PAYLOADS[type];
  if (!schema) return { ok: false, code: 'UNKNOWN_TYPE', message: `no schema for ${type}`, requestId };
  const parsed = schema.safeParse(env.data.payload ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false, code: 'INVALID_PAYLOAD', requestId,
      message: `payload.${issue?.path.join('.') || '?'}: ${issue?.message ?? 'invalid'}`,
    };
  }
  return { ok: true, type, sessionId, requestId, ts, payload: parsed.data };
}
