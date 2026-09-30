import { createServer } from 'node:http';
import { config } from './config.js';
import { log } from './logger.js';
import { buildApp } from './http/routes.js';
import { SessionManager } from './session/SessionManager.js';
import { attachWebSocket } from './ws/server.js';
import { startSweeper } from './session/sweeper.js';

export function createBackend() {
  const startedAt = Date.now();
  const sessions = new SessionManager();
  const app = buildApp(sessions, startedAt);
  const server = createServer(app);
  const ws = attachWebSocket(server, sessions);
  const sweeper = startSweeper(sessions);
  return { server, sessions, ws, sweeper };
}

const isMain = process.argv[1]?.endsWith('index.ts') || process.argv[1]?.endsWith('index.js');
if (isMain) {
  const { server, ws, sweeper } = createBackend();
  server.listen(config.port, '0.0.0.0', () => {
    log.info('server_start', {
      port: config.port, maxSessionHours: config.maxSessionHours,
      maxSessions: config.maxSessions, maxCps: config.maxCps,
      allowedOrigins: config.allowedOrigins.length || 'any(dev)',
    });
  });
  const shutdown = () => {
    log.info('server_stopping', {});
    sweeper.stop(); ws.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
