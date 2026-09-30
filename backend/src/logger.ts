import { config } from './config.js';

const LEVELS: Record<string, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const threshold = LEVELS[config.logLevel] ?? 20;

function emit(level: string, evt: string, fields: Record<string, unknown>) {
  if ((LEVELS[level] ?? 20) < threshold) return;
  const line = { level, time: new Date().toISOString(), evt, ...fields };
  process.stdout.write(JSON.stringify(line) + '\n');
}

/** Session ids are truncated in logs; tokens are never logged. */
export const sid = (id?: string | null) => (id ? id.slice(0, 8) : undefined);

export const log = {
  debug: (evt: string, f: Record<string, unknown> = {}) => emit('debug', evt, f),
  info: (evt: string, f: Record<string, unknown> = {}) => emit('info', evt, f),
  warn: (evt: string, f: Record<string, unknown> = {}) => emit('warn', evt, f),
  error: (evt: string, f: Record<string, unknown> = {}) => emit('error', evt, f),
};
