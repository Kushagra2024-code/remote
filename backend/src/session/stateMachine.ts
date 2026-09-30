import type { SessionState } from '../../../shared/protocol.js';

export const STATES: SessionState[] = [
  'IDLE', 'CONNECTING', 'READY', 'ACTIVE', 'PAUSED', 'STOPPED', 'EXPIRED',
];

export const TERMINAL: ReadonlySet<SessionState> = new Set<SessionState>(['STOPPED', 'EXPIRED']);

/** The complete set of legal transitions. Anything absent here is illegal. */
const LEGAL: Record<SessionState, ReadonlySet<SessionState>> = {
  IDLE:       new Set<SessionState>(['CONNECTING']),
  // A reconnect resumes an existing session directly into PAUSED:
  // control is never restored automatically across a network gap.
  CONNECTING: new Set<SessionState>(['READY', 'IDLE', 'PAUSED']),
  READY:      new Set<SessionState>(['ACTIVE', 'STOPPED', 'EXPIRED', 'CONNECTING']),
  ACTIVE:     new Set<SessionState>(['PAUSED', 'STOPPED', 'EXPIRED', 'CONNECTING']),
  PAUSED:     new Set<SessionState>(['ACTIVE', 'STOPPED', 'EXPIRED', 'CONNECTING']),
  STOPPED:    new Set<SessionState>([]),
  EXPIRED:    new Set<SessionState>([]),
};

export function canTransition(from: SessionState, to: SessionState): boolean {
  return LEGAL[from]?.has(to) ?? false;
}

export class IllegalTransitionError extends Error {
  constructor(public from: SessionState, public to: SessionState) {
    super(`illegal transition ${from} -> ${to}`);
  }
}
