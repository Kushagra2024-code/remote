import { useCallback, useEffect, useRef, useState } from 'react';
import { PROTOCOL_VERSION, type SessionState } from '../lib/protocol';

const API = import.meta.env.VITE_API_URL ?? '/api';
const WS = import.meta.env.VITE_WS_URL ?? '/ws';

export interface TargetInfo {
  hostname: string; os: string;
  screen: { width: number; height: number };
  agentVersion: string;
}

export interface LogEntry { id: number; time: string; text: string; kind: 'in' | 'out' | 'sys'; }

export interface AutoTypeStatus {
  typed: number; total: number; skipped: number;
  status: 'idle' | 'typing' | 'paused' | 'stopped' | 'completed' | 'aborted';
  startedAt: number | null;
}

export interface Pairing {
  sessionId: string; operatorToken: string; expiresAt: string; target: TargetInfo;
}

const wsUrl = (path: string) => {
  if (WS.startsWith('ws')) return `${WS}${path}`;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}${WS}${path}`;
};

let logId = 0;

export function useSession() {
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [state, setState] = useState<SessionState>('IDLE');
  const [stateReason, setStateReason] = useState<string>('');
  const [connected, setConnected] = useState(false);
  const [remainingMs, setRemainingMs] = useState(0);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [rttMs, setRttMs] = useState<number | null>(null);
  const [lastBeatAge, setLastBeatAge] = useState(0);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [autoType, setAutoType] = useState<AutoTypeStatus>({
    typed: 0, total: 0, skipped: 0, status: 'idle', startedAt: null,
  });
  const [error, setError] = useState<string | null>(null);
  const [screenFrame, setScreenFrame] = useState<string | null>(null);
  const [screencastActive, setScreencastActive] = useState(false);

  const ws = useRef<WebSocket | null>(null);
  const attempts = useRef(0);
  const startedAt = useRef<number | null>(null);
  const lastBeat = useRef<number>(Date.now());
  const closing = useRef(false);
  const reqSeq = useRef(0);
  const screencastWasActive = useRef(false);

  const addLog = useCallback((text: string, kind: LogEntry['kind'] = 'sys') => {
    setLog((prev) => [
      { id: ++logId, time: new Date().toLocaleTimeString(), text, kind },
      ...prev,
    ].slice(0, 50));
  }, []);

  /* ------------------------------------------------------------- pairing */
  const pair = useCallback(async (code: string) => {
    setError(null);
    const res = await fetch(`${API}/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: code.trim().toUpperCase() }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const message = body?.error?.code === 'ALREADY_PAIRED'
        ? 'Another operator is already connected to this machine.'
        : body?.error?.code === 'SESSION_EXPIRED'
          ? 'That session has expired.'
          : 'That code was not recognised. Codes are single-use and expire after 10 minutes.';
      setError(message);
      return false;
    }
    sessionStorage.setItem('rcp.pairing', JSON.stringify(body));
    setPairing(body as Pairing);
    addLog(`Paired with ${body.target?.hostname ?? 'target'}`);
    return true;
  }, [addLog]);

  const unpair = useCallback(() => {
    closing.current = true;
    ws.current?.close(1000, 'operator left');
    sessionStorage.removeItem('rcp.pairing');
    setPairing(null); setState('IDLE'); setConnected(false);
    startedAt.current = null;
    setAutoType({ typed: 0, total: 0, skipped: 0, status: 'idle', startedAt: null });
  }, []);

  /* --------------------------------------------------------------- send */
  const send = useCallback((type: string, payload: unknown = {}, requestId?: string) => {
    const sock = ws.current;
    if (!sock || sock.readyState !== WebSocket.OPEN || !pairing) return null;
    const rid = requestId ?? `r${++reqSeq.current}`;
    sock.send(JSON.stringify({
      v: PROTOCOL_VERSION, type, sessionId: pairing.sessionId,
      requestId: rid, ts: new Date().toISOString(), payload,
    }));
    return rid;
  }, [pairing]);

  /* ------------------------------------------------------------- socket */
  useEffect(() => {
    if (!pairing) return;
    closing.current = false;
    let beat: ReturnType<typeof setInterval> | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;

    const connect = () => {
      const sock = new WebSocket(
        wsUrl(`/operator?sessionId=${pairing.sessionId}&token=${pairing.operatorToken}`),
      );
      ws.current = sock;

      sock.onopen = () => {
        attempts.current = 0;
        setConnected(true);
        addLog('Connected to session');
        beat = setInterval(() => {
          if (sock.readyState !== WebSocket.OPEN) return;
          sock.send(JSON.stringify({
            v: PROTOCOL_VERSION, type: 'heartbeat', sessionId: pairing.sessionId,
            ts: new Date().toISOString(),
            payload: { echoTs: String(performance.now()) },
          }));
        }, 15_000);
      };

      sock.onmessage = (ev) => {
        let msg: { type?: string; payload?: Record<string, unknown> };
        try { msg = JSON.parse(ev.data); } catch { return; }
        const p = msg.payload ?? {};
        switch (msg.type) {
          case 'session_attached':
            setState(p.state as SessionState);
            setRemainingMs(Number(p.remainingMs ?? 0));
            startedAt.current = Date.parse(String(p.createdAt));
            addLog(`Attached — target is ${p.state}`, 'in');
            break;
          case 'state': {
            const next = p.state as SessionState;
            setState(next);
            setStateReason(String(p.reason ?? ''));
            if (p.remainingMs !== undefined) setRemainingMs(Number(p.remainingMs));
            addLog(`State → ${next}${p.reason ? ` (${p.reason})` : ''}`, 'in');
            if (next === 'STOPPED' || next === 'EXPIRED') {
              setAutoType((a) => ({ ...a, status: 'stopped' }));
              screencastWasActive.current = false;
            }
            break;
          }
          case 'heartbeat': {
            lastBeat.current = Date.now();
            if (p.remainingMs !== undefined) setRemainingMs(Number(p.remainingMs));
            if (p.echoTs) setRttMs(Math.round(performance.now() - Number(p.echoTs)));
            break;
          }
          case 'auto_type_progress':
            setAutoType((a) => ({
              ...a,
              typed: Number(p.typed ?? 0), total: Number(p.total ?? 0),
              skipped: Number(p.skipped ?? 0),
              status: p.status as AutoTypeStatus['status'],
            }));
            break;
          case 'screen_frame':
            if (typeof p.data === 'string') {
              setScreenFrame(`data:image/jpeg;base64,${p.data}`);
            }
            break;
          case 'ack':
            if (p.ok === false) {
              addLog(`Rejected: ${p.code} — ${p.message}`, 'in');
              setError(String(p.message ?? p.code));
            }
            break;
          case 'error':
            addLog(`Error: ${p.code} — ${p.message}`, 'in');
            setError(String(p.message ?? p.code));
            break;
        }
      };

      sock.onclose = (ev) => {
        setConnected(false);
        if (beat) clearInterval(beat);
        if (closing.current) return;
        if (ev.code === 4004) { addLog('Control ended by the target computer'); setState('STOPPED'); return; }
        if (ev.code === 4003) { addLog('Session reached the 10-hour limit'); setState('EXPIRED'); return; }
        if (ev.code === 4002 || ev.code === 4001) {
          addLog('Session lost — please re-pair');
          sessionStorage.removeItem('rcp.pairing');
          setPairing(null);
          return;
        }
        const delay = Math.min(30_000, 1000 * 2 ** attempts.current++) * (0.8 + Math.random() * 0.4);
        addLog(`Disconnected — retrying in ${Math.round(delay / 1000)}s`);
        retry = setTimeout(connect, delay);
      };
    };

    connect();
    return () => {
      closing.current = true;
      if (beat) clearInterval(beat);
      if (retry) clearTimeout(retry);
      ws.current?.close();
    };
  }, [pairing, addLog]);

  /* -------------------------------------------------------------- ticks */
  useEffect(() => {
    const t = setInterval(() => {
      setRemainingMs((ms) => Math.max(0, ms - 1000));
      setLastBeatAge(Date.now() - lastBeat.current);
      if (startedAt.current) setElapsedMs(Date.now() - startedAt.current);
    }, 1000);
    return () => clearInterval(t);
  }, []);

  /* ------------------------------------------------------------ restore */
  useEffect(() => {
    const saved = sessionStorage.getItem('rcp.pairing');
    if (saved) { try { setPairing(JSON.parse(saved)); } catch { /* ignore */ } }
  }, []);

  /* ------------------------------------------------------------ actions */
  const isActive = state === 'ACTIVE';
  const actions = {
    start: () => send('session_start'),
    pause: () => send('session_pause'),
    resume: () => send('session_resume'),
    stop: () => send('session_stop'),
    autoTypeStart: (text: string, charsPerSecond: number, extraDelayMs: number, startIndex = 0) => {
      setAutoType({ typed: startIndex, total: text.length, skipped: 0, status: 'typing', startedAt: Date.now() });
      return send('auto_type', { text, charsPerSecond, extraDelayMs, startIndex });
    },
    autoTypePause: () => send('auto_type_control', { action: 'pause' }),
    autoTypeResume: () => send('auto_type_control', { action: 'resume' }),
    autoTypeStop: () => send('auto_type_control', { action: 'stop' }),
    input: (payload: Record<string, unknown>) => send('input', payload),
    screencastStart: (opts?: { fps?: number; quality?: number; maxWidth?: number; maxHeight?: number }) => {
      screencastWasActive.current = true;
      setScreencastActive(true);
      return send('screencast_start', {
        fps: opts?.fps ?? 4,
        quality: opts?.quality ?? 55,
        maxWidth: opts?.maxWidth ?? 1280,
        maxHeight: opts?.maxHeight ?? 720,
      });
    },
    screencastStop: () => {
      screencastWasActive.current = false;
      setScreencastActive(false);
      setScreenFrame(null);
      return send('screencast_stop', {});
    },
  };

  /* ------------------------------------------------ auto-restart screencast */
  useEffect(() => {
    if (state === 'ACTIVE' && connected && screencastWasActive.current) {
      // Re-send screencast_start after an agent reconnect pause
      const sock = ws.current;
      if (!sock || sock.readyState !== WebSocket.OPEN || !pairing) return;
      sock.send(JSON.stringify({
        v: PROTOCOL_VERSION, type: 'screencast_start', sessionId: pairing.sessionId,
        ts: new Date().toISOString(),
        payload: { fps: 4, quality: 40, maxWidth: 960, maxHeight: 540 },
      }));
    }
  }, [state, connected, pairing]);

  return {
    pairing, state, stateReason, connected, isActive, remainingMs, elapsedMs,
    rttMs, lastBeatAge, log, autoType, error, setError,
    screenFrame, screencastActive,
    pair, unpair, actions,
  };
}
