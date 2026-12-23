from __future__ import annotations

import multiprocessing
from pathlib import Path
import sys

if not getattr(sys, "frozen", False):
    backend_dir = str(Path(__file__).resolve().parent)
    if backend_dir not in sys.path:
        sys.path.insert(0, backend_dir)

from launcher import main  # noqa: E402

if __name__ == "__main__":
    multiprocessing.freeze_support()
    main(default_open_browser=True)
