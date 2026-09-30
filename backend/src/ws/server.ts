import type { Server as HttpServer, IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { CLOSE, envelope, LIMITS } from '../../../shared/protocol.js';
import { config } from '../config.js';
import { log, sid } from '../logger.js';
import type { SessionManager } from '../session/SessionManager.js';
import { tokenEquals } from '../security/tokens.js';
import { handleAgentMessage, handleOperatorMessage, send, type AgentCtx } from './relay.js';

function originAllowed(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (config.allowedOrigins.length === 0) return true;   // dev default
  if (!origin) return true;                              // non-browser client (the agent)
  return config.allowedOrigins.includes(origin);
}

export function attachWebSocket(server: HttpServer, sessions: SessionManager) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: LIMITS.MAX_FRAME_BYTES });

  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const reject = (code: number, msg: string) => {
      socket.write(`HTTP/1.1 ${code} ${msg}\r\n\r\n`);
      socket.destroy();
    };

    if (!originAllowed(req)) {
      log.warn('origin_rejected', { origin: req.headers.origin });
      return reject(403, 'Forbidden');
    }

    if (url.pathname === '/ws/agent') {
      wss.handleUpgrade(req, socket, head, (ws) => bindAgent(ws, sessions));
      return;
    }

    if (url.pathname === '/ws/operator') {
      const sessionId = url.searchParams.get('sessionId') ?? '';
      const token = url.searchParams.get('token') ?? '';
      const s = sessions.get(sessionId);
      if (!s) return reject(404, 'Session Not Found');
      if (!tokenEquals(s.operatorToken, token)) {
        log.warn('operator_token_rejected', { sid: sid(sessionId) });
        return reject(401, 'Unauthorized');
      }
      if (s.operatorSocket) return reject(409, 'Already Paired');
      wss.handleUpgrade(req, socket, head, (ws) => bindOperator(ws, sessions, sessionId));
      return;
    }

    reject(404, 'Not Found');
  });

  // Protocol-level liveness: a socket that misses a pong is terminated.
  const alive = new WeakMap<WebSocket, boolean>();
  const pinger = setInterval(() => {
    for (const s of sessions.all()) {
      for (const ws of [s.agentSocket, s.operatorSocket]) {
        if (!ws || ws.readyState !== ws.OPEN) continue;
        if (alive.get(ws) === false) { ws.terminate(); continue; }
        alive.set(ws, false);
        ws.ping();
      }
    }
  }, config.pingIntervalMs);
  pinger.unref?.();

  function track(ws: WebSocket) {
    alive.set(ws, true);
    ws.on('pong', () => alive.set(ws, true));
  }

  function bindAgent(ws: WebSocket, sessions: SessionManager) {
    track(ws);
    const ctx: AgentCtx = { sessionId: null };
    ws.on('message', (data) => {
      try { handleAgentMessage(sessions, ws, ctx, data.toString()); }
      catch (err) { log.error('agent_handler_error', { sid: sid(ctx.sessionId), message: String(err) }); }
    });
    ws.on('close', (code) => {
      const s = sessions.get(ctx.sessionId ?? undefined);
      log.info('agent_disconnected', { sid: sid(ctx.sessionId), code });
      if (!s || s.agentSocket !== ws) return;
      s.agentSocket = null;
      s.agentDisconnectedAt = Date.now();
      // A disconnected agent is never a controllable agent.
      if (s.state === 'ACTIVE') s.state = 'PAUSED';
      send(s.operatorSocket, envelope('state', {
        state: s.state, reason: 'agent_disconnected', remainingMs: s.remainingMs,
      }, { sessionId: s.id }));
    });
    ws.on('error', (err) => log.warn('agent_socket_error', { sid: sid(ctx.sessionId), message: String(err) }));
  }

  function bindOperator(ws: WebSocket, sessions: SessionManager, sessionId: string) {
    track(ws);
    const s = sessions.get(sessionId)!;
    s.operatorSocket = ws;
    s.operatorDisconnectedAt = null;
    s.lastOperatorHeartbeat = Date.now();
    log.info('operator_connected', { sid: sid(sessionId) });

    send(ws, envelope('session_attached', {
      ...s.snapshot(), heartbeatIntervalMs: config.heartbeatIntervalMs,
    }, { sessionId }));
    send(s.agentSocket, envelope('operator_attached', {}, { sessionId }));

    ws.on('message', (data) => {
      try { handleOperatorMessage(sessions, ws, sessionId, data.toString()); }
      catch (err) { log.error('operator_handler_error', { sid: sid(sessionId), message: String(err) }); }
    });
    ws.on('close', (code) => {
      log.info('operator_disconnected', { sid: sid(sessionId), code });
      const cur = sessions.get(sessionId);
      if (!cur || cur.operatorSocket !== ws) return;
      cur.operatorSocket = null;
      cur.operatorDisconnectedAt = Date.now();
      send(cur.agentSocket, envelope('operator_detached', {}, { sessionId }));
    });
    ws.on('error', (err) => log.warn('operator_socket_error', { sid: sid(sessionId), message: String(err) }));
  }

  return {
    wss,
    close() {
      clearInterval(pinger);
      for (const s of sessions.all()) {
        s.agentSocket?.close(CLOSE.SHUTTING_DOWN, 'server shutting down');
        s.operatorSocket?.close(CLOSE.SHUTTING_DOWN, 'server shutting down');
      }
      wss.close();
    },
  };
}
