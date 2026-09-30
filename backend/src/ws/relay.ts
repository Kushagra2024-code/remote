import type { WebSocket } from 'ws';
import { CLOSE, envelope } from '../../../shared/protocol.js';
import type { ErrorCode } from '../../../shared/protocol.js';
import { config } from '../config.js';
import { log, sid } from '../logger.js';
import type { Session } from '../session/Session.js';
import type { SessionManager } from '../session/SessionManager.js';
import { AGENT_TYPES, OPERATOR_TYPES, parseMessage } from '../protocol/schemas.js';
import type { BucketName } from '../security/rateLimiter.js';

export function send(ws: WebSocket | null, msg: unknown): void {
  if (!ws || ws.readyState !== ws.OPEN) return;
  ws.send(JSON.stringify(msg));
}

export function sendError(
  ws: WebSocket | null, code: ErrorCode, message: string,
  opts: { sessionId?: string; requestId?: string; fatal?: boolean } = {},
): void {
  send(ws, envelope('error', { code, message, fatal: opts.fatal ?? false }, opts));
}

function nack(ws: WebSocket | null, sessionId: string, requestId: string | undefined, code: ErrorCode, message: string) {
  if (!requestId) return sendError(ws, code, message, { sessionId });
  send(ws, envelope('ack', { ok: false, code, message }, { sessionId, requestId }));
}

const BUCKET_FOR = (type: string, payload: unknown): BucketName => {
  if (type === 'input') {
    return (payload as { action?: string }).action === 'mouse_move' ? 'mouse_move' : 'input';
  }
  if (type === 'auto_type') return 'auto_type';
  if (type === 'heartbeat') return 'heartbeat';
  return 'control';
};

/** Ends a session cleanly, notifying and closing both sides. */
export function terminate(
  sessions: SessionManager, s: Session, reason: string, closeCode: number,
): void {
  const payload = { state: reason === 'expired' ? 'EXPIRED' : 'STOPPED', reason, remainingMs: 0 };
  send(s.operatorSocket, envelope('state', payload, { sessionId: s.id }));
  send(s.agentSocket, envelope(reason === 'expired' ? 'session_expired' : 'session_stop', { reason }, { sessionId: s.id }));
  setTimeout(() => {
    s.agentSocket?.close(closeCode, reason);
    s.operatorSocket?.close(closeCode, reason);
  }, 50);
  sessions.destroy(s.id, reason);
}

function strike(sessions: SessionManager, s: Session | undefined, ws: WebSocket): boolean {
  if (!s) return false;
  s.strikes += 1;
  if (s.strikes >= config.maxStrikes) {
    log.warn('protocol_violation_close', { sid: sid(s.id), strikes: s.strikes });
    ws.close(CLOSE.PROTOCOL_VIOLATION, 'too many invalid messages');
    return true;
  }
  return false;
}

/* ------------------------------------------------------------------ agent */

export interface AgentCtx { sessionId: string | null; }

