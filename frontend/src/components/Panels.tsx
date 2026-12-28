import { useEffect, useRef, useState } from 'react';
import {
  LIMITS, SPEED_PRESETS, STATE_STYLE, fmtDuration, toProtocolKey,
  type SessionState,
} from '../lib/protocol';
import type { AutoTypeStatus, LogEntry, TargetInfo } from '../hooks/useSession';

const Card = ({ title, children, className = '' }: {
  title?: string; children: React.ReactNode; className?: string;
}) => (
  <section className={`rounded-lg border border-slate-200 bg-white p-4 shadow-sm ${className}`}>
    {title && <h2 className="mb-3 text-sm font-semibold text-slate-700">{title}</h2>}
    {children}
  </section>
);

/* ------------------------------------------------------------- pairing */

export function PairingPanel({ onPair, error }: {
  onPair: (code: string) => Promise<boolean>; error: string | null;
}) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    await onPair(code);
    setBusy(false);
  };

  return (
    <div className="mx-auto mt-16 max-w-md">
      <Card>
        <h1 className="mb-1 text-lg font-semibold text-slate-800">Connect to a target computer</h1>
        <p className="mb-4 text-sm text-slate-600">
          Ask the person at the target machine to start the agent and read out the
          six-character code shown in its window.
        </p>
        <input
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase().slice(0, 6))}
          onKeyDown={(e) => { if (e.key === 'Enter' && code.length === 6) void submit(); }}
          placeholder="K7M2QX"
          className="w-full rounded border border-slate-300 px-3 py-2 text-center font-mono
                     text-2xl tracking-[0.3em] uppercase outline-none focus:border-blue-500"
        />
        <button
          disabled={code.length !== 6 || busy}
          onClick={() => void submit()}
          className="mt-3 w-full rounded bg-blue-600 py-2 font-medium text-white
                     disabled:bg-slate-300"
        >
          {busy ? 'Connecting…' : 'Connect'}
        </button>
        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
        <p className="mt-4 text-xs text-slate-500">
          Codes are single-use and expire after 10 minutes. Every session ends
          automatically after 10 hours, and the target can stop it at any time
          with Ctrl+Alt+F.
        </p>
      </Card>
    </div>
  );
}

/* -------------------------------------------------------------- status */

export function StatusBar({ state, reason, target, connected, onLeave }: {
  state: SessionState; reason: string; target: TargetInfo;
  connected: boolean; onLeave: () => void;
}) {
  const style = STATE_STYLE[state];
  return (
    <header className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-white px-5 py-3">
      <span className={`rounded px-2 py-1 text-xs font-semibold ${style.cls}`}>
        {style.label}{reason ? ` · ${reason}` : ''}
      </span>
      <div className="text-sm text-slate-700">
        <span className="font-medium">{target.hostname}</span>
        <span className="text-slate-500"> · {target.os} · {target.screen.width}×{target.screen.height}
          {' '}· agent {target.agentVersion}</span>
      </div>
      <span className={`ml-auto text-xs ${connected ? 'text-emerald-600' : 'text-red-600'}`}>
        {connected ? 'socket open' : 'socket closed'}
      </span>
      <button onClick={onLeave} className="rounded border border-slate-300 px-2 py-1 text-xs text-slate-600">
        Leave
      </button>
    </header>
  );
}

export function SessionTimer({ elapsedMs, remainingMs }: { elapsedMs: number; remainingMs: number }) {
  const low = remainingMs < 15 * 60_000;
  return (
    <Card title="Session">
      <dl className="space-y-1 text-sm">
        <div className="flex justify-between"><dt className="text-slate-500">Elapsed</dt>
          <dd className="font-mono">{fmtDuration(elapsedMs)}</dd></div>
        <div className="flex justify-between"><dt className="text-slate-500">Remaining</dt>
          <dd className={`font-mono ${low ? 'text-red-600 font-semibold' : ''}`}>
            {fmtDuration(remainingMs)}</dd></div>
      </dl>
      <p className="mt-2 text-xs text-slate-500">Hard 10-hour cap; it cannot be extended.</p>
    </Card>
  );
}

