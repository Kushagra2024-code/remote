import { useEffect } from 'react';
import { useSession } from './hooks/useSession';
import {
  AutoTypePanel, ConnectionHealth, ControlButtons, ControlSurface,
  EventLog, PairingPanel, SessionTimer, StatusBar,
} from './components/Panels';

export default function App() {
  const s = useSession();

  const { error, setError } = s;

  // Clear a transient error a few seconds after it appears.
  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(null), 6000);
    return () => clearTimeout(t);
  }, [error, setError]);

  if (!s.pairing) return <PairingPanel onPair={s.pair} error={s.error} />;

  const ended = s.state === 'STOPPED' || s.state === 'EXPIRED';

  return (
    <div className="min-h-screen bg-slate-100">
      <StatusBar
        state={s.state}
        reason={s.stateReason}
        target={s.pairing.target}
        connected={s.connected}
        onLeave={s.unpair}
      />

      {!s.connected && !ended && (
        <div className="bg-red-600 px-5 py-2 text-sm text-white">
          Target disconnected — control is suspended. Reconnecting…
        </div>
      )}

      {s.state === 'PAUSED' && (
        <div className="bg-orange-100 px-5 py-2 text-sm text-orange-900">
          Session is paused{s.stateReason ? ` (${s.stateReason})` : ''}. No input is
          reaching the target.
        </div>
      )}

      {ended && (
        <div className="bg-slate-800 px-5 py-2 text-sm text-white">
          {s.state === 'EXPIRED'
            ? 'This session reached the 10-hour limit and has ended.'
            : s.stateReason.startsWith('local')
              ? 'Control was ended by the person at the target computer.'
              : 'This session has ended.'}
          {' '}
          <button onClick={s.unpair} className="underline">Pair with another machine</button>
        </div>
      )}

      {s.error && (
        <div className="bg-amber-100 px-5 py-2 text-sm text-amber-900">{s.error}</div>
      )}

      <main className="mx-auto grid max-w-6xl gap-4 p-5 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <ControlSurface
            isActive={s.isActive}
            onInput={s.actions.input}
            screenFrame={s.screenFrame}
            screencastActive={s.screencastActive}
            targetScreen={s.pairing.target.screen}
            onScreencastToggle={s.actions.screencastStop}
            onScreencastStart={s.actions.screencastStart}
          />
          <AutoTypePanel isActive={s.isActive} status={s.autoType} actions={s.actions} />
        </div>
        <div className="space-y-4">
          <ControlButtons state={s.state} actions={s.actions} />
          <SessionTimer elapsedMs={s.elapsedMs} remainingMs={s.remainingMs} />
          <ConnectionHealth rttMs={s.rttMs} lastBeatAge={s.lastBeatAge} />
          <EventLog log={s.log} />
        </div>
      </main>

      <footer className="mx-auto max-w-6xl px-5 pb-8 text-xs text-slate-500">
        The person at the target computer can pause with Ctrl+Alt+P, toggle
        auto-type with Ctrl+Alt+T, or end the session immediately with
        Ctrl+Alt+F. Their local controls always take priority over anything
        sent from here.
      </footer>
    </div>
  );
}
