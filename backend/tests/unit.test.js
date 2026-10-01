import { describe, expect, it } from 'vitest';
import { canTransition, STATES, TERMINAL } from '../src/session/stateMachine.js';
import { Session } from '../src/session/Session.js';
import { SessionManager } from '../src/session/SessionManager.js';
import { newPairingCode, isValidCodeFormat, CODE_ALPHABET } from '../src/security/pairingCode.js';
import { newToken, tokenEquals } from '../src/security/tokens.js';
import { TokenBucket, SessionBuckets } from '../src/security/rateLimiter.js';
import { parseMessage, sanitizeText, AGENT_TYPES, OPERATOR_TYPES } from '../src/protocol/schemas.js';
import { config } from '../src/config.js';
const TARGET = { hostname: 'lab-pc-14', os: 'Linux', screen: { width: 1920, height: 1080 }, agentVersion: '1.0.0' };
const env = (type, payload = {}, extra = {}) => ({ v: 1, type, ts: new Date().toISOString(), payload, ...extra });
/* ---------------------------------------------------------- state machine */
describe('state machine', () => {
    // The complete legal set, written out independently of the implementation.
    const LEGAL = new Set([
        'IDLE>CONNECTING',
        'CONNECTING>READY', 'CONNECTING>IDLE', 'CONNECTING>PAUSED',
        'READY>ACTIVE', 'READY>STOPPED', 'READY>EXPIRED', 'READY>CONNECTING',
        'ACTIVE>PAUSED', 'ACTIVE>STOPPED', 'ACTIVE>EXPIRED', 'ACTIVE>CONNECTING',
        'PAUSED>ACTIVE', 'PAUSED>STOPPED', 'PAUSED>EXPIRED', 'PAUSED>CONNECTING',
    ]);
    it('accepts exactly the legal transitions across the full 7x7 matrix', () => {
        let checked = 0;
        for (const from of STATES) {
            for (const to of STATES) {
                if (from === to)
                    continue;
                const expected = LEGAL.has(`${from}>${to}`);
                expect(canTransition(from, to), `${from} -> ${to}`).toBe(expected);
                checked++;
            }
        }
        expect(checked).toBe(42);
    });
    it('treats STOPPED and EXPIRED as terminal', () => {
        for (const from of ['STOPPED', 'EXPIRED']) {
            expect(TERMINAL.has(from)).toBe(true);
            for (const to of STATES)
                if (to !== from)
                    expect(canTransition(from, to)).toBe(false);
        }
    });
    it('throws on an illegal transition and preserves state', () => {
        const s = new Session('id', 'ABC123', 't', TARGET, Date.now(), Date.now() + 1000, Date.now() + 1000);
        s.state = 'READY';
        expect(() => s.transition('PAUSED')).toThrow(/illegal transition/);
        expect(s.state).toBe('READY');
    });
});
/* --------------------------------------------------------------- security */
describe('tokens and pairing codes', () => {
    it('generates 64-hex-char tokens with no collisions over 20k samples', () => {
        const seen = new Set();
        for (let i = 0; i < 20_000; i++) {
            const t = newToken();
            expect(t).toMatch(/^[0-9a-f]{64}$/);
            expect(seen.has(t)).toBe(false);
            seen.add(t);
        }
    });
    it('compares tokens safely, including on length mismatch', () => {
        const a = newToken();
        expect(tokenEquals(a, a)).toBe(true);
        expect(tokenEquals(a, newToken())).toBe(false);
        expect(tokenEquals(a, 'short')).toBe(false);
        expect(tokenEquals(a, null)).toBe(false);
        expect(tokenEquals(null, undefined)).toBe(false);
    });
    it('generates 6-char codes from the ambiguity-free alphabet', () => {
        expect(CODE_ALPHABET).not.toMatch(/[ILOU]/);
        for (let i = 0; i < 5000; i++) {
            const c = newPairingCode();
            expect(c).toHaveLength(6);
            expect(isValidCodeFormat(c)).toBe(true);
        }
    });
    it('rejects malformed codes', () => {
        for (const bad of ['', 'ABC', 'ABCDEFG', 'ABCDEI', 'abc123', 123, null]) {
            expect(isValidCodeFormat(bad)).toBe(false);
        }
    });
});
describe('rate limiter', () => {
    it('allows a burst then blocks, and refills over time', () => {
        const b = new TokenBucket(10, 5, 0);
        for (let i = 0; i < 5; i++)
            expect(b.take(0)).toBe(true);
        expect(b.take(0)).toBe(false);
        expect(b.take(100)).toBe(true); // 0.1s -> 1 token
        expect(b.take(100)).toBe(false);
    });
    it('never exceeds the burst ceiling after a long idle period', () => {
        const b = new TokenBucket(10, 5, 0);
        let allowed = 0;
        for (let i = 0; i < 20; i++)
            if (b.take(3_600_000))
                allowed++;
        expect(allowed).toBe(5);
    });
    it('keeps buckets independent per class', () => {
        const s = new SessionBuckets(0);
        for (let i = 0; i < 60; i++)
            s.allow('mouse_move', 0);
        expect(s.allow('mouse_move', 0)).toBe(false);
        expect(s.allow('control', 0)).toBe(true);
    });
});
/* ------------------------------------------------------- session manager */
describe('SessionManager', () => {
    it('creates sessions with unique ids and codes', () => {
        const m = new SessionManager();
        const ids = new Set(), codes = new Set();
        for (let i = 0; i < 200; i++) {
            const s = m.create(TARGET);
            expect(ids.has(s.id)).toBe(false);
            expect(codes.has(s.pairingCode)).toBe(false);
            ids.add(s.id);
            codes.add(s.pairingCode);
        }
        expect(m.size).toBe(200);
    });
    it('redeems a pairing code exactly once', () => {
        const m = new SessionManager();
        const s = m.create(TARGET);
        const code = s.pairingCode;
        const first = m.redeem(code);
        expect(first.ok).toBe(true);
        const second = m.redeem(code);
        expect(second).toEqual({ ok: false, code: 'CODE_NOT_FOUND' });
        expect(s.pairingCode).toBeNull();
    });
    it('rejects a second operator on an already-paired session', () => {
        const m = new SessionManager();
        const s = m.create(TARGET);
        m.redeem(s.pairingCode);
        s.pairingCode = 'AAAAAA'; // re-expose to isolate the check
        m.byCode.set('AAAAAA', s.id);
        expect(m.redeem('AAAAAA')).toEqual({ ok: false, code: 'ALREADY_PAIRED' });
    });
    it('rejects an expired pairing code', () => {
        const m = new SessionManager();
        const s = m.create(TARGET);
        const r = m.redeem(s.pairingCode, s.pairingCodeExpiresAt + 1);
        expect(r).toEqual({ ok: false, code: 'CODE_NOT_FOUND' });
    });
    it('rejects an unknown code', () => {
        expect(new SessionManager().redeem('ZZZZZZ')).toEqual({ ok: false, code: 'CODE_NOT_FOUND' });
    });
    it('resumes only with the correct agent token', () => {
        const m = new SessionManager();
        const s = m.create(TARGET);
        expect(m.resumeAgent(s.id, s.agentToken)).toBe(s);
        expect(m.resumeAgent(s.id, newToken())).toBeUndefined();
        expect(m.resumeAgent('00000000-0000-4000-8000-000000000000', s.agentToken)).toBeUndefined();
    });
    it('refuses to resume an expired session', () => {
        const m = new SessionManager();
        const s = m.create(TARGET, Date.now() - config.maxSessionMs - 1000);
        expect(s.isExpired).toBe(true);
        expect(m.resumeAgent(s.id, s.agentToken)).toBeUndefined();
    });
    it('destroys idempotently and frees the code', () => {
        const m = new SessionManager();
        const s = m.create(TARGET);
        m.destroy(s.id, 'test');
        m.destroy(s.id, 'test');
        expect(m.size).toBe(0);
        expect(m.redeem(s.pairingCode ?? 'ZZZZZZ')).toEqual({ ok: false, code: 'CODE_NOT_FOUND' });
    });
});
describe('Session', () => {
    it('never reports negative remaining time', () => {
        const s = new Session('i', 'C', 't', TARGET, Date.now() - 10_000, Date.now() - 5_000, 0);
        expect(s.remainingMs).toBe(0);
        expect(s.isExpired).toBe(true);
    });
    it('suppresses duplicate requestIds with a bounded window', () => {
        const s = new Session('i', 'C', 't', TARGET, Date.now(), Date.now() + 1e6, 0);
        expect(s.markSeen('r1')).toBe(false);
        expect(s.markSeen('r1')).toBe(true);
        for (let i = 0; i < 600; i++)
            s.markSeen(`x${i}`);
        expect(s.markSeen('r1')).toBe(false); // evicted, window is bounded
    });
});
/* -------------------------------------------------------------- protocol */
describe('message validation', () => {
    it('accepts a well-formed agent_hello', () => {
        const r = parseMessage(env('agent_hello', {
            agentVersion: '1.0.0', hostname: 'h', os: 'Linux',
            screen: { width: 1920, height: 1080 }, capabilities: ['mouse'],
        }), AGENT_TYPES);
        expect(r.ok).toBe(true);
    });
    it('rejects a version mismatch', () => {
        const r = parseMessage({ ...env('heartbeat'), v: 99 }, AGENT_TYPES);
        expect(r).toMatchObject({ ok: false, code: 'VERSION_MISMATCH' });
    });
    it('rejects an unknown message type', () => {
        expect(parseMessage(env('run_shell', { cmd: 'rm -rf /' }), OPERATOR_TYPES))
            .toMatchObject({ ok: false, code: 'UNKNOWN_TYPE' });
    });
    it('refuses operator-only types on the agent socket and vice versa', () => {
        expect(parseMessage(env('input', { action: 'mouse_move', x: 0, y: 0 }), AGENT_TYPES))
            .toMatchObject({ ok: false, code: 'UNKNOWN_TYPE' });
        expect(parseMessage(env('agent_hello', {}), OPERATOR_TYPES))
            .toMatchObject({ ok: false, code: 'UNKNOWN_TYPE' });
    });
    it('clamps and rejects out-of-range coordinates', () => {
        expect(parseMessage(env('input', { action: 'mouse_move', x: 0.5, y: 0.5 }), OPERATOR_TYPES).ok).toBe(true);
        for (const bad of [{ x: 1.5, y: 0.5 }, { x: -0.1, y: 0.5 }, { x: 0.5, y: 2 }]) {
            expect(parseMessage(env('input', { action: 'mouse_move', ...bad }), OPERATOR_TYPES).ok).toBe(false);
        }
    });
    it('rejects keys outside the closed enum', () => {
        expect(parseMessage(env('input', { action: 'key_tap', key: 'enter' }), OPERATOR_TYPES).ok).toBe(true);
        for (const key of ['ctrl+c', 'scancode:0x1e', '', 'F13', 'power']) {
            expect(parseMessage(env('input', { action: 'key_tap', key }), OPERATOR_TYPES).ok).toBe(false);
        }
    });
    it('rejects unsupported input actions', () => {
        for (const action of ['run_command', 'read_file', 'screenshot_save', 'mouse_teleport']) {
            expect(parseMessage(env('input', { action }), OPERATOR_TYPES).ok).toBe(false);
        }
    });
    it('enforces the auto_type length cap', () => {
        const ok = parseMessage(env('auto_type', { text: 'x'.repeat(config.maxTextLength), charsPerSecond: 20 }), OPERATOR_TYPES);
        expect(ok.ok).toBe(true);
        const tooLong = parseMessage(env('auto_type', { text: 'x'.repeat(config.maxTextLength + 1), charsPerSecond: 20 }), OPERATOR_TYPES);
        expect(tooLong.ok).toBe(false);
    });
    it('enforces the typing speed ceiling', () => {
        expect(parseMessage(env('auto_type', { text: 'hi', charsPerSecond: config.maxCps }), OPERATOR_TYPES).ok).toBe(true);
        expect(parseMessage(env('auto_type', { text: 'hi', charsPerSecond: config.maxCps + 1 }), OPERATOR_TYPES).ok).toBe(false);
        expect(parseMessage(env('auto_type', { text: 'hi', charsPerSecond: 0 }), OPERATOR_TYPES).ok).toBe(false);
    });
    it('strips control characters but keeps newline and tab', () => {
        expect(sanitizeText('a\u0000b\u0007c\nd\te')).toBe('abc\nd\te');
        const r = parseMessage(env('auto_type', { text: 'a\u0000b', charsPerSecond: 20 }), OPERATOR_TYPES);
        expect(r.ok && r.payload.text).toBe('ab');
    });
    it('rejects a malformed envelope', () => {
        for (const bad of [null, 'string', 42, {}, { v: 1 }, { type: 'heartbeat' }]) {
            expect(parseMessage(bad, OPERATOR_TYPES).ok).toBe(false);
        }
    });
});
//# sourceMappingURL=unit.test.js.map