export function ConnectionHealth({ rttMs, lastBeatAge }: { rttMs: number | null; lastBeatAge: number }) {
  const stale = lastBeatAge > 45_000;
  return (
    <Card title="Connection">
      <dl className="space-y-1 text-sm">
        <div className="flex justify-between"><dt className="text-slate-500">Round trip</dt>
          <dd className="font-mono">{rttMs === null ? '—' : `${rttMs} ms`}</dd></div>
        <div className="flex justify-between"><dt className="text-slate-500">Last heartbeat</dt>
          <dd className={`font-mono ${stale ? 'text-red-600' : ''}`}>
            {Math.floor(lastBeatAge / 1000)}s ago</dd></div>
      </dl>
    </Card>
  );
}

/* ------------------------------------------------------------- controls */

export function ControlButtons({ state, actions }: {
  state: SessionState;
  actions: { start: () => void; pause: () => void; resume: () => void; stop: () => void };
}) {
  const btn = 'rounded px-3 py-2 text-sm font-medium disabled:opacity-40';
  return (
    <Card title="Control">
      <div className="grid grid-cols-2 gap-2">
        <button className={`${btn} bg-emerald-600 text-white`} disabled={state !== 'READY'}
          onClick={actions.start}>Start</button>
        <button className={`${btn} bg-orange-500 text-white`} disabled={state !== 'ACTIVE'}
          onClick={actions.pause}>Pause</button>
        <button className={`${btn} bg-blue-600 text-white`} disabled={state !== 'PAUSED'}
          onClick={actions.resume}>Resume</button>
        <button className={`${btn} bg-slate-700 text-white`}
          disabled={!['ACTIVE', 'PAUSED', 'READY'].includes(state)}
          onClick={actions.stop}>Stop</button>
      </div>
      <p className="mt-3 text-xs text-slate-500">
        The target can always override you with Ctrl+Alt+P or Ctrl+Alt+F.
      </p>
    </Card>
  );
}

/* ------------------------------------------------------- control surface */

