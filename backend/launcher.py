from __future__ import annotations

import argparse
import multiprocessing
import os
from pathlib import Path
import sys
import threading
import time
import traceback
import urllib.request
import webbrowser

HOST = "127.0.0.1"


def _ensure_std_streams() -> None:
    """Prevent uvicorn logging failures when launched with console=False on Windows."""
    if sys.stdout is None:
        sys.stdout = open(os.devnull, "w", encoding="utf-8")
    if sys.stderr is None:
        sys.stderr = open(os.devnull, "w", encoding="utf-8")


def _ensure_backend_on_path() -> None:
    if not getattr(sys, "frozen", False):
        backend_dir = str(Path(__file__).resolve().parent)
        if backend_dir not in sys.path:
            sys.path.insert(0, backend_dir)


def _open_browser_when_ready(port: int) -> None:
    """Poll /api/health until the server responds, then launch the default browser."""
    health_url = f"http://{HOST}:{port}/api/health"
    app_url = f"http://{HOST}:{port}"
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    deadline = time.monotonic() + 30.0
    while time.monotonic() < deadline:
        try:
            with opener.open(health_url, timeout=0.5) as resp:
                if resp.status == 200:
                    webbrowser.open(app_url)
                    return
        except Exception:
            time.sleep(0.25)


def parse_args(
    argv: list[str] | None = None,
    *,
    default_open_browser: bool = False,
) -> argparse.Namespace:
    """Parse CLI flags shared across standalone browser and headless Electron builds."""
    parser = argparse.ArgumentParser(description="Swing Desk backend launcher")
    parser.add_argument(
        "--port",
        type=int,
        default=8000,
        help="Port to bind the local FastAPI server (default: 8000).",
    )
    parser.add_argument(
        "--open-browser",
        action="store_true",
        default=default_open_browser,
        help="Open the web UI in the default browser and show interactive console prompts.",
    )
    return parser.parse_args(argv)


def main(
    argv: list[str] | None = None,
    *,
    default_open_browser: bool = False,
) -> None:
    """Run the Swing Desk FastAPI server in either standalone browser or headless mode."""
    multiprocessing.freeze_support()
    _ensure_std_streams()
    _ensure_backend_on_path()

    args = parse_args(argv, default_open_browser=default_open_browser)
    port: int = args.port
    open_browser: bool = bool(args.open_browser)
    url = f"http://{HOST}:{port}"

    try:
        if not open_browser and os.getenv("SWING_DESK_HEADLESS") is None:
            os.environ["SWING_DESK_HEADLESS"] = "1"

        import uvicorn  # noqa: E402
        from app.config import DB_PATH  # noqa: E402
        from app.main import app  # noqa: E402

        if open_browser:
            print("========================================")
            print("  Swing Desk")
            print("========================================")
            print(f"Database: {DB_PATH}")
            print(f"Swing Desk is running at {url}")
            print("Close this window to stop.")
            print()
            threading.Thread(
                target=_open_browser_when_ready,
                args=(port,),
                daemon=True,
            ).start()
            uvicorn.run(app, host=HOST, port=port, log_level="warning")
        else:
            uvicorn.run(app, host=HOST, port=port, log_level="warning", log_config=None)
    except Exception:
        if sys.stderr is not None:
            print("\nSwing Desk failed to start:\n", file=sys.stderr)
            traceback.print_exc()
        if open_browser:
            try:
                input("\nPress Enter to exit...")
            except EOFError:
                pass
        sys.exit(1)


if __name__ == "__main__":
    main()
