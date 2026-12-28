/** Mirrors shared/protocol.ts. Kept as a copy so the frontend builds standalone. */
export const PROTOCOL_VERSION = 1;

export type SessionState =
  | 'IDLE' | 'CONNECTING' | 'READY' | 'ACTIVE' | 'PAUSED' | 'STOPPED' | 'EXPIRED';

export const LIMITS = { MAX_TEXT_LENGTH: 10_000, MAX_CPS: 80, MAX_EXTRA_DELAY_MS: 1000 } as const;

export const SPEED_PRESETS = [
  { label: 'Slow', cps: 5, hint: 'demonstration pace' },
  { label: 'Normal', cps: 20, hint: 'comfortable human-fast' },
  { label: 'Fast', cps: 60, hint: 'bulk entry' },
] as const;

/** Browser key name -> protocol key enum. Unmapped keys are simply not sent. */
export const KEY_MAP: Record<string, string> = {
  Enter: 'enter', Tab: 'tab', ' ': 'space', Backspace: 'backspace',
  Delete: 'delete', Escape: 'escape', Home: 'home', End: 'end',
  PageUp: 'page_up', PageDown: 'page_down', Insert: 'insert',
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  Control: 'ctrl', Alt: 'alt', Shift: 'shift', Meta: 'cmd',
  '-': 'minus', '=': 'equal', ',': 'comma', '.': 'period', '/': 'slash',
  '\\': 'backslash', ';': 'semicolon', "'": 'quote',
  '[': 'bracket_left', ']': 'bracket_right', '`': 'grave',
};

/** Physical KeyboardEvent.code -> protocol key enum (handles shifted symbols). */
export const CODE_MAP: Record<string, string> = {
  Enter: 'enter', NumpadEnter: 'enter', Tab: 'tab', Space: 'space',
  Backspace: 'backspace', Delete: 'delete', Escape: 'escape',
  Home: 'home', End: 'end', PageUp: 'page_up', PageDown: 'page_down', Insert: 'insert',
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  ControlLeft: 'ctrl', ControlRight: 'ctrl',
  AltLeft: 'alt', AltRight: 'alt',
  ShiftLeft: 'shift', ShiftRight: 'shift',
  MetaLeft: 'cmd', MetaRight: 'cmd',
  Minus: 'minus', Equal: 'equal', Comma: 'comma', Period: 'period', Slash: 'slash',
  Backslash: 'backslash', Semicolon: 'semicolon', Quote: 'quote',
  BracketLeft: 'bracket_left', BracketRight: 'bracket_right', Backquote: 'grave',
};

export function toProtocolKey(e: KeyboardEvent): string | null {
  if (e.code) {
    if (CODE_MAP[e.code]) return CODE_MAP[e.code];
    const keyMatch = /^Key([A-Z])$/.exec(e.code);
    if (keyMatch) return keyMatch[1].toLowerCase();
    const digitMatch = /^(?:Digit|Numpad)([0-9])$/.exec(e.code);
    if (digitMatch) return digitMatch[1];
    if (/^F([1-9]|1[0-2])$/.test(e.code)) return e.code.toLowerCase();
  }
  if (KEY_MAP[e.key]) return KEY_MAP[e.key];
  if (/^F([1-9]|1[0-2])$/.test(e.key)) return e.key.toLowerCase();
  if (/^[a-zA-Z0-9]$/.test(e.key)) return e.key.toLowerCase();
  return null;
}

export const STATE_STYLE: Record<SessionState, { label: string; cls: string }> = {
  IDLE:       { label: 'Idle',              cls: 'bg-slate-200 text-slate-700' },
  CONNECTING: { label: 'Connecting',        cls: 'bg-amber-100 text-amber-800' },
  READY:      { label: 'Ready',             cls: 'bg-blue-100 text-blue-800' },
  ACTIVE:     { label: 'Control active',    cls: 'bg-red-100 text-red-800' },
  PAUSED:     { label: 'Paused',            cls: 'bg-orange-100 text-orange-800' },
  STOPPED:    { label: 'Stopped',           cls: 'bg-slate-200 text-slate-700' },
  EXPIRED:    { label: 'Expired',           cls: 'bg-slate-200 text-slate-700' },
};

export const fmtDuration = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60]
    .map((n) => String(n).padStart(2, '0')).join(':');
};
