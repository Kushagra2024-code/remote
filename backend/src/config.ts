function num(name: string, def: number): number {
  const raw = process.env[name];
  const n = raw === undefined ? def : Number(raw);
  if (!Number.isFinite(n)) throw new Error(`env ${name} is not a number: ${raw}`);
  return n;
}

export const config = {
  port: num('PORT', 3000),
  maxSessionHours: num('MAX_SESSION_HOURS', 10),
  maxSessions: num('MAX_SESSIONS', 200),
  maxTextLength: num('MAX_TEXT_LENGTH', 10_000),
  maxCps: num('MAX_CPS', 80),
  heartbeatIntervalMs: num('HEARTBEAT_INTERVAL_MS', 15_000),
  pairingCodeTtlMinutes: num('PAIRING_CODE_TTL_MINUTES', 10),
  agentHeartbeatTimeoutMs: num('AGENT_HEARTBEAT_TIMEOUT_MS', 45_000),
  agentGraceMs: num('AGENT_GRACE_MS', 120_000),
  operatorGraceMs: num('OPERATOR_GRACE_MS', 60_000),
  sweepIntervalMs: num('SWEEP_INTERVAL_MS', 10_000),
  pingIntervalMs: num('PING_INTERVAL_MS', 20_000),
  maxStrikes: num('MAX_STRIKES', 3),
  pairAttemptsPerMinute: num('PAIR_ATTEMPTS_PER_MINUTE', 10),
  allowedOrigins: (process.env.ALLOWED_ORIGINS ?? '')
    .split(',').map((s) => s.trim()).filter(Boolean),
  logLevel: process.env.LOG_LEVEL ?? 'info',
  get maxSessionMs() { return this.maxSessionHours * 3_600_000; },
};
