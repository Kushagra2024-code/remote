from __future__ import annotations
import json
import logging
import logging.handlers
import os
from pathlib import Path

REDACT = {"agentToken", "operatorToken", "token", "text"}


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        base = {
            "level": record.levelname.lower(),
            "time": self.formatTime(record, "%Y-%m-%dT%H:%M:%S%z"),
            "evt": record.name.replace("agent.", ""),
            "msg": record.getMessage(),
        }
        for key, value in record.__dict__.items():
            if key in REDACT:
                continue
            if key not in logging.LogRecord("", 0, "", 0, "", None, None).__dict__ and key != "msg":
                base[key] = value
        if record.exc_info:
            base["error"] = self.formatException(record.exc_info)[:500]
        return json.dumps(base, default=str)


def setup(level: str = "info", log_dir: str | None = None) -> Path | None:
    root = logging.getLogger("agent")
    root.setLevel(getattr(logging, level.upper(), logging.INFO))
    root.handlers.clear()

    console = logging.StreamHandler()
    console.setFormatter(JsonFormatter())
    root.addHandler(console)

    try:
        directory = Path(log_dir or os.path.expanduser("~/.remote-agent"))
        directory.mkdir(parents=True, exist_ok=True)
        path = directory / "agent.log"
        rotating = logging.handlers.RotatingFileHandler(path, maxBytes=5_000_000, backupCount=3)
        rotating.setFormatter(JsonFormatter())
        root.addHandler(rotating)
        return path
    except Exception:
        return None
