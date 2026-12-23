# -*- mode: python ; coding: utf-8 -*-

from pathlib import Path
from PyInstaller.utils.hooks import collect_submodules

ROOT_DIR = Path(SPECPATH).resolve()
BACKEND_DIR = ROOT_DIR / "backend"
FRONTEND_DIST = ROOT_DIR / "frontend" / "dist"

if not FRONTEND_DIST.is_dir():
    raise FileNotFoundError(
        f"Built frontend not found at {FRONTEND_DIST}. Run 'npm run build' in frontend/ first."
    )

hidden_imports = sorted(
    set(
        collect_submodules("app")
        + collect_submodules("uvicorn")
        + collect_submodules("fastapi")
        + collect_submodules("starlette")
        + collect_submodules("pydantic")
        + collect_submodules("sqlalchemy")
        + collect_submodules("pandas")
        + collect_submodules("numpy")
        + collect_submodules("yfinance")
        + [
            "launcher",
            "multipart",
            "python_multipart",
            "requests",
            "sqlite3",
        ]
    )
)

a = Analysis(
    [str(BACKEND_DIR / "launcher_standalone.py")],
    pathex=[str(BACKEND_DIR)],
    binaries=[],
    datas=[
        (str(FRONTEND_DIST), "frontend_dist"),
    ],
    hiddenimports=hidden_imports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
    optimize=0,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="SwingDesk",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    console=True,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=True,
    upx_exclude=[],
    name="SwingDesk",
)