export function handleAgentMessage(
  sessions: SessionManager, ws: WebSocket, ctx: AgentCtx, raw: string,
): void {
  let json: unknown;
  try { json = JSON.parse(raw); } catch {
    sendError(ws, 'INVALID_PAYLOAD', 'not valid JSON');
    return;
  }
  const parsed = parseMessage(json, AGENT_TYPES);
  if (!parsed.ok) {
    log.warn('invalid_message', { sid: sid(ctx.sessionId), code: parsed.code, message: parsed.message });
    sendError(ws, parsed.code, parsed.message, { requestId: parsed.requestId });
    strike(sessions, sessions.get(ctx.sessionId ?? undefined), ws);
    return;
  }

  // --- registration -------------------------------------------------------
  if (parsed.type === 'agent_hello') {
    if (ctx.sessionId) { sendError(ws, 'INVALID_PAYLOAD', 'already registered'); return; }
    let s: Session;
    try {
      s = sessions.create(parsed.payload as never);
    } catch {
      sendError(ws, 'INTERNAL_ERROR', 'server at capacity', { fatal: true });
      ws.close(CLOSE.SHUTTING_DOWN, 'capacity');
      return;
    }
    s.agentSocket = ws;
    s.transition('READY');
    ctx.sessionId = s.id;
    send(ws, envelope('session_created', {
      pairingCode: s.pairingCode,
      agentToken: s.agentToken,
      createdAt: new Date(s.createdAt).toISOString(),
      expiresAt: new Date(s.expiresAt).toISOString(),
      heartbeatIntervalMs: config.heartbeatIntervalMs,
    }, { sessionId: s.id }));
    log.info('agent_connected', { sid: sid(s.id) });
    return;
  }

  if (parsed.type === 'agent_resume') {
    const { sessionId, agentToken } = parsed.payload as { sessionId: string; agentToken: string };
    const s = sessions.resumeAgent(sessionId, agentToken);
    if (!s) {
      sendError(ws, 'SESSION_NOT_FOUND', 'session gone or token invalid', { fatal: true });
      ws.close(CLOSE.SESSION_NOT_FOUND, 'resume failed');
      return;
    }
    s.agentSocket?.close(CLOSE.NORMAL, 'replaced by resume');
    s.agentSocket = ws;
    s.agentDisconnectedAt = null;
    s.lastAgentHeartbeat = Date.now();
    // A reconnect never restores ACTIVE: control must be re-authorised.
    if (s.state === 'ACTIVE') s.state = 'PAUSED';
    ctx.sessionId = s.id;
    send(ws, envelope('session_resumed', {
      state: s.state, remainingMs: s.remainingMs,
      expiresAt: new Date(s.expiresAt).toISOString(),
      operatorAttached: s.operatorSocket !== null,
    }, { sessionId: s.id }));
    send(s.operatorSocket, envelope('state', { state: s.state, reason: 'agent_reconnected', remainingMs: s.remainingMs }, { sessionId: s.id }));
    log.info('agent_resumed', { sid: sid(s.id), state: s.state });
    return;
  }

  // --- everything else needs a bound session ------------------------------
  const s = sessions.get(ctx.sessionId ?? undefined);
  if (!s) { sendError(ws, 'SESSION_NOT_FOUND', 'no session bound', { fatal: true }); ws.close(CLOSE.SESSION_NOT_FOUND); return; }
  if (parsed.sessionId && parsed.sessionId !== s.id) {
    log.warn('cross_session_attempt', { sid: sid(s.id), claimed: sid(parsed.sessionId) });
    sendError(ws, 'SESSION_NOT_FOUND', 'sessionId mismatch', { sessionId: s.id });
    strike(sessions, s, ws);
    return;
  }

  switch (parsed.type) {
    case 'heartbeat': {
      s.lastAgentHeartbeat = Date.now();
      send(ws, envelope('heartbeat', { remainingMs: s.remainingMs }, { sessionId: s.id }));
      return;
    }
    case 'state': {
      const p = parsed.payload as { state: Session['state']; reason?: string };
      if (p.state === 'STOPPED' || p.state === 'EXPIRED') {
        log.info('session_stopped_by_agent', { sid: sid(s.id), reason: p.reason });
        send(s.operatorSocket, envelope('state', { ...p, remainingMs: 0 }, { sessionId: s.id }));
        setTimeout(() => {
          s.operatorSocket?.close(p.state === 'EXPIRED' ? CLOSE.SESSION_EXPIRED : CLOSE.STOPPED_BY_TARGET, p.reason ?? 'stopped');
          ws.close(CLOSE.NORMAL, 'stopped');
        }, 50);
        sessions.destroy(s.id, p.reason ?? 'agent_stopped');
        return;
      }
      try { s.transition(p.state); } catch {
        log.warn('agent_illegal_transition', { sid: sid(s.id), from: s.state, to: p.state });
      }
      send(s.operatorSocket, envelope('state', { ...p, remainingMs: s.remainingMs }, { sessionId: s.id }));
      return;
    }
    case 'ack':
    case 'auto_type_progress': {
      send(s.operatorSocket, envelope(parsed.type as 'ack', parsed.payload, { sessionId: s.id, requestId: parsed.requestId }));
      return;
    }
  }
}

/* --------------------------------------------------------------- operator */

export function handleOperatorMessage(
  sessions: SessionManager, ws: WebSocket, sessionId: string, raw: string,
): void {
  let json: unknown;
  try { json = JSON.parse(raw); } catch { sendError(ws, 'INVALID_PAYLOAD', 'not valid JSON'); return; }

  const parsed = parseMessage(json, OPERATOR_TYPES);
  const s = sessions.get(sessionId);
  if (!s) { sendError(ws, 'SESSION_NOT_FOUND', 'session gone', { fatal: true }); ws.close(CLOSE.SESSION_NOT_FOUND); return; }

  if (!parsed.ok) {
    log.warn('invalid_message', { sid: sid(s.id), code: parsed.code, message: parsed.message });
    sendError(ws, parsed.code, parsed.message, { sessionId: s.id, requestId: parsed.requestId });
    strike(sessions, s, ws);
    return;
  }
  // Cross-session isolation: a claimed sessionId must match the bound socket.
  if (parsed.sessionId && parsed.sessionId !== s.id) {
    log.warn('cross_session_attempt', { sid: sid(s.id), claimed: sid(parsed.sessionId) });
    nack(ws, s.id, parsed.requestId, 'SESSION_NOT_FOUND', 'sessionId does not match this socket');
    strike(sessions, s, ws);
    return;
  }

  if (parsed.type === 'heartbeat') {
    s.lastOperatorHeartbeat = Date.now();
    const echoTs = (parsed.payload as { echoTs?: string }).echoTs;
    send(ws, envelope('heartbeat', { remainingMs: s.remainingMs, ...(echoTs ? { echoTs } : {}) }, { sessionId: s.id }));
    return;
  }

  if (!s.buckets.allow(BUCKET_FOR(parsed.type, parsed.payload))) {
    if (parsed.type !== 'input') nack(ws, s.id, parsed.requestId, 'RATE_LIMITED', 'slow down');
    return;
  }

  if (s.isExpired) { terminate(sessions, s, 'expired', CLOSE.SESSION_EXPIRED); return; }
  if (!s.agentSocket) { nack(ws, s.id, parsed.requestId, 'AGENT_UNAVAILABLE', 'target is disconnected'); return; }

  // Input and typing require an ACTIVE session. Control commands do not.
  const needsActive = parsed.type === 'input' || parsed.type === 'auto_type' || parsed.type === 'auto_type_control';
  if (needsActive && s.state !== 'ACTIVE') {
    nack(ws, s.id, parsed.requestId, 'NOT_ACTIVE', `session is ${s.state}; input rejected`);
    return;
  }

  s.commandCount += 1;
  send(s.agentSocket, envelope(parsed.type as 'input', parsed.payload, {
    sessionId: s.id, requestId: parsed.requestId,
  }));
}
