import { CLOSE } from '../protocol/protocol.js';
import { config } from '../config.js';
import { log, sid } from '../logger.js';
import type { SessionManager } from './SessionManager.js';
import { terminate } from '../ws/relay.js';

/** Expiry + abandonment sweeper. One of three independent 10-hour enforcers. */
export function startSweeper(sessions: SessionManager) {
  const tick = () => {
    const now = Date.now();
    let expired = 0, cleaned = 0;
    for (const s of sessions.all()) {
      if (s.isExpired) {
        terminate(sessions, s, 'expired', CLOSE.SESSION_EXPIRED);
        expired++;
        continue;
      }
      if (s.pairingCode && now > s.pairingCodeExpiresAt) {
        sessions.expirePairingCode(s);
      }
      if (s.operatorToken === null && now > s.pairingCodeExpiresAt) {
        log.info('session_unpaired_expired', { sid: sid(s.id) });
        terminate(sessions, s, 'pairing_expired', CLOSE.SESSION_EXPIRED);
        cleaned++;
        continue;
      }
      const agentGone = s.agentSocket === null
        && s.agentDisconnectedAt !== null
        && now - s.agentDisconnectedAt > config.agentGraceMs;
      const agentSilent = s.agentSocket !== null
        && now - s.lastAgentHeartbeat > config.agentHeartbeatTimeoutMs * 3;
      const operatorGone = s.operatorToken !== null
        && s.operatorSocket === null
        && s.operatorDisconnectedAt !== null
        && now - s.operatorDisconnectedAt > config.operatorGraceMs;
      if (agentGone || agentSilent) {
        log.warn('session_abandoned', { sid: sid(s.id), agentGone, agentSilent });
        terminate(sessions, s, 'agent_lost', CLOSE.SESSION_NOT_FOUND);
        cleaned++;
      } else if (operatorGone) {
        log.warn('session_abandoned', { sid: sid(s.id), operatorGone });
        terminate(sessions, s, 'operator_lost', CLOSE.SESSION_NOT_FOUND);
        cleaned++;
      }
    }
    log.debug('sweep', { expired, cleaned, remaining: sessions.size });
  };
  const timer = setInterval(tick, config.sweepIntervalMs);
  timer.unref?.();
  return { stop: () => clearInterval(timer), tick };
}
