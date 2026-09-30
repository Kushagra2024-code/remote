import { Session, type TargetInfo } from './Session.js';
import { newPairingCode } from '../security/pairingCode.js';
import { newSessionId, newToken, tokenEquals } from '../security/tokens.js';
import { config } from '../config.js';
import { log, sid } from '../logger.js';

export class CapacityError extends Error {}

export class SessionManager {
  private sessions = new Map<string, Session>();
  private byCode = new Map<string, string>();

  get size(): number { return this.sessions.size; }

  create(target: TargetInfo, now = Date.now()): Session {
    if (this.sessions.size >= config.maxSessions) throw new CapacityError('MAX_SESSIONS reached');
    let code = newPairingCode();
    while (this.byCode.has(code)) code = newPairingCode();
    const session = new Session(
      newSessionId(), code, newToken(), target,
      now, now + config.maxSessionMs,
      now + config.pairingCodeTtlMinutes * 60_000,
    );
    this.sessions.set(session.id, session);
    this.byCode.set(code, session.id);
    log.info('session_created', { sid: sid(session.id), hostname: target.hostname, os: target.os });
    return session;
  }

  get(id: string | undefined): Session | undefined {
    if (!id) return undefined;
    return this.sessions.get(id);
  }

  /** Verifies an agent resume attempt. */
  resumeAgent(id: string, agentToken: string): Session | undefined {
    const s = this.sessions.get(id);
    if (!s || !tokenEquals(s.agentToken, agentToken) || s.isExpired || s.isTerminal) return undefined;
    return s;
  }

  /** Single-use pairing-code redemption. */
  redeem(code: string, now = Date.now()):
    | { ok: true; session: Session; operatorToken: string }
    | { ok: false; code: 'CODE_NOT_FOUND' | 'SESSION_EXPIRED' | 'ALREADY_PAIRED' } {
    const id = this.byCode.get(code);
    const s = id ? this.sessions.get(id) : undefined;
    if (!s || s.pairingCode !== code) return { ok: false, code: 'CODE_NOT_FOUND' };
    if (now > s.pairingCodeExpiresAt) { this.expirePairingCode(s); return { ok: false, code: 'CODE_NOT_FOUND' }; }
    if (s.isExpired || s.isTerminal) return { ok: false, code: 'SESSION_EXPIRED' };
    if (s.operatorToken !== null) return { ok: false, code: 'ALREADY_PAIRED' };
    const operatorToken = newToken();
    s.operatorToken = operatorToken;
    this.expirePairingCode(s);          // single use
    log.info('operator_paired', { sid: sid(s.id) });
    return { ok: true, session: s, operatorToken };
  }

  expirePairingCode(s: Session): void {
    if (s.pairingCode) this.byCode.delete(s.pairingCode);
    s.pairingCode = null;
  }

  destroy(id: string, reason: string): void {
    const s = this.sessions.get(id);
    if (!s) return;
    this.expirePairingCode(s);
    this.sessions.delete(id);
    log.info('session_terminated', {
      sid: sid(id), reason,
      durationMs: Date.now() - s.createdAt,
      commandCount: s.commandCount,
    });
  }

  all(): Session[] { return [...this.sessions.values()]; }

  stats() {
    const counts: Record<string, number> = {};
    let agents = 0, operators = 0;
    for (const s of this.sessions.values()) {
      counts[s.state] = (counts[s.state] ?? 0) + 1;
      if (s.agentSocket) agents++;
      if (s.operatorSocket) operators++;
    }
    return { total: this.sessions.size, byState: counts, agents, operators };
  }
}
