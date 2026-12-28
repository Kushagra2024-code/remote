import express, { type Request, type Response } from 'express';
import { config } from '../config.js';
import { log } from '../logger.js';
import type { SessionManager } from '../session/SessionManager.js';
import { isValidCodeFormat } from '../security/pairingCode.js';
import { tokenEquals } from '../security/tokens.js';
import { CLOSE } from '../protocol/protocol.js';
import { terminate } from '../ws/relay.js';

/** Simple per-IP fixed-window limiter for the pairing endpoint. */
function ipLimiter(limit: number, windowMs: number) {
  const hits = new Map<string, { n: number; reset: number }>();
  const pruner = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) {
      if (now > v.reset) hits.delete(k);
    }
  }, windowMs);
  pruner.unref?.();
  return (req: Request, res: Response, next: () => void) => {
    const key = req.ip ?? 'unknown';
    const now = Date.now();
    const cur = hits.get(key);
    if (!cur || now > cur.reset) { hits.set(key, { n: 1, reset: now + windowMs }); return next(); }
    if (++cur.n > limit) {
      res.status(429).json({ error: { code: 'TOO_MANY_ATTEMPTS', message: 'try again shortly' } });
      return;
    }
    next();
  };
}

export function buildApp(sessions: SessionManager, startedAt: number) {
  const app = express();
  // Trust only the single reverse-proxy hop (Render / nginx).
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '32kb' }));

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    const allowed = config.allowedOrigins;
    const isDev = process.env.NODE_ENV !== 'production';
    if (origin && (allowed.includes(origin) || (!allowed.length && isDev))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Operator-Token');
    }
    res.setHeader('Vary', 'Origin');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/health', (_req, res) => {
    const st = sessions.stats();
    res.json({
      status: 'ok',
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
      version: '1.0.0',
      sessions: { total: st.total, ...st.byState },
      connections: { agents: st.agents, operators: st.operators },
    });
  });

  app.post('/api/pair', ipLimiter(config.pairAttemptsPerMinute, 60_000), (req, res) => {
    const code = (req.body?.code ?? '').toString().toUpperCase();
    if (!isValidCodeFormat(code)) {
      res.status(400).json({ error: { code: 'INVALID_CODE_FORMAT', message: 'expected 6 characters' } });
      return;
    }
    const result = sessions.redeem(code);
    if (!result.ok) {
      const status = result.code === 'ALREADY_PAIRED' ? 409 : result.code === 'SESSION_EXPIRED' ? 410 : 404;
      log.warn('pair_failed', { codePrefix: code.slice(0, 2), reason: result.code });
      res.status(status).json({ error: { code: result.code, message: 'pairing failed' } });
      return;
    }
    const s = result.session;
    res.json({
      sessionId: s.id,
      operatorToken: result.operatorToken,
      state: s.state,
      expiresAt: new Date(s.expiresAt).toISOString(),
      target: s.target,
    });
  });

  const authSession = (req: Request, res: Response) => {
    const s = sessions.get(req.params.id);
    if (!s) { res.status(404).json({ error: { code: 'SESSION_NOT_FOUND', message: 'unknown session' } }); return null; }
    const token = req.header('X-Operator-Token');
    if (!tokenEquals(s.operatorToken, token)) {
      res.status(401).json({ error: { code: 'INVALID_TOKEN', message: 'bad operator token' } });
      return null;
    }
    return s;
  };

  app.get('/api/session/:id', (req, res) => {
    const s = authSession(req, res);
    if (s) res.json(s.snapshot());
  });

  app.delete('/api/session/:id', (req, res) => {
    const s = sessions.get(req.params.id);
    if (!s) { res.status(204).end(); return; }   // idempotent
    if (!tokenEquals(s.operatorToken, req.header('X-Operator-Token'))) {
      res.status(401).json({ error: { code: 'INVALID_TOKEN', message: 'bad operator token' } });
      return;
    }
    terminate(sessions, s, 'operator_ended', CLOSE.NORMAL);
    res.status(204).end();
  });

  app.use((_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'no such route' } }));
  return app;
}

export { config };