export function ControlSurface({ isActive, onInput, screenFrame, screencastActive, targetScreen, onScreencastToggle, onScreencastStart }: {
  isActive: boolean;
  onInput: (p: Record<string, unknown>) => void;
  screenFrame: string | null;
  screencastActive: boolean;
  targetScreen?: { width: number; height: number };
  onScreencastToggle: () => void;
  onScreencastStart?: (opts: { fps: number; quality: number; maxWidth: number; maxHeight: number }) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pending = useRef<{ x: number; y: number } | null>(null);
  const raf = useRef<number | null>(null);
  const pressedKeys = useRef<Set<string>>(new Set());
  const [focused, setFocused] = useState(false);
  const [panelHeight, setPanelHeight] = useState(420);
  const dragging = useRef(false);
  const dragStartY = useRef(0);
  const dragStartH = useRef(0);
  const [fullscreen, setFullscreen] = useState(false);
  const RESOLUTIONS = [
    { label: 'SD', w: 960, h: 540, q: 40 },
    { label: 'HD', w: 1280, h: 720, q: 55 },
    { label: 'FHD', w: 1920, h: 1080, q: 65 },
  ];
  const [resIdx, setResIdx] = useState(1); // default HD

  const releaseAllKeys = () => {
    for (const key of pressedKeys.current) {
      onInput({ action: 'key_up', key });
    }
    pressedKeys.current.clear();
  };

  // Keep fullscreen toggle icon in sync when user exits with Esc.
  useEffect(() => {
    const onFsChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Draw incoming JPEG frames onto the canvas.
  useEffect(() => {
    if (!screenFrame || !canvasRef.current) return;
    const img = new Image();
    img.onload = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      canvas.width = img.width;
      canvas.height = img.height;
      canvas.getContext('2d')?.drawImage(img, 0, 0);
    };
    img.src = screenFrame;
  }, [screenFrame]);

  // Mouse moves are coalesced to one per animation frame (~60 Hz -> throttled).
  useEffect(() => {
    let last = 0;
    const flush = (t: number) => {
      raf.current = requestAnimationFrame(flush);
      if (!pending.current || t - last < 33) return;   // ~30 Hz
      last = t;
      onInput({ action: 'mouse_move', ...pending.current });
      pending.current = null;
    };
    raf.current = requestAnimationFrame(flush);
    return () => { if (raf.current) cancelAnimationFrame(raf.current); };
  }, [onInput]);

  useEffect(() => {
    if (!focused || !isActive) return;
    const down = (e: KeyboardEvent) => {
      const key = toProtocolKey(e);
      if (!key) return;
      e.preventDefault();
      pressedKeys.current.add(key);
      onInput({ action: 'key_down', key });
    };
    const up = (e: KeyboardEvent) => {
      const key = toProtocolKey(e);
      if (!key) return;
      e.preventDefault();
      pressedKeys.current.delete(key);
      onInput({ action: 'key_up', key });
    };
    const onVisibility = () => {
      if (document.hidden) releaseAllKeys();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      document.removeEventListener('visibilitychange', onVisibility);
      releaseAllKeys();
    };
  }, [focused, isActive, onInput]);

  const norm = (e: React.MouseEvent) => {
    const r = ref.current!.getBoundingClientRect();
    if (screencastActive) {
      const canvas = canvasRef.current;
      const srcW = (canvas && canvas.width > 0 ? canvas.width : targetScreen?.width) || 0;
      const srcH = (canvas && canvas.height > 0 ? canvas.height : targetScreen?.height) || 0;
      if (srcW > 0 && srcH > 0) {
        const srcAspect = srcW / srcH;
        const boxAspect = r.width / r.height;
        let renderW = r.width;
        let renderH = r.height;
        let offsetX = 0;
        let offsetY = 0;
        if (boxAspect > srcAspect) {
          renderW = r.height * srcAspect;
          offsetX = (r.width - renderW) / 2;
        } else {
          renderH = r.width / srcAspect;
          offsetY = (r.height - renderH) / 2;
        }
        return {
          x: Math.min(1, Math.max(0, (e.clientX - r.left - offsetX) / renderW)),
          y: Math.min(1, Math.max(0, (e.clientY - r.top - offsetY) / renderH)),
        };
      }
    }
    return {
      x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
    };
  };
  const button = (b: number) => (b === 2 ? 'right' : b === 1 ? 'middle' : 'left');

  // Drag-to-resize handlers.
  const onDragStart = (e: React.PointerEvent) => {
    dragging.current = true;
    dragStartY.current = e.clientY;
    dragStartH.current = panelHeight;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onDragMove = (e: React.PointerEvent) => {
    if (!dragging.current) return;
    const delta = e.clientY - dragStartY.current;
    setPanelHeight(Math.min(900, Math.max(150, dragStartH.current + delta)));
  };
  const onDragEnd = () => { dragging.current = false; };

  const handleScreencastToggle = () => {
    if (!screencastActive && onScreencastStart) {
      const res = RESOLUTIONS[resIdx];
      onScreencastStart({ fps: 4, quality: res.q, maxWidth: res.w, maxHeight: res.h });
    } else {
      onScreencastToggle();
    }
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement && ref.current?.parentElement) {
      ref.current.parentElement.requestFullscreen?.();
    } else {
      document.exitFullscreen?.();
    }
  };

  return (
    <Card title="Control surface">
      <div className="relative mb-1">
        {/* Screen preview canvas (behind the interaction overlay) */}
        {screencastActive && (
          <canvas
            ref={canvasRef}
            className="absolute inset-0 w-full h-full rounded object-contain bg-black"
          />
        )}
        {/* Interaction surface */}
        <div
          ref={ref}
          tabIndex={0}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            releaseAllKeys();
            setFocused(false);
          }}
          onMouseMove={(e) => { if (isActive) pending.current = norm(e); }}
          onMouseDown={(e) => isActive && onInput({ action: 'mouse_down', button: button(e.button), ...norm(e) })}
          onMouseUp={(e) => isActive && onInput({ action: 'mouse_up', button: button(e.button), ...norm(e) })}
          onContextMenu={(e) => e.preventDefault()}
          onWheel={(e) => isActive && onInput({
            action: 'scroll', dx: 0, dy: Math.max(-10, Math.min(10, -e.deltaY / 100)),
          })}
          style={{ height: panelHeight }}
          className={`relative flex select-none items-center justify-center rounded border-2 border-dashed
            text-sm outline-none transition
            ${screencastActive
              ? focused
                ? 'border-red-400 bg-transparent text-red-700'
                : 'border-slate-300 bg-transparent text-slate-600'
              : isActive
                ? focused
                  ? 'border-red-400 bg-red-50/60 text-red-700'
                  : 'border-slate-300 bg-slate-50/60 text-slate-600'
                : 'border-slate-200 bg-slate-100 text-slate-400'}`}
        >
          {!screencastActive && (
            <span className="pointer-events-none select-none">
              {!isActive
                ? 'Start the session to send input'
                : focused
                  ? 'Capturing — mouse and keyboard are being sent to the target'
                  : 'Click here to capture keyboard input'}
            </span>
          )}
        </div>

        {/* Top-right controls: resolution selector + screen toggle + fullscreen */}
        <div className="absolute top-2 right-2 z-10 flex items-center gap-1">
          {/* Resolution presets — only shown when screencast is off */}
          {!screencastActive && (
            <div className="flex rounded overflow-hidden shadow text-xs">
              {RESOLUTIONS.map((r, i) => (
                <button
                  key={r.label}
                  onClick={() => setResIdx(i)}
                  className={`px-2 py-1 font-medium transition ${
                    resIdx === i ? 'bg-blue-600 text-white' : 'bg-slate-700 text-slate-200 hover:bg-slate-600'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          )}
          <button
            title={screencastActive ? 'Stop screen preview' : `Start screen preview (${RESOLUTIONS[resIdx].label})`}
            onClick={handleScreencastToggle}
            disabled={!isActive}
            className={`rounded px-2 py-1 text-xs font-medium shadow transition
              disabled:opacity-40
              ${screencastActive
                ? 'bg-red-500 text-white'
                : 'bg-slate-700 text-white hover:bg-slate-600'}`}
          >
            {screencastActive ? '⏹ Screen' : '📷 Screen'}
          </button>
          <button
            title={fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            onClick={toggleFullscreen}
            className="rounded bg-slate-700 px-2 py-1 text-xs text-white shadow hover:bg-slate-600"
          >
            {fullscreen ? '⊠' : '⛶'}
          </button>
        </div>
      </div>

      {/* Drag-to-resize handle */}
      <div
        onPointerDown={onDragStart}
        onPointerMove={onDragMove}
        onPointerUp={onDragEnd}
        onPointerCancel={onDragEnd}
        title="Drag to resize"
        className="mx-auto mt-1 h-2 w-12 cursor-row-resize rounded-full bg-slate-200 hover:bg-slate-400 transition-colors"
      />

      <p className="mt-2 text-xs text-slate-500">
        Coordinates are sent as fractions of this box, so your display resolution
        does not need to match the target's.
      </p>
    </Card>
  );
}

/* ------------------------------------------------------------ auto type */

export function AutoTypePanel({ isActive, status, actions }: {
  isActive: boolean;
  status: AutoTypeStatus;
  actions: {
    autoTypeStart: (t: string, cps: number, d: number, i?: number) => void;
    autoTypePause: () => void; autoTypeResume: () => void; autoTypeStop: () => void;
  };
}) {
  const [text, setText] = useState('');
  const [cps, setCps] = useState<number>(20);
  const [delay, setDelay] = useState(0);

  const running = status.status === 'typing';
  const paused = status.status === 'paused';
  const pct = status.total ? Math.round((status.typed / status.total) * 100) : 0;
  const measured = status.startedAt && status.typed
    ? (status.typed / ((Date.now() - status.startedAt) / 1000)).toFixed(1)
    : '—';
  const etaSec = running && status.typed
    ? Math.round((status.total - status.typed) / Math.max(1, cps))
    : null;

  const btn = 'rounded px-3 py-1.5 text-sm font-medium disabled:opacity-40';

  return (
    <Card title="Auto Type">
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value.slice(0, LIMITS.MAX_TEXT_LENGTH))}
        placeholder="Enter text to type on target computer"
        rows={5}
        className="w-full rounded border border-slate-300 p-2 text-sm outline-none focus:border-blue-500"
      />
      <div className="mt-1 flex justify-between text-xs text-slate-500">
        <span>{text.length.toLocaleString()} / {LIMITS.MAX_TEXT_LENGTH.toLocaleString()} characters</span>
        <span>Typed into whichever window has focus on the target.</span>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <div className="flex gap-1">
          {SPEED_PRESETS.map((p) => (
            <button key={p.label} onClick={() => setCps(p.cps)} title={p.hint}
              className={`rounded px-2 py-1 text-xs ${cps === p.cps
                ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'}`}>
              {p.label} ({p.cps}/s)
            </button>
          ))}
        </div>
        <label className="flex items-center gap-1 text-xs text-slate-600">
          Extra delay
          <input type="number" min={0} max={LIMITS.MAX_EXTRA_DELAY_MS} value={delay}
            onChange={(e) => setDelay(Math.min(LIMITS.MAX_EXTRA_DELAY_MS, Math.max(0, Number(e.target.value) || 0)))}
            className="w-16 rounded border border-slate-300 px-1 py-0.5" /> ms
        </label>
      </div>

      <div className="mt-3 flex gap-2">
        <button className={`${btn} bg-emerald-600 text-white`}
          disabled={!isActive || running || paused || !text.length}
          onClick={() => actions.autoTypeStart(text, cps, delay)}>Start</button>
        <button className={`${btn} bg-orange-500 text-white`} disabled={!running}
          onClick={actions.autoTypePause}>Pause</button>
        <button className={`${btn} bg-blue-600 text-white`} disabled={!paused}
          onClick={actions.autoTypeResume}>Resume</button>
        <button className={`${btn} bg-slate-700 text-white`} disabled={!running && !paused}
          onClick={actions.autoTypeStop}>Stop</button>
        {status.status === 'aborted' && status.typed > 0 && (
          <button className={`${btn} border border-slate-300 text-slate-700`}
            disabled={!isActive}
            onClick={() => actions.autoTypeStart(text, cps, delay, status.typed)}>
            Retry from {status.typed}
          </button>
        )}
      </div>

      {status.status !== 'idle' && (
        <div className="mt-3">
          <div className="h-2 w-full overflow-hidden rounded bg-slate-200">
            <div className="h-full bg-blue-600 transition-all" style={{ width: `${pct}%` }} />
          </div>
          <div className="mt-1 flex flex-wrap justify-between gap-2 text-xs text-slate-600">
            <span>{status.status} · {status.typed} / {status.total} chars</span>
            <span>measured {measured} cps · skipped {status.skipped}
              {etaSec !== null && ` · ETA ${etaSec}s`}</span>
          </div>
        </div>
      )}
    </Card>
  );
}

/* --------------------------------------------------------------- events */

export function EventLog({ log }: { log: LogEntry[] }) {
  return (
    <Card title="Events">
      <ul className="max-h-56 space-y-1 overflow-y-auto font-mono text-xs">
        {log.length === 0 && <li className="text-slate-400">No events yet.</li>}
        {log.map((e) => (
          <li key={e.id} className="flex gap-2">
            <span className="text-slate-400">{e.time}</span>
            <span className={e.kind === 'in' ? 'text-slate-700' : 'text-slate-500'}>{e.text}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
