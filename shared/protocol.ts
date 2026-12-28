/** Protocol contract shared by frontend and backend. Mirrored in protocol.py. */

export const PROTOCOL_VERSION = 1;

export type SessionState =
  | 'IDLE'
  | 'CONNECTING'
  | 'READY'
  | 'ACTIVE'
  | 'PAUSED'
  | 'STOPPED'
  | 'EXPIRED';

export type MessageType =
  | 'agent_hello'
  | 'session_created'
  | 'agent_resume'
  | 'session_resumed'
  | 'session_attached'
  | 'operator_hello'
  | 'operator_attached'
  | 'operator_detached'
  | 'heartbeat'
  | 'session_start'
  | 'session_pause'
  | 'session_resume'
  | 'session_stop'
  | 'auto_type'
  | 'auto_type_control'
  | 'auto_type_progress'
  | 'input'
  | 'state'
  | 'ack'
  | 'error'
  | 'session_expired'
  | 'screencast_start'
  | 'screencast_stop'
  | 'screen_frame';

export type InputAction =
  | 'mouse_move'
  | 'mouse_down'
  | 'mouse_up'
  | 'click'
  | 'scroll'
  | 'key_down'
  | 'key_up'
  | 'key_tap'
  | 'type_text';

export type ErrorCode =
  | 'INVALID_PAYLOAD'
  | 'UNKNOWN_TYPE'
  | 'VERSION_MISMATCH'
  | 'SESSION_NOT_FOUND'
  | 'SESSION_EXPIRED'
  | 'INVALID_TOKEN'
  | 'ALREADY_PAIRED'
  | 'NOT_ACTIVE'
  | 'RATE_LIMITED'
  | 'UNSUPPORTED_ACTION'
  | 'TEXT_TOO_LONG'
  | 'SPEED_TOO_HIGH'
  | 'AGENT_UNAVAILABLE'
  | 'INTERNAL_ERROR';

export interface Envelope<T = unknown> {
  v: number;
  type: MessageType;
  sessionId?: string;
  requestId?: string;
  ts: string;
  payload: T;
}

/** Close codes used on the WebSocket. */
export const CLOSE = {
  NORMAL: 1000,
  INVALID_TOKEN: 4001,
  SESSION_NOT_FOUND: 4002,
  SESSION_EXPIRED: 4003,
  STOPPED_BY_TARGET: 4004,
  PROTOCOL_VIOLATION: 4005,
  ALREADY_PAIRED: 4006,
  SHUTTING_DOWN: 4009,
} as const;

/** The complete, closed set of remotely-triggerable keys. */
export const ALLOWED_KEYS: readonly string[] = [
  ...'abcdefghijklmnopqrstuvwxyz'.split(''),
  ...'0123456789'.split(''),
  ...Array.from({ length: 12 }, (_, i) => `f${i + 1}`),
  'up', 'down', 'left', 'right',
  'enter', 'tab', 'space', 'backspace', 'delete', 'escape',
  'home', 'end', 'page_up', 'page_down', 'insert',
  'ctrl', 'alt', 'shift', 'cmd',
  'minus', 'equal', 'comma', 'period', 'slash', 'backslash',
  'semicolon', 'quote', 'bracket_left', 'bracket_right', 'grave',
];

export const LIMITS = {
  MAX_TEXT_LENGTH: 10_000,
  MAX_TYPE_TEXT_LENGTH: 500,
  MAX_CPS: 80,
  MAX_EXTRA_DELAY_MS: 1000,
  MAX_FRAME_BYTES: 1024 * 1024,
} as const;

export function envelope<T>(
  type: MessageType,
  payload: T,
  opts: { sessionId?: string; requestId?: string } = {},
): Envelope<T> {
  return {
    v: PROTOCOL_VERSION,
    type,
    ...(opts.sessionId ? { sessionId: opts.sessionId } : {}),
    ...(opts.requestId ? { requestId: opts.requestId } : {}),
    ts: new Date().toISOString(),
    payload,
  };
}
