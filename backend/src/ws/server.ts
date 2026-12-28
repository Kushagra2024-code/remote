import type { Server as HttpServer, IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { CLOSE, envelope, LIMITS } from '../protocol/protocol.js';
import { config } from '../config.js';
import { log, sid } from '../logger.js';
import type { SessionManager } from '../session/SessionManager.js';
import { tokenEquals } from '../security/tokens.js';
import { handleAgentMessage, handleOperatorMessage, send, type AgentCtx, type OperatorCtx } from './relay.js';

const AUTH_TIMEOUT_MS = 10_000;

function originAllowed(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;                              // non-browser client (the agent)
  if (config.allowedOrigins.length === 0) return process.env.NODE_ENV !== 'production';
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
      wss.handleUpgrade(req, socket, head, (ws) => bindOperator(ws, sessions));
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
    const authTimer = setTimeout(() => {
      if (ctx.sessionId === null && ws.readyState === ws.OPEN) {
        log.warn('agent_auth_timeout');
        ws.close(CLOSE.PROTOCOL_VIOLATION, 'registration timeout');
      }
    }, AUTH_TIMEOUT_MS);
    authTimer.unref?.();

    ws.on('message', (data) => {
      try {
        handleAgentMessage(sessions, ws, ctx, data.toString());
        if (ctx.sessionId !== null) clearTimeout(authTimer);
      } catch (err) {
        log.error('agent_handler_error', { sid: sid(ctx.sessionId), message: String(err) });
      }
    });
    ws.on('close', (code) => {
      clearTimeout(authTimer);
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

  function bindOperator(ws: WebSocket, sessions: SessionManager) {
    track(ws);
    const ctx: OperatorCtx = { sessionId: null };
    const authTimer = setTimeout(() => {
      if (ctx.sessionId === null && ws.readyState === ws.OPEN) {
        log.warn('operator_auth_timeout');
        ws.close(CLOSE.INVALID_TOKEN, 'authentication timeout');
      }
    }, AUTH_TIMEOUT_MS);
    authTimer.unref?.();

    const onAuthenticated = (s: NonNullable<ReturnType<SessionManager['get']>>) => {
      clearTimeout(authTimer);
      if (s.operatorSocket && s.operatorSocket !== ws) {
        s.operatorSocket.close(CLOSE.ALREADY_PAIRED, 'replaced by reconnect');
      }
      s.operatorSocket = ws;
      s.operatorDisconnectedAt = null;
      s.lastOperatorHeartbeat = Date.now();
      log.info('operator_connected', { sid: sid(s.id) });

      send(ws, envelope('session_attached', {
        ...s.snapshot(), heartbeatIntervalMs: config.heartbeatIntervalMs,
      }, { sessionId: s.id }));
      send(s.agentSocket, envelope('operator_attached', {}, { sessionId: s.id }));
    };

    ws.on('message', (data) => {
      try {
        handleOperatorMessage(sessions, ws, ctx, data.toString(), onAuthenticated, tokenEquals);
      } catch (err) {
        log.error('operator_handler_error', { sid: sid(ctx.sessionId), message: String(err) });
      }
    });
    ws.on('close', (code) => {
      clearTimeout(authTimer);
      if (!ctx.sessionId) return;
      log.info('operator_disconnected', { sid: sid(ctx.sessionId), code });
      const cur = sessions.get(ctx.sessionId);
      if (!cur || cur.operatorSocket !== ws) return;
      cur.operatorSocket = null;
      cur.operatorDisconnectedAt = Date.now();
      send(cur.agentSocket, envelope('operator_detached', {}, { sessionId: ctx.sessionId }));
    });
    ws.on('error', (err) => log.warn('operator_socket_error', { sid: sid(ctx.sessionId), message: String(err) }));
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
