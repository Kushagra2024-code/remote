import type { WebSocket } from 'ws';
import type { SessionState } from '../protocol/protocol.js';
import { canTransition, IllegalTransitionError, TERMINAL } from './stateMachine.js';
import { SessionBuckets } from '../security/rateLimiter.js';

export interface TargetInfo {
  hostname: string;
  os: string;
  screen: { width: number; height: number };
  agentVersion: string;
}

const SEEN_LIMIT = 500;

export class Session {
  state: SessionState = 'CONNECTING';
  operatorToken: string | null = null;
  agentSocket: WebSocket | null = null;
  operatorSocket: WebSocket | null = null;
  lastAgentHeartbeat: number;
  lastOperatorHeartbeat = 0;
  agentDisconnectedAt: number | null = null;
  operatorDisconnectedAt: number | null = null;
  commandCount = 0;
  agentStrikes = 0;
  operatorStrikes = 0;
  readonly buckets: SessionBuckets;
  private seen: string[] = [];
  private seenSet = new Set<string>();

  constructor(
    readonly id: string,
    public pairingCode: string | null,
    readonly agentToken: string,
    readonly target: TargetInfo,
    readonly createdAt: number,
    readonly expiresAt: number,
    readonly pairingCodeExpiresAt: number,
  ) {
    this.lastAgentHeartbeat = createdAt;
    this.buckets = new SessionBuckets(createdAt);
  }

  get remainingMs(): number {
    return Math.max(0, this.expiresAt - Date.now());
  }

  get isExpired(): boolean {
    return Date.now() >= this.expiresAt;
  }

  get isTerminal(): boolean {
    return TERMINAL.has(this.state);
  }

  transition(to: SessionState): void {
    if (this.state === to) return;
    if (!canTransition(this.state, to)) throw new IllegalTransitionError(this.state, to);
    this.state = to;
  }

  /** Returns true if this requestId has been seen before (duplicate). */
  markSeen(requestId: string): boolean {
    if (this.seenSet.has(requestId)) return true;
    this.seenSet.add(requestId);
    this.seen.push(requestId);
    if (this.seen.length > SEEN_LIMIT) {
      const dropped = this.seen.shift()!;
      this.seenSet.delete(dropped);
    }
    return false;
  }

  snapshot() {
    return {
      sessionId: this.id,
      state: this.state,
      createdAt: new Date(this.createdAt).toISOString(),
      expiresAt: new Date(this.expiresAt).toISOString(),
      remainingMs: this.remainingMs,
      agentConnected: this.agentSocket !== null,
      operatorConnected: this.operatorSocket !== null,
      lastAgentHeartbeatMs: Date.now() - this.lastAgentHeartbeat,
      target: this.target,
    };
  }
}
