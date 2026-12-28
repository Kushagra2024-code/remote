"""Screen capture source for live dashboard preview.

Captures the full desktop using mss, encodes each frame as a JPEG,
and streams it base64-encoded via the supplied callback.

Design constraints:
  - Only runs while the session is ACTIVE.
  - Never raises into the caller thread.
  - Stops cleanly within one frame interval.
"""
from __future__ import annotations

import base64
import io
import logging
import threading
import time
from typing import Callable

from protocol import MAX_FRAME_BYTES

log = logging.getLogger("agent.screencast")

MAX_B64_BYTES = MAX_FRAME_BYTES - 4096


class ScreencastSource:
    """Captures and streams desktop frames at a fixed FPS."""

    def __init__(
        self,
        session,
        send: Callable[[str], None],
        fps: int = 4,
        quality: int = 40,
        max_width: int = 960,
        max_height: int = 540,
    ) -> None:
        self.session = session
        self._send = send
        self._fps = max(1, min(fps, 10))
        self._quality = max(10, min(quality, 85))
        self._max_width = max_width
        self._max_height = max_height
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None
        self.running = False

    def start(self) -> None:
        if self.running:
            return
        self._stop_event.clear()
        self._thread = threading.Thread(target=self._loop, name="screencast", daemon=True)
        self._thread.start()
        self.running = True
        log.info("screencast_start", extra={"fps": self._fps, "quality": self._quality})

    def stop(self) -> None:
        self._stop_event.set()
        self.running = False
        log.info("screencast_stop")

    def _loop(self) -> None:
        try:
            import mss
            from PIL import Image
        except ImportError as exc:
            log.error("screencast unavailable: %s (install mss and Pillow)", exc)
            self.running = False
            return

        interval = 1.0 / self._fps

        try:
            with mss.mss() as sct:
                monitor = sct.monitors[0]
                while not self._stop_event.is_set():
                    t0 = time.monotonic()

                    if not self.session.is_active():
                        self._stop_event.wait(timeout=0.5)
                        continue

                    try:
                        raw = sct.grab(monitor)
                        img = Image.frombytes("RGB", raw.size, raw.bgra, "raw", "BGRX")
                        img.thumbnail((self._max_width, self._max_height), Image.LANCZOS)
                        quality = self._quality
                        frame_b64 = ""
                        while True:
                            buf = io.BytesIO()
                            img.save(buf, format="JPEG", quality=quality, optimize=False)
                            candidate = base64.b64encode(buf.getvalue()).decode()
                            if len(candidate) <= MAX_B64_BYTES:
                                frame_b64 = candidate
                                break
                            if quality <= 10:
                                break
                            quality = max(10, quality - 15)
                        if frame_b64:
                            self._send(frame_b64)
                        else:
                            log.warning("screencast frame exceeded size budget; skipped")
                    except Exception:
                        log.exception("screencast frame failed")

                    elapsed = time.monotonic() - t0
                    sleep_for = max(0.0, interval - elapsed)
                    if sleep_for:
                        self._stop_event.wait(timeout=sleep_for)
        except Exception:
            log.exception("screencast loop exited unexpectedly")
        finally:
            self.running = False
