import type { WebSocket } from 'ws';
import { CLOSE, envelope, type ErrorCode } from '../protocol/protocol.js';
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

function strike(s: Session | undefined, role: 'agent' | 'operator', ws: WebSocket): boolean {
  if (!s) return false;
  const count = role === 'agent' ? ++s.agentStrikes : ++s.operatorStrikes;
  if (count >= config.maxStrikes) {
    log.warn('protocol_violation_close', { sid: sid(s.id), role, strikes: count });
    ws.close(CLOSE.PROTOCOL_VIOLATION, 'too many invalid messages');
    return true;
  }
  return false;
}

/* ------------------------------------------------------------------ agent */

export interface AgentCtx { sessionId: string | null; }
export interface OperatorCtx { sessionId: string | null; }

export function handleAgentMessage(
  sessions: SessionManager, ws: WebSocket, ctx: AgentCtx, raw: string,
): void {
  let json: unknown;
  try { json = JSON.parse(raw); } catch {
    sendError(ws, 'INVALID_PAYLOAD', 'not valid JSON');
    strike(sessions.get(ctx.sessionId ?? undefined), 'agent', ws);
    return;
  }
  const parsed = parseMessage(json, AGENT_TYPES);
  if (!parsed.ok) {
    log.warn('invalid_message', { sid: sid(ctx.sessionId), code: parsed.code, message: parsed.message });
    sendError(ws, parsed.code, parsed.message, { requestId: parsed.requestId });
    strike(sessions.get(ctx.sessionId ?? undefined), 'agent', ws);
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
    strike(s, 'agent', ws);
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
        return;
      }
      send(s.operatorSocket, envelope('state', { ...p, remainingMs: s.remainingMs }, { sessionId: s.id }));
      return;
    }
    case 'ack':
    case 'screen_frame':
    case 'auto_type_progress': {
      send(s.operatorSocket, envelope(parsed.type as 'ack', parsed.payload, { sessionId: s.id, requestId: parsed.requestId }));
      return;
    }
  }
}

/* --------------------------------------------------------------- operator */

export function handleOperatorMessage(
  sessions: SessionManager,
  ws: WebSocket,
  ctx: OperatorCtx,
  raw: string,
  onAuthenticated: (s: Session) => void,
  tokenEqualsFn: (expected: string | null | undefined, actual: string | null | undefined) => boolean,
): void {
  let json: unknown;
  try { json = JSON.parse(raw); } catch {
    sendError(ws, 'INVALID_PAYLOAD', 'not valid JSON');
    strike(sessions.get(ctx.sessionId ?? undefined), 'operator', ws);
    return;
  }

  const parsed = parseMessage(json, OPERATOR_TYPES);
  if (!parsed.ok) {
    const s = sessions.get(ctx.sessionId ?? undefined);
    log.warn('invalid_message', { sid: sid(ctx.sessionId), code: parsed.code, message: parsed.message });
    sendError(ws, parsed.code, parsed.message, { sessionId: s?.id, requestId: parsed.requestId });
    strike(s, 'operator', ws);
    return;
  }

  if (parsed.type === 'operator_hello') {
    if (ctx.sessionId) { sendError(ws, 'INVALID_PAYLOAD', 'already authenticated'); return; }
    const { sessionId, operatorToken } = parsed.payload as { sessionId: string; operatorToken: string };
    const s = sessions.get(sessionId);
    if (!s) {
      sendError(ws, 'SESSION_NOT_FOUND', 'session gone', { fatal: true });
      ws.close(CLOSE.SESSION_NOT_FOUND, 'session not found');
      return;
    }
    if (!tokenEqualsFn(s.operatorToken, operatorToken)) {
      log.warn('operator_token_rejected', { sid: sid(sessionId) });
      sendError(ws, 'INVALID_TOKEN', 'bad operator token', { fatal: true });
      ws.close(CLOSE.INVALID_TOKEN, 'unauthorized');
      return;
    }
    if (s.isExpired || s.isTerminal) {
      sendError(ws, 'SESSION_EXPIRED', 'session has expired', { fatal: true });
      ws.close(CLOSE.SESSION_EXPIRED, 'expired');
      return;
    }
    ctx.sessionId = s.id;
    onAuthenticated(s);
    return;
  }

  if (!ctx.sessionId) {
    sendError(ws, 'INVALID_TOKEN', 'authenticate with operator_hello first', { fatal: true });
    ws.close(CLOSE.INVALID_TOKEN, 'unauthenticated');
    return;
  }

  const s = sessions.get(ctx.sessionId);
  if (!s) { sendError(ws, 'SESSION_NOT_FOUND', 'session gone', { fatal: true }); ws.close(CLOSE.SESSION_NOT_FOUND); return; }

  // Cross-session isolation: a claimed sessionId must match the bound socket.
  if (parsed.sessionId && parsed.sessionId !== s.id) {
    log.warn('cross_session_attempt', { sid: sid(s.id), claimed: sid(parsed.sessionId) });
    nack(ws, s.id, parsed.requestId, 'SESSION_NOT_FOUND', 'sessionId does not match this socket');
    strike(s, 'operator', ws);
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

  // Input, typing, and screencast start require an ACTIVE session.
  const needsActive =
    parsed.type === 'input' ||
    parsed.type === 'auto_type' ||
    parsed.type === 'auto_type_control' ||
    parsed.type === 'screencast_start';
  if (needsActive && s.state !== 'ACTIVE') {
    nack(ws, s.id, parsed.requestId, 'NOT_ACTIVE', `session is ${s.state}; input rejected`);
    return;
  }

  // Deduplicate replayed requestIds (skip high-frequency mouse moves).
  const isMouseMove = parsed.type === 'input' && (parsed.payload as { action?: string }).action === 'mouse_move';
  if (parsed.requestId && !isMouseMove && s.markSeen(parsed.requestId)) {
    send(ws, envelope('ack', { ok: true, message: 'duplicate ignored' }, { sessionId: s.id, requestId: parsed.requestId }));
    return;
  }

  s.commandCount += 1;
  send(s.agentSocket, envelope(parsed.type as 'input', parsed.payload, {
    sessionId: s.id, requestId: parsed.requestId,
  }));
}
