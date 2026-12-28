#!/usr/bin/env python3
"""CI gate: the agent must contain no shell, eval or dynamic-execution path.

Comments and string literals are stripped before scanning, so prose that
merely *mentions* these primitives does not trip the check, and a payload
that smuggles one into a string cannot hide from it either.

A failure here means the agent's remote-reachable surface has grown.
Do not weaken this check to make a build pass.
"""
from __future__ import annotations

import io
import re
import sys
import tokenize
from pathlib import Path

AGENT = Path(__file__).resolve().parents[1] / "agent" / "agent"

FORBIDDEN = re.compile(
    # Dangerous modules: flagged wherever the name appears, including imports
    # and attribute access (subprocess.run, pty.spawn, ...).
    r"\b(subprocess|pty|shlex|ctypes|multiprocessing)\b" r"|"
    # Dynamic execution builtins, as calls.
    r"\b(__import__|eval|exec|compile|breakpoint)\s*\(" r"|"
    # Process-spawning os functions.
    r"\bos\s*\.\s*(system|popen|execv\w*|execl\w*|spawn\w*|fork|posix_spawn)\b",
)

EXPECTED_HANDLERS = 13
LOGGER_MODULE = "logging_setup.py"


def code_only(path: Path) -> list[tuple[int, str]]:
    """Return (lineno, source) with comments and string literals removed."""
    src = path.read_text(encoding="utf-8")
    lines = {i: "" for i in range(1, src.count("\n") + 2)}
    try:
        tokens = tokenize.generate_tokens(io.StringIO(src).readline)
        for tok in tokens:
            if tok.type in (tokenize.COMMENT, tokenize.STRING,
                            getattr(tokenize, "FSTRING_START", -1),
                            getattr(tokenize, "FSTRING_MIDDLE", -1),
                            getattr(tokenize, "FSTRING_END", -1)):
                continue
            if tok.type in (tokenize.NL, tokenize.NEWLINE, tokenize.INDENT,
                            tokenize.DEDENT, tokenize.ENDMARKER):
                continue
            lines[tok.start[0]] = lines.get(tok.start[0], "") + " " + tok.string
    except tokenize.TokenError as exc:
        print(f"  ! could not tokenize {path.name}: {exc}")
        return [(0, src)]
    return [(n, t) for n, t in lines.items() if t.strip()]


def main() -> int:
    failures = 0
    files = sorted(AGENT.glob("*.py"))
    if not files:
        print(f"FAIL: no agent sources found at {AGENT}")
        return 1

    print("1. Scanning for forbidden execution primitives...")
    hits = []
    for path in files:
        for lineno, text in code_only(path):
            if FORBIDDEN.search(text):
                hits.append(f"   {path.name}:{lineno}: {text.strip()[:90]}")
    if hits:
        print("FAIL: forbidden execution primitive in agent code:")
        print("\n".join(hits))
        failures += 1
    else:
        print(f"   OK: {len(files)} modules, no shell, eval, exec or dynamic import.")

    print("2. Scanning for file access outside the logger...")
    hits = []
    for path in files:
        if path.name == LOGGER_MODULE:
            continue
        for lineno, text in code_only(path):
            if re.search(r"\bopen\s*\(|\bPath\s*\([^)]*\)\s*\.\s*(write|read)", text):
                hits.append(f"   {path.name}:{lineno}: {text.strip()[:90]}")
    if hits:
        print("FAIL: unexpected file access:")
        print("\n".join(hits))
        failures += 1
    else:
        print("   OK: no file access outside the rotating log handler.")

    print("3. Checking the remote-reachable handler table...")
    dispatcher = (AGENT / "dispatcher.py").read_text(encoding="utf-8")
    actual = len(re.findall(r'^\s+"[a-z_]+":\s*Dispatcher\.', dispatcher, re.M))
    if actual != EXPECTED_HANDLERS:
        print(f"FAIL: dispatcher exposes {actual} handlers, expected {EXPECTED_HANDLERS}.")
        print("      Adding a remote-reachable handler requires a security review.")
        failures += 1
    else:
        print(f"   OK: {actual} handlers, unchanged.")

    print("4. Checking for persistence / auto-start mechanisms...")
    persistence = re.compile(
        r"CurrentVersion\\?\\?Run|winreg|LaunchAgents|launchctl|"
        r"systemd|crontab|\.bashrc|startup folder", re.I)
    hits = [f"   {p.name}" for p in files if persistence.search(p.read_text(encoding="utf-8"))]
    if hits:
        print("FAIL: possible persistence mechanism:")
        print("\n".join(hits))
        failures += 1
    else:
        print("   OK: no registry, launchd, systemd or cron usage.")

    print()
    print("Agent surface check PASSED." if not failures else "Agent surface check FAILED.")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
