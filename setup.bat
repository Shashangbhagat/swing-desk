@echo off
setlocal EnableExtensions
cd /d "%~dp0"

echo ============================================================
echo   Swing Desk - One-Click Windows Setup
echo ============================================================
echo.

:: 1. Check for a real Python installation (bypassing Windows Store stub)
python -c "import sys; print(sys.version)" >nul 2>&1
if not errorlevel 1 goto :check_node

echo [!] Python was not found on PATH.
winget --version >nul 2>&1
if errorlevel 1 (
    echo Please install Python 3.12 from https://www.python.org/downloads/
    echo Check "Add python.exe to PATH" during setup, then close this window
    echo and double-click setup.bat again.
    pause
    exit /b 1
)

set "INSTALL_PY="
set /p "INSTALL_PY=Install Python 3.12 now via winget? [Y/N]: "
if /i not "%INSTALL_PY%"=="Y" (
    echo Please install Python 3.12 from https://www.python.org/downloads/ and re-run setup.bat.
    pause
    exit /b 1
)

winget install -e --id Python.Python.3.12 --scope user --accept-package-agreements --accept-source-agreements
python -c "import sys; print(sys.version)" >nul 2>&1
if errorlevel 1 (
    echo.
    echo Python 3.12 installed or needs a fresh terminal to refresh PATH.
    echo Please close this window and double-click setup.bat again.
    pause
    exit /b 0
)

:check_node
node -v >nul 2>&1
if not errorlevel 1 goto :setup_backend

echo [!] Node.js was not found on PATH.
winget --version >nul 2>&1
if errorlevel 1 (
    echo Please install Node.js LTS from https://nodejs.org/
    echo Then close this window and double-click setup.bat again.
    pause
    exit /b 1
)

set "INSTALL_NODE="
set /p "INSTALL_NODE=Install Node.js LTS now via winget? [Y/N]: "
if /i not "%INSTALL_NODE%"=="Y" (
    echo Please install Node.js LTS from https://nodejs.org/ and re-run setup.bat.
    pause
    exit /b 1
)

winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
node -v >nul 2>&1
if errorlevel 1 (
    echo.
    echo Node.js LTS installed or needs a fresh terminal to refresh PATH.
    echo Please close this window and double-click setup.bat again.
    pause
    exit /b 0
)

:setup_backend
echo.
echo [1/3] Setting up Python virtual environment (backend\.venv)...
if not exist "%~dp0backend\.venv\Scripts\python.exe" (
    python -m venv "%~dp0backend\.venv"
    if errorlevel 1 (
        echo [ERROR] Failed to create backend\.venv.
        pause
        exit /b 1
    )
)

echo [2/3] Upgrading pip and installing backend dependencies...
"%~dp0backend\.venv\Scripts\python.exe" -m pip install --upgrade pip
"%~dp0backend\.venv\Scripts\python.exe" -m pip install -r "%~dp0backend\requirements.txt"
if errorlevel 1 (
    echo [ERROR] Failed to install backend Python dependencies.
    pause
    exit /b 1
)

echo.
echo [3/3] Installing frontend packages...
pushd "%~dp0frontend"
call npm install
set "NPM_ERR=%ERRORLEVEL%"
popd
if not "%NPM_ERR%"=="0" (
    echo [ERROR] npm install failed inside frontend\.
    pause
    exit /b 1
)

set "SD_ROOT=%~dp0"
if "%SD_ROOT:~-1%"=="\" set "SD_ROOT=%SD_ROOT:~0,-1%"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ws=New-Object -ComObject WScript.Shell; $d=$ws.SpecialFolders('Desktop'); $s=$ws.CreateShortcut((Join-Path $d 'Swing Desk.lnk')); $s.TargetPath=(Join-Path $env:SD_ROOT 'start.bat'); $s.WorkingDirectory=$env:SD_ROOT; $s.Save()" >nul 2>&1
if errorlevel 1 (
    echo [Note] Could not create Desktop shortcut ^(continuing^).
) else (
    echo Created Desktop shortcut: Swing Desk
)

echo.
echo Setup complete! Double-click start.bat (or the Swing Desk shortcut on your Desktop) to launch.
pause
exit /b 0
